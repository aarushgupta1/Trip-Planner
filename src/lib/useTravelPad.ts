'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import * as Y from 'yjs';
import { getSupabaseClient } from '@/lib/supabase';
import { appendPadUpdate, loadPad } from '@/app/pad/actions';
import { fromB64, toB64 } from '@/lib/base64';
import { MAX_PAD_CHARS, diffText } from '@/lib/pad';

const LOCAL = 'local';
const REMOTE = 'remote';

// The trip's shared notepad, edited live by everyone on the trip.
//
// The text is a Yjs document (a CRDT): every keystroke becomes a tiny update that
// merges cleanly with other people's, whatever order they arrive in, so nobody's
// words are lost. Updates are saved as rows in the database and arrive on every
// other device through Realtime. A copy is also kept on this device, so edits
// made offline are sent as soon as there's a connection.
export function useTravelPad(tripId: string) {
  const docRef = useRef<Y.Doc | null>(null);
  const [text, setText] = useState('');
  const [ready, setReady] = useState(false);
  const getSelRef = useRef<() => { start: number; end: number } | null>(() => null);
  const pendingSel = useRef<{ start: number; end: number } | null>(null);
  const outbox = useRef<Uint8Array[]>([]);
  const flushing = useRef(false);
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushRef = useRef<() => void>(() => {});

  useEffect(() => {
    const doc = new Y.Doc();
    docRef.current = doc;
    const ytext = doc.getText('pad');
    const storeKey = `trip-pad:${tripId}`;
    let alive = true;
    let saveLocalTimer: ReturnType<typeof setTimeout> | null = null;

    const saveLocal = () => {
      if (saveLocalTimer) clearTimeout(saveLocalTimer);
      saveLocalTimer = setTimeout(() => {
        try { localStorage.setItem(storeKey, toB64(Y.encodeStateAsUpdate(doc))); } catch { /* storage full or blocked */ }
      }, 400);
    };

    // Others' changes: keep your cursor where it was in the words around it.
    const applyRemote = (update: Uint8Array) => {
      const sel = getSelRef.current();
      const rels = sel
        ? { s: Y.createRelativePositionFromTypeIndex(ytext, sel.start), e: Y.createRelativePositionFromTypeIndex(ytext, sel.end) }
        : null;
      Y.applyUpdate(doc, update, REMOTE);
      if (rels) {
        const s = Y.createAbsolutePositionFromRelativePosition(rels.s, doc)?.index;
        const e = Y.createAbsolutePositionFromRelativePosition(rels.e, doc)?.index;
        if (s != null && e != null) pendingSel.current = { start: s, end: e };
      }
    };

    ytext.observe(() => { if (alive) setText(ytext.toString()); });

    doc.on('update', (update: Uint8Array, origin: unknown) => {
      saveLocal();
      if (origin === LOCAL) {
        outbox.current.push(update);
        if (flushTimer.current) clearTimeout(flushTimer.current);
        flushTimer.current = setTimeout(() => flushRef.current(), 350);
      }
    });

    // Send what's waiting; if it can't be sent (offline), try again soon.
    const flush = async () => {
      if (flushing.current || outbox.current.length === 0) return;
      flushing.current = true;
      const batch = outbox.current;
      outbox.current = [];
      try {
        await appendPadUpdate(tripId, toB64(Y.mergeUpdates(batch)));
      } catch {
        outbox.current = [...batch, ...outbox.current];
        if (flushTimer.current) clearTimeout(flushTimer.current);
        flushTimer.current = setTimeout(() => flushRef.current(), 5000);
      } finally {
        flushing.current = false;
      }
      if (outbox.current.length > 0 && !flushTimer.current) flushTimer.current = setTimeout(() => flushRef.current(), 350);
    };
    flushRef.current = () => { flushTimer.current = null; void flush(); };

    // Pull the saved pad, and send anything this device has that the server doesn't.
    const sync = async () => {
      try {
        const saved = await loadPad(tripId);
        if (!alive) return;
        const bytes = saved ? fromB64(saved) : null;
        if (bytes) applyRemote(bytes);
        const sv = bytes ? Y.encodeStateVectorFromUpdate(bytes) : undefined;
        const missing = Y.encodeStateAsUpdate(doc, sv);
        if (missing.length > 2) {
          outbox.current.push(missing);
          flushRef.current();
        }
        setReady(true);
      } catch {
        if (alive) setReady(true); // offline: work from this device's copy
      }
    };

    // This device's copy first, so it shows instantly (and offline).
    try {
      const mine = localStorage.getItem(storeKey);
      if (mine) Y.applyUpdate(doc, fromB64(mine), REMOTE);
    } catch { /* ignore */ }
    setText(ytext.toString());
    void sync();

    const client = getSupabaseClient();
    const channel = client
      ?.channel(`pad-${tripId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'trip_pad_updates', filter: `trip_id=eq.${tripId}` }, (payload) => {
        const row = payload.new as { update_b64?: string };
        if (row.update_b64) { try { applyRemote(fromB64(row.update_b64)); } catch { /* bad row: ignore */ } }
      })
      .subscribe();

    const resync = () => { if (document.visibilityState !== 'hidden') void sync(); };
    window.addEventListener('online', resync);
    document.addEventListener('visibilitychange', resync);

    return () => {
      alive = false;
      window.removeEventListener('online', resync);
      document.removeEventListener('visibilitychange', resync);
      if (channel && client) client.removeChannel(channel);
      if (saveLocalTimer) clearTimeout(saveLocalTimer);
      if (flushTimer.current) clearTimeout(flushTimer.current);
      // Don't lose the last few keystrokes when the page goes away.
      try { localStorage.setItem(storeKey, toB64(Y.encodeStateAsUpdate(doc))); } catch { /* ignore */ }
      if (outbox.current.length > 0) void appendPadUpdate(tripId, toB64(Y.mergeUpdates(outbox.current))).catch(() => {});
      doc.destroy();
      docRef.current = null;
    };
  }, [tripId]);

  // The person typed: turn the new text into the smallest edit and apply it.
  const change = useCallback((next: string) => {
    const doc = docRef.current;
    if (!doc) return;
    const ytext = doc.getText('pad');
    const value = next.slice(0, MAX_PAD_CHARS);
    const { index, remove, insert } = diffText(ytext.toString(), value);
    if (remove === 0 && insert === '') return;
    doc.transact(() => {
      if (remove > 0) ytext.delete(index, remove);
      if (insert) ytext.insert(index, insert);
    }, LOCAL);
  }, []);

  const setSelectionReader = useCallback((fn: () => { start: number; end: number } | null) => { getSelRef.current = fn; }, []);
  const takeSelection = useCallback(() => { const s = pendingSel.current; pendingSel.current = null; return s; }, []);

  // Send anything still waiting right now (the Save button).
  const saveNow = useCallback(() => { if (flushTimer.current) clearTimeout(flushTimer.current); flushRef.current(); }, []);

  return {
    text,
    saveNow,
    ready,
    change,
    // The box tells us where the cursor is, and gets told where to put it after others' edits.
    setSelectionReader,
    takeSelection,
  };
}

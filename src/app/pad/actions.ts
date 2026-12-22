'use server';

import * as Y from 'yjs';
import { createSupabaseServer, isSupabaseConfigured } from '@/lib/supabase/server';
import { fromB64, toB64 } from '@/lib/base64';
import { MAX_PAD_CHARS } from '@/lib/pad';

// Before the shared pad existed, notes lived per day (and a single trip note
// under a placeholder date). The first time a trip's pad is opened, those are
// carried over into it, once.
const OLD_PAD_KEY = '0001-01-01';
const COMPACT_AFTER = 150;

const fmt = (date: string) =>
  new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

async function seedText(tripId: string): Promise<string> {
  const supabase = await createSupabaseServer();
  const { data } = await supabase.from('day_notes').select('date, note').eq('trip_id', tripId);
  const rows = (data ?? []) as { date: string; note: string }[];
  const own = rows.find((r) => r.date === OLD_PAD_KEY)?.note;
  if (own && own.trim()) return own;
  return rows
    .filter((r) => r.date !== OLD_PAD_KEY && r.note.trim())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((r) => `${fmt(r.date)}: ${r.note.trim()}`)
    .join('\n');
}

type Row = { id: number; update_b64: string };

async function readRows(tripId: string): Promise<Row[]> {
  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.from('trip_pad_updates').select('id, update_b64').eq('trip_id', tripId).order('id', { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []) as Row[];
}

// The whole pad as one merged update. Joins small updates together when there
// get to be many, so loading stays quick.
export async function loadPad(tripId: string): Promise<string> {
  if (!isSupabaseConfigured()) return '';
  const supabase = await createSupabaseServer();
  let rows = await readRows(tripId);

  if (rows.length === 0) {
    const text = await seedText(tripId);
    if (text.trim()) {
      const doc = new Y.Doc();
      doc.clientID = 1; // fixed, so two people seeding at once make identical content
      doc.getText('pad').insert(0, text.slice(0, MAX_PAD_CHARS));
      // The unique "seed" index makes a second attempt fail harmlessly.
      await supabase.from('trip_pad_updates').insert({ trip_id: tripId, update_b64: toB64(Y.encodeStateAsUpdate(doc)), kind: 'seed' });
      rows = await readRows(tripId);
    }
  }
  if (rows.length === 0) return '';

  const merged = Y.mergeUpdates(rows.map((r) => fromB64(r.update_b64)));
  const b64 = toB64(merged);
  if (rows.length > COMPACT_AFTER) {
    // Replace exactly the rows read; anything saved meanwhile is untouched.
    const ids = rows.map((r) => r.id);
    const { error } = await supabase.from('trip_pad_updates').insert({ trip_id: tripId, update_b64: b64, kind: 'edit' });
    if (!error) await supabase.from('trip_pad_updates').delete().in('id', ids);
  }
  return b64;
}

export async function appendPadUpdate(tripId: string, updateB64: string): Promise<void> {
  if (updateB64.length > 400_000) throw new Error('That edit is too large.');
  const supabase = await createSupabaseServer();
  const { error } = await supabase.from('trip_pad_updates').insert({ trip_id: tripId, update_b64: updateB64, kind: 'edit' });
  if (error) throw new Error(error.message);
}

// The pad as plain text (for Aero).
export async function getPadText(tripId: string): Promise<string> {
  try {
    const rows = await readRows(tripId);
    if (rows.length === 0) return '';
    const doc = new Y.Doc();
    Y.applyUpdate(doc, Y.mergeUpdates(rows.map((r) => fromB64(r.update_b64))));
    return doc.getText('pad').toString();
  } catch {
    return '';
  }
}

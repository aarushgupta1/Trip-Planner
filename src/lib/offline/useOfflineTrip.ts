'use client';

import { useEffect, useRef, useState } from 'react';
import { getAttractions, getHotels, getDayNotes } from '@/app/actions';
import type { Attraction, Hotel } from '@/lib/types';
import { getEngine } from './client';
import { readSnapshot, writeSnapshot } from './snapshot';
import type { SyncState } from './engine';

interface Args {
  tripId: string;
  attractions: Attraction[];
  hotels: Hotel[];
  dayNotes: Record<string, string>;
  setAttractions: (v: Attraction[]) => void;
  setHotels: (v: Hotel[]) => void;
  setDayNotes: (v: Record<string, string>) => void;
}

// Keeps a copy of this trip on the device, replays changes made offline when
// the connection returns, then reloads from the server so everything matches.
export function useOfflineTrip({ tripId, attractions, hotels, dayNotes, setAttractions, setHotels, setDayNotes }: Args): SyncState {
  const [sync, setSync] = useState<SyncState>(() => getEngine().getState());
  const setters = useRef({ setAttractions, setHotels, setDayNotes });
  useEffect(() => { setters.current = { setAttractions, setHotels, setDayNotes }; });
  const ready = useRef(false);

  useEffect(() => getEngine().subscribe(setSync), []);

  // On open: if there are unsent changes (or we're offline) the device copy is
  // newer than the page we were handed, so show it.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const eng = getEngine();
      const useLocal = !navigator.onLine || (await eng.pendingCount()) > 0;
      if (useLocal) {
        const [a, h, n] = await Promise.all([
          readSnapshot<Attraction[]>(tripId, 'attractions'),
          readSnapshot<Hotel[]>(tripId, 'hotels'),
          readSnapshot<Record<string, string>>(tripId, 'dayNotes'),
        ]);
        if (!cancelled) {
          if (a) setters.current.setAttractions(a);
          if (h) setters.current.setHotels(h);
          if (n) setters.current.setDayNotes(n);
        }
      }
      if (!cancelled) ready.current = true;
      void eng.flush();
    })();
    return () => { cancelled = true; };
  }, [tripId]);

  // Save the device copy as things change.
  useEffect(() => {
    if (!ready.current) return;
    const t = setTimeout(() => {
      writeSnapshot(tripId, 'attractions', attractions);
      writeSnapshot(tripId, 'hotels', hotels);
      writeSnapshot(tripId, 'dayNotes', dayNotes);
    }, 400);
    return () => clearTimeout(t);
  }, [tripId, attractions, hotels, dayNotes]);

  // Replay when back online, and keep retrying while anything is waiting.
  useEffect(() => {
    const eng = getEngine();
    const go = () => void eng.flush();
    window.addEventListener('online', go);
    const timer = setInterval(() => { if (eng.getState().pending > 0) go(); }, 30000);
    const off = eng.onFlushed(async (ids) => {
      if (!ids.includes(tripId)) return;
      try {
        const [a, h, n] = await Promise.all([getAttractions(tripId), getHotels(tripId), getDayNotes(tripId)]);
        if (eng.getState().pending > 0) return; // more queued meanwhile
        setters.current.setAttractions(a);
        setters.current.setHotels(h);
        setters.current.setDayNotes(n);
      } catch {}
    });
    return () => { window.removeEventListener('online', go); clearInterval(timer); off(); };
  }, [tripId]);

  return sync;
}

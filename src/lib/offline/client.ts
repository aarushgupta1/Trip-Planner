'use client';

import {
  addPackingItem,
  setItemShared,
  setPacked,
  deletePackingItem,
} from '@/app/packing/actions';
import {
  createAttractionObject,
  updateAttraction,
  deleteAttraction,
  restoreAttraction,
  upsertDayNote,
  createHotel,
  updateHotel,
  deleteHotel,
  restoreHotel,
} from '@/app/actions';
import type { Attraction, Hotel } from '@/lib/types';
import { uploadPhotoNow, type PhotoJob } from '@/lib/photoUpload';
import { createEngine, isNetworkError, type Engine, type Executors } from './engine';
import { getOfflineStore, type OpName } from './store';

// Already-applied replays: a create that already landed, or a delete of
// something already gone, shouldn't count as a failure.
const alreadyDone = (e: unknown) => /duplicate key|already exists|no rows|0 rows|JSON object requested/i.test(e instanceof Error ? e.message : String(e));
const tolerant =
  <A extends unknown[]>(fn: (...a: A) => Promise<unknown>) =>
  async (...a: A) => {
    try {
      return await fn(...a);
    } catch (e) {
      if (alreadyDone(e)) return;
      throw e;
    }
  };
const tolerantResult =
  <A extends unknown[]>(fn: (...a: A) => Promise<unknown>) =>
  async (...a: A) => {
    const r = await tolerant(fn)(...a);
    if (r && typeof r === 'object' && 'error' in r && alreadyDone((r as { error: unknown }).error)) return;
    return r;
  };

const executors: Executors = {
  createAttraction: tolerant(createAttractionObject),
  updateAttraction: updateAttraction as never,
  deleteAttraction: tolerant(deleteAttraction),
  restoreAttraction: tolerant(restoreAttraction),
  upsertDayNote,
  createHotel: tolerant(createHotel),
  updateHotel: updateHotel as never,
  deleteHotel: tolerant(deleteHotel),
  restoreHotel: tolerant(restoreHotel),
  addPackingItem: tolerantResult(addPackingItem),
  setPacked,
  setItemShared,
  deletePackingItem,
  addPhoto: tolerant((job: PhotoJob) => uploadPhotoNow(job)),
};

let engine: Engine | null = null;
export function getEngine(): Engine {
  if (!engine) engine = createEngine(getOfflineStore(), executors);
  return engine;
}

export const newId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

// Run `online` now when we can; otherwise (or if the connection drops
// mid-request, or earlier changes are still waiting) save the change on this
// device and send it later, in order.
async function runOrQueue<T>(tripId: string, name: OpName, args: unknown[], online: () => Promise<T>, local: () => T): Promise<T> {
  const eng = getEngine();
  const waiting = (await eng.pendingCount()) > 0;
  if (!waiting && (typeof navigator === 'undefined' || navigator.onLine)) {
    try {
      return await online();
    } catch (e) {
      if (!isNetworkError(e)) throw e;
    }
  }
  await eng.enqueue({ tripId, name, args });
  void eng.flush();
  return local();
}

type NewAttraction = Parameters<typeof createAttractionObject>[0];
export function createAttractionOffline(data: NewAttraction, editedBy: string | null, me: string | null): Promise<Attraction> {
  const withId = { ...data, id: data.id ?? newId() };
  const now = new Date().toISOString();
  return runOrQueue(
    data.trip_id,
    'createAttraction',
    [withId, editedBy],
    () => createAttractionObject(withId, editedBy),
    () =>
      ({
        ticket_urls: [],
        opening_hours: null,
        open_days: null,
        lat: null,
        lng: null,
        visible_to: null,
        ...withId,
        created_by: me,
        edited_by: editedBy,
        created_at: now,
        updated_at: now,
      }) as unknown as Attraction,
  );
}

export function updateAttractionOffline(tripId: string, id: string, patch: Parameters<typeof updateAttraction>[1], editedBy: string | null): Promise<void> {
  return runOrQueue(tripId, 'updateAttraction', [id, patch, editedBy], () => updateAttraction(id, patch, editedBy) as Promise<void>, () => undefined);
}

export function deleteAttractionOffline(tripId: string, row: Attraction): Promise<Attraction> {
  return runOrQueue(tripId, 'deleteAttraction', [row.id], () => deleteAttraction(row.id), () => row);
}

export function restoreAttractionOffline(tripId: string, row: Attraction): Promise<Attraction> {
  return runOrQueue(tripId, 'restoreAttraction', [row], () => restoreAttraction(row), () => row);
}

export function upsertDayNoteOffline(tripId: string, date: string, note: string, editedBy: string | null): Promise<void> {
  return runOrQueue(tripId, 'upsertDayNote', [tripId, date, note, editedBy], () => upsertDayNote(tripId, date, note, editedBy), () => undefined);
}

type NewHotel = Parameters<typeof createHotel>[0];
export function createHotelOffline(data: NewHotel, editedBy: string | null): Promise<Hotel> {
  const withId = { ...data, id: data.id ?? newId() };
  const now = new Date().toISOString();
  return runOrQueue(
    data.trip_id,
    'createHotel',
    [withId, editedBy],
    () => createHotel(withId, editedBy),
    () => ({ lat: null, lng: null, ...withId, edited_by: editedBy, created_at: now, updated_at: now }) as unknown as Hotel,
  );
}

export function updateHotelOffline(tripId: string, id: string, patch: Parameters<typeof updateHotel>[1], editedBy: string | null): Promise<void> {
  return runOrQueue(tripId, 'updateHotel', [id, patch, editedBy], () => updateHotel(id, patch, editedBy), () => undefined);
}

export function deleteHotelOffline(tripId: string, row: Hotel): Promise<Hotel> {
  return runOrQueue(tripId, 'deleteHotel', [row.id], () => deleteHotel(row.id), () => row);
}

export function restoreHotelOffline(tripId: string, row: Hotel): Promise<Hotel> {
  return runOrQueue(tripId, 'restoreHotel', [row], () => restoreHotel(row), () => row);
}

type PackResult = Awaited<ReturnType<typeof addPackingItem>>;
export function addPackingItemOffline(tripId: string, name: string, shared: boolean): Promise<PackResult> {
  const id = newId();
  return runOrQueue(
    tripId,
    'addPackingItem',
    [tripId, name, shared, id],
    () => addPackingItem(tripId, name, shared, id),
    () => ({ ok: true, item: { id, name: name.trim(), shared, mine: true, packed: false, addedBy: null } }) as PackResult,
  );
}
type Ok = { ok: true } | { error: string };
const okLocal = () => ({ ok: true }) as Ok;
export const setPackedOffline = (tripId: string, id: string, packed: boolean) =>
  runOrQueue<Ok>(tripId, 'setPacked', [id, packed], () => setPacked(id, packed) as Promise<Ok>, okLocal);
export const setItemSharedOffline = (tripId: string, id: string, shared: boolean) =>
  runOrQueue<Ok>(tripId, 'setItemShared', [id, shared], () => setItemShared(id, shared) as Promise<Ok>, okLocal);
export const deletePackingItemOffline = (tripId: string, id: string) =>
  runOrQueue<Ok>(tripId, 'deletePackingItem', [id], () => deletePackingItem(id) as Promise<Ok>, okLocal);

// Photos wait on this device (the shrunk files are kept with the queued change)
// and upload when there's a connection.
export function addPhotoOffline(job: PhotoJob): Promise<void> {
  return runOrQueue<void>(job.tripId, 'addPhoto', [job], () => uploadPhotoNow(job), () => undefined);
}

'use client';

import { getOfflineStore } from './store';

// The last copy of a trip's data this device saw, so the app still opens
// (and shows your trip) with no connection.
export const snapshotKey = (tripId: string, kind: 'attractions' | 'hotels' | 'dayNotes' | 'packing' | 'photos') => `${tripId}:${kind}`;

export async function readSnapshot<T>(tripId: string, kind: Parameters<typeof snapshotKey>[1]): Promise<T | null> {
  try {
    return await getOfflineStore().getSnapshot<T>(snapshotKey(tripId, kind));
  } catch {
    return null;
  }
}

export function writeSnapshot(tripId: string, kind: Parameters<typeof snapshotKey>[1], value: unknown): void {
  getOfflineStore().setSnapshot(snapshotKey(tripId, kind), value).catch(() => {});
}

'use client';

import { useEffect, useState } from 'react';
import { RefreshCw, CloudOff, Check, AlertTriangle } from 'lucide-react';
import type { SyncState } from '@/lib/offline/engine';
import { getEngine } from '@/lib/offline/client';

// Small pill in the calendar bar: what's waiting to sync, or that it's done.
export default function SyncStatus({ sync, isOnline }: { sync: SyncState; isOnline: boolean }) {
  // "All changes synced" shows for a few seconds after a sync finishes.
  const [justSynced, setJustSynced] = useState(false);
  const stamp = sync.lastSyncedAt;
  useEffect(() => {
    if (!stamp) return;
    const on = setTimeout(() => setJustSynced(true), 0);
    const off = setTimeout(() => setJustSynced(false), 6000);
    return () => { clearTimeout(on); clearTimeout(off); };
  }, [stamp]);
  if (sync.failed > 0) {
    return (
      <button
        type="button"
        onClick={() => getEngine().clearFailed()}
        className="inline-flex items-center gap-1.5 rounded-full border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700"
        title="The server turned down some changes made offline (for example, something that was deleted meanwhile). Click to dismiss."
      >
        <AlertTriangle size={12} /> {sync.failed} {sync.failed === 1 ? 'change' : 'changes'} couldn&apos;t sync
      </button>
    );
  }
  if (sync.pending > 0) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800">
        {sync.syncing && isOnline ? <RefreshCw size={12} className="animate-spin" /> : <CloudOff size={12} />}
        {sync.syncing && isOnline ? 'Syncing…' : `${sync.pending} ${sync.pending === 1 ? 'change' : 'changes'} waiting to sync`}
      </span>
    );
  }
  if (justSynced) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-green-200 bg-green-50 px-2.5 py-1 text-xs font-medium text-green-700">
        <Check size={12} /> All changes synced
      </span>
    );
  }
  return null;
}

'use client';

import { useEffect } from 'react';

// On the dashboard, quietly load each current/upcoming trip's page once so the
// service worker has it saved and the trip opens with no connection.
export default function OfflinePrefetch({ tripIds }: { tripIds: string[] }) {
  const key = tripIds.join(',');
  useEffect(() => {
    if (!key || !navigator.onLine || !('serviceWorker' in navigator)) return;
    const t = setTimeout(() => {
      for (const id of key.split(',')) fetch(`/trips/${id}`, { credentials: 'same-origin' }).catch(() => {});
    }, 1500);
    return () => clearTimeout(t);
  }, [key]);
  return null;
}

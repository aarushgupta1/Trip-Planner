'use client';

import { useCallback, useEffect, useState } from 'react';
import { signTicketUrls } from '@/app/actions';

// Tickets and documents are private. This turns the stored file addresses into
// short-lived signed links that can be opened or shown as images. A link keeps
// working for 12 hours; they're renewed after 10.
const FRESH_MS = 10 * 60 * 60 * 1000;
const cache = new Map<string, { link: string; at: number }>();
const MARKERS = ['/storage/v1/object/public/tickets/', '/storage/v1/object/sign/tickets/', '/storage/v1/object/authenticated/tickets/'];

// Where the file would be without a token. Offline, the service worker answers
// this address from its saved copy of the file.
function bareAddress(url: string): string {
  for (const m of MARKERS) {
    const i = url.indexOf(m);
    if (i !== -1) return `${url.slice(0, i)}/storage/v1/object/sign/tickets/${url.slice(i + m.length).split('?')[0]}`;
  }
  return url;
}

// Save each file on this device the first time it's seen online, so tickets
// open at the gate with no signal.
function keepOffline(url: string, link: string) {
  const flag = `ticket-saved:${bareAddress(url)}`;
  try {
    if (localStorage.getItem(flag)) return;
    fetch(link).then((r) => { if (r.ok) localStorage.setItem(flag, '1'); }).catch(() => {});
  } catch { /* storage blocked: skip */ }
}

export function useTicketLinks(urls: string[]): (url: string) => string {
  const [, bump] = useState(0);
  const key = urls.join('|');

  useEffect(() => {
    const need = key.split('|').filter((u) => u && !(cache.get(u) && Date.now() - cache.get(u)!.at < FRESH_MS));
    if (need.length === 0) return;
    let alive = true;
    signTicketUrls(need)
      .then((signed) => {
        const now = Date.now();
        for (const [u, link] of Object.entries(signed)) {
          cache.set(u, { link, at: now });
          keepOffline(u, link);
        }
        if (alive) bump((n) => n + 1);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [key]);

  return useCallback((url: string) => cache.get(url)?.link ?? bareAddress(url), []);
}

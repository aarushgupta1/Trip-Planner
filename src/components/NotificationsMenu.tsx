'use client';

import { useEffect, useRef, useState } from 'react';
import { NotificationPermissionState } from '@/lib/pushNotifications';
import { Bell, BellRing, BellOff } from 'lucide-react';

const SEEN_KEY = 'vienna-more-menu-seen';
const TOAST_MS = 3500;

interface NotificationsMenuProps {
  notifyPermission: NotificationPermissionState;
  notifySubscribed: boolean;
  onEnableNotifications: () => Promise<boolean>;
  onDisableNotifications: () => Promise<void>;
  leadMinutes: number; // how long before an event to be reminded
  onChangeLead: (minutes: number) => void;
}

const LEAD_CHOICES: [number, string][] = [[10, '10 minutes before'], [30, '30 minutes before'], [60, '1 hour before'], [120, '2 hours before']];
const leadText = (m: number) => LEAD_CHOICES.find(([v]) => v === m)?.[1] ?? `${m} minutes before`;

// The event-alerts bell in the toolbar. One click turns alerts on and a small
// note appears for a few seconds saying when you'll be notified; clicking
// again turns them off. The icon shows the current state at a glance
// (outline = not set up, ringing = on, slashed = off or blocked).
export default function NotificationsMenu({
  notifyPermission,
  notifySubscribed,
  onEnableNotifications,
  onDisableNotifications,
  leadMinutes,
  onChangeLead,
}: NotificationsMenuProps) {
  const [message, setMessage] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  // Whether this device has ever clicked the bell — once it has, the "check
  // this out" dot shouldn't keep coming back.
  const [seen, setSeen] = useState(true); // default true until checked, avoids a flash of the dot
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    try {
      setSeen(localStorage.getItem(SEEN_KEY) === '1');
    } catch {
      // If storage is unavailable, just leave it as seen — not worth nagging.
    }
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  const flash = (text: string) => {
    setMessage(text);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setMessage(null), TOAST_MS);
  };

  const handleClick = async () => {
    if (busy) return;
    setSeen(true);
    try {
      localStorage.setItem(SEEN_KEY, '1');
    } catch {
      // Best-effort — worst case the dot just comes back next visit.
    }

    if (notifyPermission === 'unsupported') {
      flash("This browser doesn't support event alerts.");
      return;
    }
    if (notifyPermission === 'denied') {
      flash('Alerts are blocked for this site. Allow notifications in your browser settings to turn them on.');
      return;
    }

    if (on) {
      // Already on: open the menu to pick how early, or turn them off.
      setOpen((o) => !o);
      return;
    }
    setBusy(true);
    try {
      const ok = await onEnableNotifications();
      flash(ok ? `Alerts on. You'll be notified ${leadText(leadMinutes)} each event.` : "Couldn't turn on alerts. Check your browser's notification settings.");
    } finally {
      setBusy(false);
    }
  };

  const on = notifyPermission === 'granted' && notifySubscribed;
  const hasBadge = !seen && notifyPermission === 'default';
  const Icon = on ? BellRing : notifyPermission === 'denied' || (notifyPermission === 'granted' && !notifySubscribed) ? BellOff : Bell;
  const label = on
    ? `Event alerts are on (${leadText(leadMinutes)} each event). Click to change.`
    : notifyPermission === 'denied'
      ? 'Event alerts are blocked in your browser settings'
      : 'Turn on event alerts';

  return (
    <div className="relative shrink-0 ml-auto">
      <button
        onClick={handleClick}
        disabled={busy}
        className={[
          'relative flex items-center px-2.5 py-1 rounded-lg border transition-colors',
          on
            ? 'border-blue-200 dark:border-blue-800 text-blue-600 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40'
            : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800',
        ].join(' ')}
        title={label}
        aria-label={label}
      >
        <Icon size={15} />
        {hasBadge && <span className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-red-500" />}
      </button>

      {open && on && (
        <div className="absolute right-0 top-full z-30 mt-1.5 w-52 overflow-hidden rounded-lg border border-gray-200 bg-white py-1 text-xs shadow-lg dark:border-gray-700 dark:bg-gray-900">
          <p className="px-3 pb-1 pt-1.5 font-mono text-[10px] uppercase tracking-wider text-gray-400">Remind me</p>
          {LEAD_CHOICES.map(([m, label]) => (
            <button
              key={m}
              onClick={() => { onChangeLead(m); setOpen(false); flash(`Got it: ${label} each event.`); }}
              className={['flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-gray-50 dark:hover:bg-gray-800', m === leadMinutes ? 'font-semibold text-blue-700 dark:text-blue-300' : 'text-gray-700 dark:text-gray-200'].join(' ')}
            >
              {label}
              {m === leadMinutes && <span aria-hidden>✓</span>}
            </button>
          ))}
          <button
            onClick={async () => { setOpen(false); setBusy(true); try { await onDisableNotifications(); flash('Alerts off.'); } finally { setBusy(false); } }}
            className="mt-1 flex w-full border-t border-gray-100 px-3 py-2 text-left text-red-600 hover:bg-gray-50 dark:border-gray-800 dark:hover:bg-gray-800"
          >
            Turn off alerts
          </button>
        </div>
      )}

      {message && (
        <div
          role="status"
          className="absolute right-0 top-full mt-1.5 z-30 w-56 rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs leading-snug text-gray-700 shadow-lg dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200"
        >
          {message}
        </div>
      )}
    </div>
  );
}

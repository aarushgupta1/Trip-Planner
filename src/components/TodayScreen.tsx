'use client';

import { CalendarDays, MapPin, X } from 'lucide-react';
import { Attraction } from '@/lib/types';
import { CATEGORY_COLORS, CATEGORY_LABELS, formatDateFull, formatTime } from '@/lib/utils';
import { DEFAULT_DURATION_MINUTES, timeToMinutes } from '@/lib/timeUtils';
import { TravelMode, TravelSegment, formatDistance, isEstimatedMode, segmentMinutes } from '@/lib/travel';

const MODE_ICON: Record<TravelMode, string> = { walk: '🚶', bus: '🚌', drive: '🚗', train: '🚆' };

// A phone-sized "what's left today": the rest of today's events in order, with
// how long it takes to get from each one to the next.
export default function TodayScreen({
  date,
  nowMinutes,
  attractions,
  travelSegments,
  travelModes,
  cityName,
  onOpen,
  onShowOnCalendar,
  onClose,
}: {
  date: string;
  nowMinutes: number;
  attractions: Attraction[];
  travelSegments: Record<string, TravelSegment>;
  travelModes: Record<string, TravelMode>;
  cityName: string | null;
  onOpen: (a: Attraction) => void;
  onShowOnCalendar: () => void;
  onClose: () => void;
}) {
  const today = attractions.filter((a) => a.scheduled_date === date);
  const timed = today.filter((a) => a.start_time).sort((a, b) => a.start_time!.localeCompare(b.start_time!));
  const anytime = today.filter((a) => !a.start_time);
  const endOf = (a: Attraction) => (a.end_time ? timeToMinutes(a.end_time) : timeToMinutes(a.start_time!) + DEFAULT_DURATION_MINUTES);
  const remaining = timed.filter((a) => endOf(a) > nowMinutes);
  const finished = timed.length - remaining.length;

  const row = (a: Attraction) => {
    const happeningNow = !!a.start_time && timeToMinutes(a.start_time) <= nowMinutes && endOf(a) > nowMinutes;
    return (
      <button
        key={a.id}
        onClick={() => onOpen(a)}
        className={['flex w-full items-start gap-3 rounded-2xl border px-3.5 py-3 text-left', happeningNow ? 'border-blue-300 bg-blue-50 dark:border-blue-800 dark:bg-blue-950/30' : 'border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800'].join(' ')}
      >
        <span className="w-16 shrink-0 pt-0.5 font-mono text-xs font-semibold text-gray-700 dark:text-gray-200">
          {a.start_time ? formatTime(a.start_time) : 'Anytime'}
          {a.end_time && <span className="block text-[10px] font-normal text-gray-400">to {formatTime(a.end_time)}</span>}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className={['h-2 w-2 shrink-0 rounded-full', CATEGORY_COLORS[a.category].dot].join(' ')} />
            <span className="truncate text-sm font-semibold text-gray-900 dark:text-gray-100">{a.name}</span>
            {happeningNow && <span className="shrink-0 rounded-full bg-blue-600 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-white">Now</span>}
          </span>
          <span className="mt-0.5 block truncate text-xs text-gray-500 dark:text-gray-400">
            {CATEGORY_LABELS[a.category]}
            {a.location && (<><span className="mx-1">·</span><MapPin size={10} className="mb-0.5 inline" /> {a.location}</>)}
          </span>
        </span>
      </button>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-gray-50 dark:bg-gray-950 sm:hidden" role="dialog" aria-label="Today">
      <div className="flex items-center justify-between border-b border-gray-200 bg-white px-4 py-3 dark:border-gray-800 dark:bg-gray-900">
        <div className="min-w-0">
          <h2 className="text-base font-bold text-gray-900 dark:text-gray-100">Today</h2>
          <p className="truncate text-xs text-gray-500 dark:text-gray-400">{formatDateFull(date)}{cityName ? ` · ${cityName}` : ''}</p>
        </div>
        <button onClick={onClose} aria-label="Close" className="rounded-lg p-2 text-gray-500"><X size={20} /></button>
      </div>

      <div className="flex-1 space-y-2 overflow-y-auto px-4 py-4">
        {anytime.length > 0 && (
          <>
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-gray-400">Anytime today</p>
            {anytime.map(row)}
            <div className="h-2" />
          </>
        )}

        {remaining.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-gray-300 px-4 py-10 text-center dark:border-gray-700">
            <p className="font-semibold text-gray-900 dark:text-gray-100">{timed.length === 0 ? 'Nothing planned today' : 'Nothing left today'}</p>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{timed.length === 0 ? 'Add something from the calendar, or ask Aero.' : 'That’s everything on the schedule. Enjoy your evening.'}</p>
          </div>
        ) : (
          <>
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-gray-400">
              {remaining.length} left{finished > 0 ? ` · ${finished} done` : ''}
            </p>
            {remaining.map((a, i) => {
              const next = remaining[i + 1];
              const key = next ? `${a.id}->${next.id}` : '';
              const seg = key ? travelSegments[key] : undefined;
              const mode = travelModes[key] ?? 'walk';
              const minutes = seg ? segmentMinutes(seg, mode) : null;
              return (
                <div key={a.id}>
                  {row(a)}
                  {seg && (
                    <div className="flex items-center gap-2 py-1.5 pl-[4.6rem] text-[11px] text-gray-500 dark:text-gray-400">
                      <span className="h-4 border-l-2 border-dashed border-gray-300 dark:border-gray-600" />
                      <span>{MODE_ICON[mode]} {formatDistance(seg.distanceMeters)} · {isEstimatedMode(mode) && '~'}{minutes != null ? `${minutes} min` : '—'}</span>
                    </div>
                  )}
                </div>
              );
            })}
          </>
        )}
      </div>

      <div className="border-t border-gray-200 bg-white px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] dark:border-gray-800 dark:bg-gray-900">
        <button onClick={onShowOnCalendar} className="flex w-full items-center justify-center gap-2 rounded-xl border border-gray-200 px-3 py-2.5 text-sm font-semibold text-gray-700 dark:border-gray-700 dark:text-gray-200">
          <CalendarDays size={15} /> See today on the calendar
        </button>
      </div>
    </div>
  );
}

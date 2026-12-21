'use client';

import { useState, useRef, useEffect } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { Attraction, Hotel } from '@/lib/types';
import {
  PIXELS_PER_HOUR,
  PIXELS_PER_MINUTE,
  LODGING_BAR_PX,
  GRID_START_HOUR,
  GRID_END_HOUR,
  DEFAULT_DURATION_MINUTES,
  generateTimeSlots,
  getEventTop,
  getEventHeight,
  timeToMinutes,
  minutesToTime,
} from '@/lib/timeUtils';
import { TravelSegment, TravelMode, segmentMinutes, formatDistance, isEstimatedMode, startLegKey, endLegKey } from '@/lib/travel';
import AttractionBlock from './AttractionBlock';
import { Footprints, Bus, Car, TrainFront, ChevronDown, AlertTriangle, BedDouble } from 'lucide-react';

const TRAVEL_MODE_ICON: Record<TravelMode, string> = {
  walk: '🚶',
  bus: '🚌',
  drive: '🚗',
  train: '🚆',
};

const TRAVEL_MODE_OPTIONS = [
  ['walk', Footprints, 'Walking'],
  ['bus', Bus, 'Bus'],
  ['drive', Car, 'Driving'],
  ['train', TrainFront, 'Train'],
] as const;

const MIN_GAP_PX = 24; // below this the gap is too tight to fit a badge without overlapping events

function TravelBadge({
  top, height, segment, mode, onModeChange, insufficient, availableMinutes, dots = 'both', caption,
}: {
  top: number; height: number; segment: TravelSegment; mode: TravelMode; onModeChange: (mode: TravelMode) => void;
  // Which ends of the dashed line get a dot (a leg to/from lodging only has an event at one end).
  dots?: 'both' | 'top' | 'bottom';
  caption?: string;
  // True when the actual gap between these two events is shorter than the
  // estimated travel time for the currently selected mode — i.e. this plan
  // probably doesn't leave enough time to get there.
  insufficient: boolean;
  availableMinutes: number;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const minutes = segmentMinutes(segment, mode);
  const estimated = isEstimatedMode(mode);

  useEffect(() => {
    if (!open) return;
    function handleClickOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [open]);

  const baseTitle = (estimated ? 'Estimated from typical travel speeds' : 'Estimated driving time (real route)') + ' — click to change how you\'re getting there';
  const title = insufficient
    ? `Only ${availableMinutes} min between these events, but getting there takes ~${minutes} min. ${baseTitle}`
    : `${caption ? `${caption}. ` : ''}${baseTitle}`;

  return (
    <div ref={ref} className="absolute left-1 right-1 z-10" style={{ top, height }}>
      {/* connector line running from the event above to the event below, so the
          badge reads as sitting "on the path between them" rather than floating */}
      <div className={['absolute left-1/2 top-0 bottom-0 -translate-x-1/2 border-l-2 border-dashed pointer-events-none', insufficient ? 'border-red-300 dark:border-red-700' : 'border-gray-300 dark:border-gray-600'].join(' ')} />
      {dots !== 'bottom' && <div className={['absolute left-1/2 top-0 -translate-x-1/2 -translate-y-1/2 w-1.5 h-1.5 rounded-full pointer-events-none', insufficient ? 'bg-red-300 dark:bg-red-700' : 'bg-gray-300 dark:bg-gray-600'].join(' ')} />}
      {dots !== 'top' && <div className={['absolute left-1/2 bottom-0 -translate-x-1/2 translate-y-1/2 w-1.5 h-1.5 rounded-full pointer-events-none', insufficient ? 'bg-red-300 dark:bg-red-700' : 'bg-gray-300 dark:bg-gray-600'].join(' ')} />}

      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}
        title={title}
        className={[
          'absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 flex items-center gap-1 pl-1.5 pr-1 py-0.5 rounded-full cursor-pointer',
          'border text-[9px] font-medium whitespace-nowrap shadow-sm transition-colors',
          insufficient
            ? (open
                ? 'bg-red-100 dark:bg-red-950 border-red-400 dark:border-red-700 text-red-700 dark:text-red-300'
                : 'bg-red-50 dark:bg-red-950/60 border-red-300 dark:border-red-800 text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900 hover:border-red-400 dark:hover:border-red-700')
            : (open
                ? 'bg-blue-100 dark:bg-blue-900 border-blue-300 dark:border-blue-700 text-blue-700 dark:text-blue-300'
                : 'bg-blue-50 dark:bg-blue-950 border-blue-200 dark:border-blue-800 text-blue-600 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900 hover:border-blue-300 dark:hover:border-blue-700'),
        ].join(' ')}
      >
        {insufficient && <AlertTriangle size={9} className="shrink-0" />}
        <span>{TRAVEL_MODE_ICON[mode]}</span>
        <span>{formatDistance(segment.distanceMeters)}</span>
        <span className="opacity-50">·</span>
        <span>{estimated && '~'}{minutes != null ? `${minutes} min` : '—'}</span>
        <ChevronDown size={9} className={['opacity-70 transition-transform', open ? 'rotate-180' : ''].join(' ')} />
      </button>

      {open && (
        <div className="absolute left-1/2 top-1/2 -translate-x-1/2 translate-y-3 flex rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-lg overflow-hidden z-30">
          {TRAVEL_MODE_OPTIONS.map(([m, Icon, label]) => (
            <button
              key={m}
              type="button"
              title={label}
              onClick={(e) => { e.stopPropagation(); onModeChange(m); setOpen(false); }}
              className={[
                'px-1.5 py-1 transition-colors',
                mode === m
                  ? 'bg-blue-500 text-white'
                  : 'text-gray-500 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-700',
              ].join(' ')}
            >
              <Icon size={12} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function TimeSlot({ id, top }: { id: string; top: number }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <div
      ref={setNodeRef}
      className={['absolute w-full border-b border-dashed border-gray-100 dark:border-gray-800 transition-colors', isOver ? 'bg-blue-100 dark:bg-blue-900/40' : ''].join(' ')}
      style={{ top, height: PIXELS_PER_HOUR / 2 }}
    />
  );
}

// A strip above/below the day's hours showing where you wake up / go to sleep.
function LodgingBar({ hotel, kind, onClick }: { hotel: Hotel | null; kind: 'start' | 'end'; onClick?: (h: Hotel) => void }) {
  if (!hotel) return <div style={{ height: LODGING_BAR_PX }} aria-hidden />;
  return (
    <button
      type="button"
      onClick={() => onClick?.(hotel)}
      title={`${hotel.name} — ${kind === 'start' ? 'where you start the day' : 'where you end the day'}`}
      className={['flex w-full items-center gap-1 bg-blue-50 px-1.5 text-left text-[10px] font-semibold text-blue-700 hover:bg-blue-100 dark:bg-blue-950/40 dark:text-blue-300 dark:hover:bg-blue-900/50', kind === 'start' ? 'border-b border-blue-100 dark:border-blue-900' : 'border-t border-blue-100 dark:border-blue-900'].join(' ')}
      style={{ height: LODGING_BAR_PX }}
    >
      <BedDouble size={11} className="shrink-0" aria-hidden />
      <span className="truncate">{hotel.name}</span>
    </button>
  );
}

interface DayColumnProps {
  startLodging?: Hotel | null;
  endLodging?: Hotel | null;
  onLodgingClick?: (hotel: Hotel) => void;
  date: string;
  attractions: Attraction[];
  onAttractionClick: (a: Attraction) => void;
  onTimeSlotClick: (date: string, time: string) => void;
  onAttractionResize: (id: string, newEndTime: string) => void;
  travelSegments: Record<string, TravelSegment>;
  travelModes: Record<string, TravelMode>;
  onTravelModeChange: (pairKey: string, mode: TravelMode) => void;
  readOnly?: boolean;
  // Minutes-since-midnight (destination-local) for "right now", only passed in for
  // whichever column is actually today — draws the current-time line.
  nowMinutes?: number | null;
  dimmed?: boolean; // another day's hourly weather is showing
}

export default function DayColumn({ startLodging = null, endLodging = null, onLodgingClick, date, attractions, onAttractionClick, onTimeSlotClick, onAttractionResize, travelSegments, travelModes, onTravelModeChange, readOnly = false, nowMinutes = null, dimmed = false }: DayColumnProps) {
  const timedAttractions = attractions
    .filter((a) => a.start_time)
    .sort((a, b) => a.start_time!.localeCompare(b.start_time!));
  const timeSlots = generateTimeSlots(date);
  const gridHeight = (GRID_END_HOUR - GRID_START_HOUR) * PIXELS_PER_HOUR;
  const [localHeights, setLocalHeights] = useState<Record<string, number>>({});

  // Always keep a current ref so window listeners aren't affected by stale closures
  const onAttractionResizeRef = useRef(onAttractionResize);
  onAttractionResizeRef.current = onAttractionResize;

  const handleGridClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (readOnly) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const y = e.clientY - rect.top;
    const rawMinutes = GRID_START_HOUR * 60 + y / PIXELS_PER_MINUTE;
    const snapped = Math.round(rawMinutes / 30) * 30;
    const clamped = Math.max(GRID_START_HOUR * 60, Math.min(snapped, (GRID_END_HOUR - 1) * 60));
    onTimeSlotClick(date, minutesToTime(clamped));
  };

  const startResize = (e: React.PointerEvent, a: Attraction) => {
    if (readOnly) return;
    e.stopPropagation();
    e.preventDefault();

    const startY = e.clientY;
    const startMinutes = timeToMinutes(a.start_time!);
    const origEndMinutes = a.end_time
      ? timeToMinutes(a.end_time)
      : startMinutes + DEFAULT_DURATION_MINUTES;

    // Cap growth at the start of whatever event comes next that day, so
    // dragging down can't silently overlap it.
    const index = timedAttractions.findIndex((x) => x.id === a.id);
    const next = timedAttractions[index + 1];
    const maxEndMinutes = next ? timeToMinutes(next.start_time!) : GRID_END_HOUR * 60;

    const snap = (clientY: number) => {
      const raw = origEndMinutes + (clientY - startY) / PIXELS_PER_MINUTE;
      const snapped = Math.round(raw / 15) * 15;
      return Math.max(startMinutes + 15, Math.min(snapped, maxEndMinutes));
    };

    const onMove = (ev: PointerEvent) => {
      const endMin = snap(ev.clientY);
      setLocalHeights((prev) => ({ ...prev, [a.id]: (endMin - startMinutes) * PIXELS_PER_MINUTE }));
    };

    const onUp = (ev: PointerEvent) => {
      const endMin = snap(ev.clientY);
      onAttractionResizeRef.current(a.id, minutesToTime(endMin));
      setLocalHeights((prev) => { const n = { ...prev }; delete n[a.id]; return n; });
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);

      // The browser follows this mouseup with a native "click" on whatever
      // element ends up under the cursor once the block has re-laid-out to
      // its new height — swallow that one click so a resize drag can't
      // accidentally open the edit modal for an event the user didn't click.
      const suppressClick = (ce: MouseEvent) => {
        ce.stopPropagation();
        ce.preventDefault();
        window.removeEventListener('click', suppressClick, true);
      };
      window.addEventListener('click', suppressClick, true);
      setTimeout(() => window.removeEventListener('click', suppressClick, true), 0);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div className={['flex flex-col border-r border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 flex-1 min-w-0 transition-opacity duration-200', dimmed ? 'opacity-35' : ''].join(' ')} style={{ height: gridHeight + 2 * LODGING_BAR_PX }}>
      <LodgingBar hotel={startLodging} kind="start" onClick={onLodgingClick} />
      <div className={['relative flex-shrink-0', readOnly ? 'cursor-default' : 'cursor-pointer'].join(' ')} style={{ height: gridHeight }} onClick={handleGridClick}>
        {Array.from({ length: GRID_END_HOUR - GRID_START_HOUR }, (_, i) =>
          i === 0 ? null : (
            <div key={i} className="absolute w-full border-t border-gray-200 dark:border-gray-800 pointer-events-none" style={{ top: i * PIXELS_PER_HOUR }} />
          )
        )}

        {timeSlots.map(({ id, top }) => (
          <TimeSlot key={id} id={id} top={top} />
        ))}

        {nowMinutes != null && nowMinutes >= GRID_START_HOUR * 60 && nowMinutes <= GRID_END_HOUR * 60 && (
          <div
            className="absolute left-0 right-0 z-20 pointer-events-none flex items-center"
            style={{ top: (nowMinutes - GRID_START_HOUR * 60) * PIXELS_PER_MINUTE }}
          >
            <div className="w-2 h-2 -ml-1 rounded-full bg-red-500 shrink-0" />
            <div className="flex-1 h-px bg-red-500" />
          </div>
        )}

        {timedAttractions.map((a) => {
          const top = getEventTop(a.start_time!);
          const height = localHeights[a.id] ?? getEventHeight(a.start_time!, a.end_time);
          return (
            <div key={a.id} className="group absolute left-0.5 right-0.5 z-10" style={{ top, height }}>
              <AttractionBlock
                attraction={a}
                height={height}
                onClick={() => onAttractionClick(a)}
                readOnly={readOnly}
                startTimezone={a.departure_timezone}
                endTimezone={a.arrival_timezone}
              />
              {!readOnly && (
                <div
                  className="absolute bottom-0 left-0 right-0 z-20 cursor-s-resize flex items-end justify-center pb-0.5"
                  style={{ height: Math.max(6, Math.min(16, height * 0.4)) }}
                  onPointerDown={(e) => startResize(e, a)}
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="w-8 h-0.5 rounded-full bg-white/70 opacity-0 group-hover:opacity-100 transition-opacity" />
                </div>
              )}
            </div>
          );
        })}

        {timedAttractions.slice(0, -1).map((a, i) => {
          const b = timedAttractions[i + 1];
          const pairKey = `${a.id}->${b.id}`;
          const segment = travelSegments[pairKey];
          if (!segment) return null;

          const aHeight = localHeights[a.id] ?? getEventHeight(a.start_time!, a.end_time);
          const prevBottom = getEventTop(a.start_time!) + aHeight;
          const nextTop = getEventTop(b.start_time!);
          const gap = nextTop - prevBottom;

          const mode = travelModes[pairKey] ?? 'walk';
          const neededMinutes = segmentMinutes(segment, mode);
          const availableMinutes = Math.round(gap / PIXELS_PER_MINUTE);
          const insufficient = neededMinutes != null && availableMinutes < neededMinutes;

          // Below this gap there's normally no room to show the badge without
          // overlapping the events around it — but a genuine "you won't make
          // it" warning is worth showing anyway, just compact.
          if (gap < MIN_GAP_PX && !insufficient) return null;

          return (
            <TravelBadge
              key={pairKey}
              top={prevBottom}
              height={gap}
              segment={segment}
              mode={mode}
              onModeChange={(m) => onTravelModeChange(pairKey, m)}
              insufficient={insufficient}
              availableMinutes={availableMinutes}
            />
          );
        })}

        {/* Lodging → first event, and last event → lodging. */}
        {(() => {
          const first = timedAttractions[0];
          const last = timedAttractions[timedAttractions.length - 1];
          const out: React.ReactNode[] = [];
          const LEG_PX = 48;
          if (startLodging && first) {
            const key = startLegKey(date, first.id);
            const seg = travelSegments[key];
            const eventTop = getEventTop(first.start_time!);
            if (seg && eventTop >= MIN_GAP_PX) {
              const top = Math.max(0, eventTop - LEG_PX);
              out.push(
                <TravelBadge key={key} top={top} height={eventTop - top} segment={seg} mode={travelModes[key] ?? 'walk'}
                  onModeChange={(m) => onTravelModeChange(key, m)} insufficient={false} availableMinutes={0}
                  dots="bottom" caption={`From ${startLodging.name}`} />
              );
            }
          }
          if (endLodging && last) {
            const key = endLegKey(date, last.id);
            const seg = travelSegments[key];
            const lastBottom = getEventTop(last.start_time!) + (localHeights[last.id] ?? getEventHeight(last.start_time!, last.end_time));
            const height = Math.min(LEG_PX, gridHeight - lastBottom);
            if (seg && height >= MIN_GAP_PX) {
              out.push(
                <TravelBadge key={key} top={lastBottom} height={height} segment={seg} mode={travelModes[key] ?? 'walk'}
                  onModeChange={(m) => onTravelModeChange(key, m)} insufficient={false} availableMinutes={0}
                  dots="top" caption={`To ${endLodging.name}`} />
              );
            }
          }
          return out;
        })()}
      </div>
      <LodgingBar hotel={endLodging} kind="end" onClick={onLodgingClick} />
    </div>
  );
}

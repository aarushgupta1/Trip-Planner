'use client';

import { useState, useTransition } from 'react';
import { Attraction, Category, Hotel } from '@/lib/types';
import { CATEGORY_LABELS, CATEGORY_ICONS, categoriesForTripType, formatDateFull, getMapsUrl, getDirectionsUrl, lodgingsForDay, CalendarTimezone } from '@/lib/utils';
import { getNowInZone } from '@/lib/tripTime';
import { useTrip } from './TripProvider';
import { attractionPlaceholder } from '@/lib/placeExamples';
import { createAttractionOffline } from '@/lib/offline/client';
import { getEditorName } from '@/lib/editorName';
import { TICKET_IMAGE_EXTENSION_RE, uploadTicketFile } from '@/lib/tickets';
import { isTicketFileTooLarge, MAX_TICKET_FILE_SIZE_LABEL } from '@/lib/ticketLimits';
import { minutesToTime, timeToMinutes, DEFAULT_DURATION_MINUTES, findTimeConflict } from '@/lib/timeUtils';
import { useOnlineStatus } from '@/lib/useOnlineStatus';
import LocationAutocomplete from './LocationAutocomplete';
import TimeInput from './TimeInput';
import ConfirmDialog from './ConfirmDialog';
import VisibilityPicker from './VisibilityPicker';
import type { TripPerson } from '@/app/trips/actions';
import { X, Upload, FileText, WifiOff, MapPin, BedDouble } from 'lucide-react';

interface CreateModalProps {
  // Both are provided when opened by clicking a specific grid slot. Left
  // undefined otherwise — then we fall back to today (or the trip's first
  // day) and leave the event untimed until the user picks a time themselves.
  date?: string;
  startTime?: string;
  // Pre-filled fields, e.g. when adding something Aero suggested.
  prefill?: Partial<{
    name: string;
    description: string;
    category: Category;
    end_time: string;
    location: string;
    opening_hours: string;
    open_days: string;
  }>;
  people: TripPerson[];
  currentUserId: string;
  allAttractions: Attraction[];
  hotels: Hotel[];
  onClose: () => void;
  onCreated: (attraction: Attraction) => void;
}

export default function CreateModal({ date, startTime, prefill, people, currentUserId, allAttractions, hotels, onClose, onCreated }: CreateModalProps) {
  const { trip, dates: tripDates, getCityForDate, cityNames, homeZoneLabel } = useTrip();
  const today = getNowInZone(trip.timezone).date;
  const defaultDate = date ?? (tripDates.includes(today) ? today : tripDates[0]);
  const defaultStartTime = startTime ?? '';
  const defaultEndTime = defaultStartTime
    ? minutesToTime(timeToMinutes(defaultStartTime) + DEFAULT_DURATION_MINUTES)
    : '';

  const initialForm = {
    name: prefill?.name ?? '',
    description: prefill?.description ?? '',
    category: (prefill?.category ?? 'other') as Category,
    scheduled_date: defaultDate,
    start_time: defaultStartTime,
    end_time: prefill?.end_time || defaultEndTime,
    location: prefill?.location ?? '',
    opening_hours: prefill?.opening_hours ?? '',
    open_days: prefill?.open_days ?? '',
    departure_timezone: 'local' as CalendarTimezone,
    arrival_timezone: 'local' as CalendarTimezone,
  };
  const [visibleTo, setVisibleTo] = useState<string[] | null>(null);
  const [form, setForm] = useState(initialForm);
  const [pendingTickets, setPendingTickets] = useState<File[]>([]);
  const [isPending, startTransition] = useTransition();
  const [conflictError, setConflictError] = useState<string | null>(null);
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);
  const [ticketError, setTicketError] = useState<string | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const isOnline = useOnlineStatus();

  // No saved lat/lng yet for a brand new event — getMapsUrl falls back to a
  // plain-text link built from whatever's currently typed, so this shows up
  // immediately rather than only after the first save.
  const mapsUrl = getMapsUrl({ lat: null, lng: null, location: form.location });

  // The hotel(s) assigned to the currently-picked day — same "more than one
  // can apply" reasoning as the day header badges. No distance number here
  // (a brand new event has no geocoded lat/lng yet), just a directions link
  // built from address text on both ends.
  const hotelsToday = lodgingsForDay(hotels, form.scheduled_date);

  const handleClose = () => {
    const hasChanges =
      (Object.keys(initialForm) as (keyof typeof initialForm)[]).some((key) => form[key] !== initialForm[key]) ||
      pendingTickets.length > 0;
    if (hasChanges) {
      setShowDiscardConfirm(true);
      return;
    }
    onClose();
  };

  const categories = categoriesForTripType(trip.trip_type);

  const handleCreate = () => {
    if (!form.name.trim()) return;
    if (!form.scheduled_date || !form.start_time || !form.end_time) {
      setConflictError('Day, start time, and end time are all required.');
      return;
    }
    const conflict = findTimeConflict(allAttractions, form.scheduled_date, form.start_time, form.end_time);
    if (conflict) {
      setConflictError(`Conflicts with "${conflict.name}"`);
      return;
    }
    setConflictError(null);
    setTicketError(null);
    setCreateError(null);
    startTransition(async () => {
      let attraction;
      try {
        attraction = await createAttractionOffline(
          {
            trip_id: trip.id,
            name: form.name.trim(),
            description: form.description || null,
            category: form.category,
            scheduled_date: form.scheduled_date || null,
            start_time: form.start_time || null,
            end_time: form.end_time || null,
            notes: null,
            location: form.location.trim() || null,
            opening_hours: form.opening_hours.trim() || null,
            open_days: form.open_days.trim() || null,
            departure_timezone: form.departure_timezone,
            arrival_timezone: form.arrival_timezone,
            visible_to: visibleTo,
          },
          getEditorName(),
          currentUserId
        );
      } catch (err) {
        setCreateError(err instanceof Error ? err.message : "Couldn't save — try again.");
        return;
      }

      let ticketUrls = attraction.ticket_urls;
      if (pendingTickets.length > 0) {
        try {
          const uploaded = await Promise.all(pendingTickets.map((file) => uploadTicketFile(attraction.id, file)));
          ticketUrls = [...ticketUrls, ...uploaded];
        } catch (err) {
          setTicketError(
            err instanceof Error ? err.message : 'Some tickets failed to upload — you can add them from the event afterward.'
          );
        }
      }

      onCreated({ ...attraction, ticket_urls: ticketUrls });
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onMouseDown={(e) => { if (e.target === e.currentTarget) handleClose(); }}
    >
      <div
        className="bg-white dark:bg-gray-900 rounded-2xl border-t-2 border-t-blue-600 shadow-2xl w-full max-w-md max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100 dark:border-gray-800 sticky top-0 z-10 bg-white dark:bg-gray-900 rounded-t-2xl">
          <h2 className="font-bold text-gray-900 dark:text-gray-100">New Event</h2>
          <button
            onClick={handleClose}
            className="text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 transition-colors rounded-full p-1 hover:bg-gray-100 dark:hover:bg-gray-800"
          >
            <X size={17} />
          </button>
        </div>

        {!isOnline && (
          <div className="flex items-center gap-2 px-6 py-2 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-xs">
            <WifiOff size={13} className="shrink-0" />
            You&apos;re offline — this will be saved on your device and synced later. Tickets can be added once you&apos;re online.
          </div>
        )}

        {/* Form */}
        <div className="px-6 py-5 space-y-4">
          {/* Name */}
          <div>
            <label className="block text-[11px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1.5">
              Name <span className="text-red-400">*</span>
            </label>
            <input
              autoFocus
              type="text"
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              onKeyDown={(e) => e.key === 'Enter' && handleCreate()}
              className="w-full px-3.5 py-2.5 border border-gray-200 dark:border-gray-700 rounded-xl text-sm bg-gray-50 dark:bg-gray-800 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              placeholder={attractionPlaceholder(getCityForDate(form.scheduled_date).name)}
            />
          </div>

          {/* Day */}
          <div>
            <label className="block text-[11px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1.5">
              Day <span className="text-red-400">*</span>
            </label>
            <select
              value={form.scheduled_date}
              onChange={(e) => setForm((f) => ({ ...f, scheduled_date: e.target.value }))}
              className="w-full px-3.5 py-2.5 border border-gray-200 dark:border-gray-700 rounded-xl text-sm bg-gray-50 dark:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500 text-gray-700 dark:text-gray-200"
            >
              {tripDates.map((d) => (
                <option key={d} value={d}>
                  {formatDateFull(d)} — {getCityForDate(d).name}
                </option>
              ))}
            </select>
          </div>

          {/* Times */}
          <div>
            <div className="grid grid-cols-2 gap-5">
              <div>
                <label className="block text-[11px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1.5">
                  Start time <span className="text-red-400">*</span>
                </label>
                <TimeInput
                  value={form.start_time}
                  onChange={(v) => { setConflictError(null); setForm((f) => ({ ...f, start_time: v })); }}
                  className="w-full px-3.5 py-2.5 border border-gray-200 dark:border-gray-700 rounded-xl text-sm bg-gray-50 dark:bg-gray-800 dark:text-gray-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1.5">
                  End time <span className="text-red-400">*</span>
                </label>
                <TimeInput
                  value={form.end_time}
                  onChange={(v) => { setConflictError(null); setForm((f) => ({ ...f, end_time: v })); }}
                  className="w-full px-3.5 py-2.5 border border-gray-200 dark:border-gray-700 rounded-xl text-sm bg-gray-50 dark:bg-gray-800 dark:text-gray-100"
                />
              </div>
            </div>
            {conflictError && (
              <p className="mt-1.5 text-xs text-red-500 dark:text-red-400 font-medium">{conflictError}</p>
            )}
          </div>

          <VisibilityPicker people={people} currentUserId={currentUserId} value={visibleTo} onChange={setVisibleTo} canChange />

          {/* Category */}
          <div>
            <label className="block text-[11px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1.5">
              Category
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              {categories.map((cat) => (
                <label
                  key={cat}
                  className={[
                    'flex items-center gap-2 px-3 py-2 border rounded-xl cursor-pointer text-xs font-medium transition-colors',
                    form.category === cat
                      ? 'border-blue-400 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                      : 'border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800 text-gray-600 dark:text-gray-300',
                  ].join(' ')}
                >
                  <input
                    type="radio"
                    name="create-category"
                    value={cat}
                    checked={form.category === cat}
                    onChange={() => setForm((f) => ({ ...f, category: cat }))}
                    className="sr-only"
                  />
                  {CATEGORY_ICONS[cat]} {CATEGORY_LABELS[cat]}
                </label>
              ))}
            </div>
            {form.category === 'flights' && (
              <div className="mt-2 px-3 py-2 border border-dashed border-gray-300 dark:border-gray-600 rounded-xl text-xs text-gray-600 dark:text-gray-300 flex flex-col gap-1.5">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.departure_timezone === 'home'}
                    onChange={(e) => setForm((f) => ({ ...f, departure_timezone: e.target.checked ? 'home' : 'local' }))}
                    className="rounded border-gray-300 dark:border-gray-600 text-blue-600 focus:ring-blue-500"
                  />
                  Departure time is in home time ({homeZoneLabel})
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.arrival_timezone === 'home'}
                    onChange={(e) => setForm((f) => ({ ...f, arrival_timezone: e.target.checked ? 'home' : 'local' }))}
                    className="rounded border-gray-300 dark:border-gray-600 text-blue-600 focus:ring-blue-500"
                  />
                  Arrival time is in home time ({homeZoneLabel})
                </label>
              </div>
            )}
          </div>

          {/* Location */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-[11px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide">
                Location
              </label>
              {mapsUrl && (
                <a
                  href={mapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="flex items-center gap-1 text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                >
                  <MapPin size={11} />
                  Open in Maps
                </a>
              )}
            </div>
            <LocationAutocomplete
              value={form.location}
              onChange={(v) => setForm((f) => ({ ...f, location: v }))}
              className="w-full px-3.5 py-2.5 border border-gray-200 dark:border-gray-700 rounded-xl text-sm bg-gray-50 dark:bg-gray-800 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500 placeholder-gray-300 dark:placeholder-gray-600"
              placeholder={`Address or place name (${cityNames})`}
            />
          </div>

          {/* Directions from the day's hotel(s) — no distance shown yet since
              a brand new event has no geocoded lat/lng until it's saved. */}
          {hotelsToday.length > 0 && form.location.trim() && (
            <div className="space-y-1.5">
              {hotelsToday.map(({ hotel, role }) => {
                // Heading back to where you end the day goes the other way.
                const there = { lat: null, lng: null, location: form.location };
                const directionsUrl = role === 'end' ? getDirectionsUrl(there, hotel) : getDirectionsUrl(hotel, there);
                if (!directionsUrl) return null;
                return (
                  <div
                    key={hotel.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-blue-50 dark:bg-blue-950/30 border border-blue-100 dark:border-blue-900 text-[11px]"
                  >
                    <span className="flex items-center gap-1.5 text-blue-700 dark:text-blue-300 min-w-0">
                      <BedDouble size={12} className="shrink-0" />
                      <span className="truncate">{role === 'end' ? `To ${hotel.name} (end of day)` : role === 'start' ? `From ${hotel.name} (start of day)` : `From ${hotel.name}`}</span>
                    </span>
                    <a
                      href={directionsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="shrink-0 font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      Directions
                    </a>
                  </div>
                );
              })}
            </div>
          )}

          {/* Hours + days open */}
          <div className="grid grid-cols-2 gap-5">
            <div>
              <label className="block text-[11px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1.5">
                Opening hours
              </label>
              <input
                type="text"
                value={form.opening_hours}
                onChange={(e) => setForm((f) => ({ ...f, opening_hours: e.target.value }))}
                className="w-full px-3.5 py-2.5 border border-gray-200 dark:border-gray-700 rounded-xl text-sm bg-gray-50 dark:bg-gray-800 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500 placeholder-gray-300 dark:placeholder-gray-600"
                placeholder="e.g. 9:00 AM – 5:00 PM"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1.5">
                Days open
              </label>
              <input
                type="text"
                value={form.open_days}
                onChange={(e) => setForm((f) => ({ ...f, open_days: e.target.value }))}
                className="w-full px-3.5 py-2.5 border border-gray-200 dark:border-gray-700 rounded-xl text-sm bg-gray-50 dark:bg-gray-800 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500 placeholder-gray-300 dark:placeholder-gray-600"
                placeholder="e.g. Tue–Sun"
              />
            </div>
          </div>

          {/* Description */}
          <div>
            <label className="block text-[11px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1.5">
              Description
            </label>
            <textarea
              value={form.description}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              rows={2}
              className="w-full px-3.5 py-2.5 border border-gray-200 dark:border-gray-700 rounded-xl text-sm bg-gray-50 dark:bg-gray-800 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none placeholder-gray-300 dark:placeholder-gray-600"
              placeholder="Brief description..."
            />
          </div>

          {/* Tickets */}
          <div>
            <label className="block text-[11px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1.5">
              Tickets
            </label>
            <div className="space-y-1.5">
              {pendingTickets.map((file, i) => {
                const isImage = TICKET_IMAGE_EXTENSION_RE.test(file.name);
                return (
                  <div
                    key={`${file.name}-${i}`}
                    className="flex items-center gap-2 px-2.5 py-2 border border-gray-200 dark:border-gray-700 rounded-xl bg-gray-50 dark:bg-gray-800"
                  >
                    {isImage ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={URL.createObjectURL(file)}
                        alt={file.name}
                        className="w-9 h-9 rounded-lg object-cover border border-gray-200 dark:border-gray-700 shrink-0"
                      />
                    ) : (
                      <div className="w-9 h-9 rounded-lg bg-gray-100 dark:bg-gray-700 flex items-center justify-center text-gray-400 dark:text-gray-500 shrink-0">
                        <FileText size={16} />
                      </div>
                    )}
                    <span className="flex-1 min-w-0 truncate text-xs text-gray-600 dark:text-gray-300">
                      {file.name}
                    </span>
                    <button
                      type="button"
                      onClick={() => setPendingTickets((prev) => prev.filter((_, idx) => idx !== i))}
                      className="shrink-0 p-1 text-gray-400 hover:text-red-500 dark:hover:text-red-400 transition-colors"
                      title="Remove ticket"
                    >
                      <X size={14} />
                    </button>
                  </div>
                );
              })}

              {isOnline && (
                <label className="flex items-center justify-center gap-1.5 px-3 py-2 border border-dashed border-gray-300 dark:border-gray-600 rounded-xl text-xs font-medium text-gray-500 dark:text-gray-400 cursor-pointer hover:border-blue-400 dark:hover:border-blue-600 hover:text-blue-600 dark:hover:text-blue-400 transition-colors">
                  <Upload size={14} />
                  Add ticket
                  <input
                    type="file"
                    accept="image/*,application/pdf"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      if (isTicketFileTooLarge(file)) {
                        setTicketError(`"${file.name}" is over the ${MAX_TICKET_FILE_SIZE_LABEL} limit.`);
                        return;
                      }
                      setTicketError(null);
                      setPendingTickets((prev) => [...prev, file]);
                    }}
                  />
                </label>
              )}
              {ticketError && (
                <p className="text-xs text-red-500 dark:text-red-400 font-medium">{ticketError}</p>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 pb-5">
          {createError && (
            <p className="mb-2 text-xs text-red-500 dark:text-red-400 font-medium">{createError}</p>
          )}
          <div className="flex gap-3">
            <button
              onClick={onClose}
              className="flex-1 px-4 py-2.5 border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 rounded-xl text-sm font-medium hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={handleCreate}
              disabled={isPending || !form.name.trim() || !form.scheduled_date || !form.start_time || !form.end_time}
              className="flex-1 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-sm font-semibold transition-colors"
            >
              {isPending ? 'Adding…' : 'Add to trip'}
            </button>
          </div>
        </div>
      </div>

      {showDiscardConfirm && (
        <ConfirmDialog
          message="Discard unsaved changes?"
          onConfirm={onClose}
          onCancel={() => setShowDiscardConfirm(false)}
        />
      )}
    </div>
  );
}

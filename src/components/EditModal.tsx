'use client';

import { useState, useTransition } from 'react';
import { Attraction, Category, Hotel } from '@/lib/types';
import { CATEGORY_LABELS, CATEGORY_ICONS, categoriesForTripType, formatDateFull, getMapsUrl, getDirectionsUrl, distanceKm, lodgingsForDay, timeAgo } from '@/lib/utils';
import { useTrip } from './TripProvider';
import { removeTicketUrl } from '@/app/actions';
import { updateAttractionOffline, deleteAttractionOffline } from '@/lib/offline/client';
import { changedFields } from '@/lib/offline/engine';
import { getEditorName } from '@/lib/editorName';
import { useTicketLinks } from '@/lib/useTicketLinks';
import { TICKET_IMAGE_EXTENSION_RE, ticketFilename, uploadTicketFile } from '@/lib/tickets';
import { isTicketFileTooLarge, MAX_TICKET_FILE_SIZE_LABEL } from '@/lib/ticketLimits';
import { findTimeConflict } from '@/lib/timeUtils';
import LocationAutocomplete from './LocationAutocomplete';
import TimeInput from './TimeInput';
import ConfirmDialog from './ConfirmDialog';
import VisibilityPicker from './VisibilityPicker';
import type { TripPerson } from '@/app/trips/actions';
import { X, Trash2, Save, Upload, FileText, WifiOff, MapPin, Link2, Check, BedDouble } from 'lucide-react';

interface EditModalProps {
  people: TripPerson[];
  currentUserId: string;
  attraction: Attraction;
  allAttractions: Attraction[];
  hotels: Hotel[];
  onClose: () => void;
  onSaved: (updated: Attraction) => void;
  onDeleted: (deleted: Attraction) => void;
  readOnly?: boolean;
}

export default function EditModal({ people, currentUserId, attraction, allAttractions, hotels, onClose, onSaved, onDeleted, readOnly = false }: EditModalProps) {
  // Legacy unscheduled events (from before the "Unscheduled" option was
  // removed) fall back to the trip's first day rather than an empty value,
  // since every event now needs a real scheduled date.
  const { trip, dates: tripDates, getCityForDate, cityNames, homeZoneLabel } = useTrip();
  const initialForm = {
    name: attraction.name,
    description: attraction.description ?? '',
    category: attraction.category,
    scheduled_date: attraction.scheduled_date ?? tripDates[0],
    start_time: attraction.start_time ?? '',
    end_time: attraction.end_time ?? '',
    notes: attraction.notes ?? '',
    location: attraction.location ?? '',
    opening_hours: attraction.opening_hours ?? '',
    open_days: attraction.open_days ?? '',
    departure_timezone: attraction.departure_timezone,
    arrival_timezone: attraction.arrival_timezone,
  };
  const [form, setForm] = useState(initialForm);
  const [visibleTo, setVisibleTo] = useState<string[] | null>(attraction.visible_to ?? null);
  const isCreator = !attraction.created_by || attraction.created_by === currentUserId;
  const [isPending, startTransition] = useTransition();
  const [isDeleting, setIsDeleting] = useState(false);
  const [conflictError, setConflictError] = useState<string | null>(null);
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);
  const [tickets, setTickets] = useState(attraction.ticket_urls ?? []);
  const linkFor = useTicketLinks(tickets);
  const [uploadingTicket, setUploadingTicket] = useState(false);
  const [ticketError, setTicketError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);
  // Prefer the precise geocoded coordinates from the last save, but as soon
  // as the location text is changed, fall back to a plain-text maps link
  // built from whatever's currently typed — getMapsUrl doesn't need lat/lng,
  // so there's no need to wait for a save+reopen before showing this at all.
  const mapsUrl =
    form.location.trim() === (attraction.location ?? '').trim()
      ? getMapsUrl(attraction)
      : getMapsUrl({ lat: null, lng: null, location: form.location });

  // The hotel(s) assigned to this event's day — usually one, but more than
  // one can be assigned to the same day (comparing options, a mid-stay
  // switch), so this shows one distance/directions line per match rather
  // than assuming a single "the" hotel.
  const hotelsToday = form.scheduled_date
    ? lodgingsForDay(hotels, form.scheduled_date)
    : [];
  // Same "prefer the saved geocode, fall back to whatever's currently typed"
  // reasoning as mapsUrl above.
  const destinationPoint =
    form.location.trim() === (attraction.location ?? '').trim()
      ? { lat: attraction.lat, lng: attraction.lng, location: attraction.location }
      : { lat: null, lng: null, location: form.location };

  // Copies a link that opens straight to this event (?event=<id>) — handled
  // in CalendarBoard, which reads it on mount, jumps to the right day, and
  // opens this same modal. Lets someone text "check this out" instead of
  // "open the app, go to Tuesday, find the dinner reservation."
  const handleCopyLink = async () => {
    const url = `${window.location.origin}${window.location.pathname}?event=${attraction.id}`;
    try {
      await navigator.clipboard.writeText(url);
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 2000);
    } catch {
      // Clipboard API can fail (permissions, insecure context) — no real
      // fallback worth building for a family trip app; worst case the
      // button just doesn't visibly confirm anything.
    }
  };

  const handleClose = () => {
    const hasChanges = (Object.keys(initialForm) as (keyof typeof initialForm)[]).some(
      (key) => form[key] !== initialForm[key]
    );
    if (hasChanges) {
      setShowDiscardConfirm(true);
      return;
    }
    onClose();
  };

  const handleDelete = async () => {
    setDeleteError(null);
    setIsDeleting(true);
    try {
      const deleted = await deleteAttractionOffline(attraction.trip_id, attraction);
      onDeleted(deleted);
      onClose();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Couldn't delete — try again.");
      setIsDeleting(false);
    }
  };

  const handleTicketUpload = async (file: File) => {
    setTicketError(null);
    setUploadingTicket(true);
    try {
      const url = await uploadTicketFile(attraction.id, file);
      setTickets((prev) => [...prev, url]);
    } catch (err) {
      setTicketError(err instanceof Error ? err.message : 'Upload failed — try again.');
    } finally {
      setUploadingTicket(false);
    }
  };

  const handleTicketDelete = async (url: string) => {
    setTicketError(null);
    setTickets((prev) => prev.filter((u) => u !== url));
    try {
      await removeTicketUrl(attraction.id, url);
    } catch (err) {
      // Roll back the optimistic removal so the ticket doesn't just vanish
      // from view while it's still sitting in the database.
      setTickets((prev) => (prev.includes(url) ? prev : [...prev, url]));
      setTicketError(err instanceof Error ? err.message : "Couldn't remove ticket — try again.");
    }
  };
  const categories = categoriesForTripType(trip.trip_type, attraction.category);

  const handleSave = () => {
    if (!form.name.trim()) return;
    if (!form.scheduled_date || !form.start_time || !form.end_time) {
      setConflictError('Day, start time, and end time are all required.');
      return;
    }
    const conflict = findTimeConflict(
      allAttractions,
      form.scheduled_date,
      form.start_time,
      form.end_time,
      attraction.id
    );
    if (conflict) {
      setConflictError(`Conflicts with "${conflict.name}"`);
      return;
    }
    setConflictError(null);
    setSaveError(null);
    startTransition(async () => {
      const patch: Partial<Attraction> = {
        name: form.name.trim(),
        description: form.description || null,
        category: form.category as Category,
        scheduled_date: form.scheduled_date || null,
        start_time: form.start_time || null,
        end_time: form.end_time || null,
        notes: form.notes || null,
        opening_hours: form.opening_hours.trim() || null,
        open_days: form.open_days.trim() || null,
        departure_timezone: form.departure_timezone,
        arrival_timezone: form.arrival_timezone,
        ...(isCreator ? { visible_to: visibleTo } : {}),
      };
      // Only send location when it actually changed, so the server doesn't
      // re-geocode on every save (e.g. just moving the time).
      const trimmedLocation = form.location.trim() || null;
      if (trimmedLocation !== attraction.location) {
        patch.location = trimmedLocation;
      }
      try {
        const editedBy = getEditorName();
        await updateAttractionOffline(attraction.trip_id, attraction.id, changedFields(attraction, patch), editedBy);
        onSaved({ ...attraction, ...patch, edited_by: editedBy, updated_at: new Date().toISOString() });
      } catch (err) {
        setSaveError(err instanceof Error ? err.message : "Couldn't save — try again.");
      }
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
          <h2 className="font-bold text-gray-900 dark:text-gray-100">Edit Event</h2>
          <div className="flex items-center gap-1">
            <button
              onClick={handleCopyLink}
              title="Copy a link to this event"
              className="text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 transition-colors rounded-full p-1 hover:bg-gray-100 dark:hover:bg-gray-800"
            >
              {linkCopied ? <Check size={16} className="text-emerald-500" /> : <Link2 size={16} />}
            </button>
            <button
              onClick={handleClose}
              className="text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 transition-colors rounded-full p-1 hover:bg-gray-100 dark:hover:bg-gray-800"
            >
              <X size={17} />
            </button>
          </div>
        </div>

        {readOnly && (
          <div className="flex items-center gap-2 px-6 py-2 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-xs">
            <WifiOff size={13} className="shrink-0" />
            You&apos;re offline — read-only until you&apos;re back online.
          </div>
        )}

        {attraction.edited_by && (
          <div className="px-6 pt-3 text-[11px] text-gray-400 dark:text-gray-500">
            Last edited by <span className="font-medium text-gray-500 dark:text-gray-400">{attraction.edited_by}</span> · {timeAgo(new Date(attraction.updated_at).getTime())}
          </div>
        )}

        {/* Form */}
        <div className="px-6 py-5 space-y-4">
          {/* Name + actions */}
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <label className="block text-[11px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1.5">
                Name <span className="text-red-400">*</span>
              </label>
              <input
                required
                type="text"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                disabled={readOnly}
                className="w-full px-3.5 py-2.5 border border-gray-200 dark:border-gray-700 rounded-xl text-sm bg-gray-50 dark:bg-gray-800 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-60"
              />
            </div>
            <button
              onClick={handleSave}
              disabled={isPending || isDeleting || !form.name.trim() || readOnly || !form.scheduled_date || !form.start_time || !form.end_time}
              title="Save changes"
              className="shrink-0 flex items-center gap-1.5 px-3.5 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-sm font-semibold transition-colors"
            >
              <Save size={16} />
              {isPending ? 'Saving…' : 'Save'}
            </button>
            <button
              onClick={handleDelete}
              disabled={isDeleting || isPending || readOnly}
              title="Delete event"
              className="shrink-0 p-2.5 text-red-500 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 hover:text-red-700 dark:hover:text-red-300 rounded-xl transition-colors disabled:opacity-40"
            >
              <Trash2 size={18} />
            </button>
          </div>

          {(saveError || deleteError) && (
            <p className="-mt-2 text-xs text-red-500 dark:text-red-400 font-medium">
              {saveError || deleteError}
            </p>
          )}

          {/* Day */}
          <div>
            <label className="block text-[11px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1.5">
              Day <span className="text-red-400">*</span>
            </label>
            <select
              value={form.scheduled_date}
              onChange={(e) => setForm((f) => ({ ...f, scheduled_date: e.target.value }))}
              disabled={readOnly}
              className="w-full px-3.5 py-2.5 border border-gray-200 dark:border-gray-700 rounded-xl text-sm bg-gray-50 dark:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500 text-gray-700 dark:text-gray-200 disabled:cursor-not-allowed disabled:opacity-60"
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
                  disabled={readOnly}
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
                  disabled={readOnly}
                  className="w-full px-3.5 py-2.5 border border-gray-200 dark:border-gray-700 rounded-xl text-sm bg-gray-50 dark:bg-gray-800 dark:text-gray-100"
                />
              </div>
            </div>
            {conflictError && (
              <p className="mt-1.5 text-xs text-red-500 dark:text-red-400 font-medium">{conflictError}</p>
            )}
          </div>

          <VisibilityPicker people={people} currentUserId={currentUserId} value={visibleTo} onChange={setVisibleTo} canChange={isCreator} disabled={readOnly} />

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
                    'flex items-center gap-2 px-3 py-2 border rounded-xl text-xs font-medium transition-colors',
                    readOnly ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
                    form.category === cat
                      ? 'border-blue-400 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                      : 'border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800 text-gray-600 dark:text-gray-300',
                  ].join(' ')}
                >
                  <input
                    type="radio"
                    name="edit-category"
                    value={cat}
                    checked={form.category === cat}
                    onChange={() => setForm((f) => ({ ...f, category: cat }))}
                    disabled={readOnly}
                    className="sr-only"
                  />
                  {CATEGORY_ICONS[cat]} {CATEGORY_LABELS[cat]}
                </label>
              ))}
            </div>
            {form.category === 'flights' && (
              <div className="mt-2 px-3 py-2 border border-dashed border-gray-300 dark:border-gray-600 rounded-xl text-xs text-gray-600 dark:text-gray-300 flex flex-col gap-1.5">
                <label className={['flex items-center gap-2', readOnly ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'].join(' ')}>
                  <input
                    type="checkbox"
                    checked={form.departure_timezone === 'home'}
                    onChange={(e) => setForm((f) => ({ ...f, departure_timezone: e.target.checked ? 'home' : 'local' }))}
                    disabled={readOnly}
                    className="rounded border-gray-300 dark:border-gray-600 text-blue-600 focus:ring-blue-500"
                  />
                  Departure time is in home time ({homeZoneLabel})
                </label>
                <label className={['flex items-center gap-2', readOnly ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'].join(' ')}>
                  <input
                    type="checkbox"
                    checked={form.arrival_timezone === 'home'}
                    onChange={(e) => setForm((f) => ({ ...f, arrival_timezone: e.target.checked ? 'home' : 'local' }))}
                    disabled={readOnly}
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
              disabled={readOnly}
              className="w-full px-3.5 py-2.5 border border-gray-200 dark:border-gray-700 rounded-xl text-sm bg-gray-50 dark:bg-gray-800 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500 placeholder-gray-300 dark:placeholder-gray-600"
              placeholder={`Address or place name (${cityNames})`}
            />
          </div>

          {/* Distance/directions from the day's hotel(s) — only shown when
              there's actually a hotel assigned to this event's day and a
              location to measure to. */}
          {hotelsToday.length > 0 && (destinationPoint.lat != null || destinationPoint.location) && (
            <div className="space-y-1.5">
              {hotelsToday.map(({ hotel, role }) => {
                // Heading back to where you end the day goes the other way.
                const directionsUrl = role === 'end' ? getDirectionsUrl(destinationPoint, hotel) : getDirectionsUrl(hotel, destinationPoint);
                const dist =
                  hotel.lat != null && hotel.lng != null && destinationPoint.lat != null && destinationPoint.lng != null
                    ? distanceKm({ lat: hotel.lat, lng: hotel.lng }, { lat: destinationPoint.lat, lng: destinationPoint.lng })
                    : null;
                return (
                  <div
                    key={hotel.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-blue-50 dark:bg-blue-950/30 border border-blue-100 dark:border-blue-900 text-[11px]"
                  >
                    <span className="flex items-center gap-1.5 text-blue-700 dark:text-blue-300 min-w-0" title="Straight-line distance, not a driving/walking route">
                      <BedDouble size={12} className="shrink-0" />
                      <span className="truncate">
                        {dist != null
                          ? `≈ ${dist < 10 ? dist.toFixed(1) : Math.round(dist)} km ${role === 'end' ? 'to' : 'from'} ${hotel.name}`
                          : `${role === 'end' ? 'To' : 'From'} ${hotel.name}`}
                        {role === 'start' ? ' · start of day' : role === 'end' ? ' · end of day' : ''}
                      </span>
                    </span>
                    {directionsUrl && (
                      <a
                        href={directionsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="shrink-0 font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                      >
                        Directions
                      </a>
                    )}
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
                disabled={readOnly}
                className="w-full px-3.5 py-2.5 border border-gray-200 dark:border-gray-700 rounded-xl text-sm bg-gray-50 dark:bg-gray-800 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500 placeholder-gray-300 dark:placeholder-gray-600 disabled:cursor-not-allowed disabled:opacity-60"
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
                disabled={readOnly}
                className="w-full px-3.5 py-2.5 border border-gray-200 dark:border-gray-700 rounded-xl text-sm bg-gray-50 dark:bg-gray-800 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500 placeholder-gray-300 dark:placeholder-gray-600 disabled:cursor-not-allowed disabled:opacity-60"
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
              rows={3}
              disabled={readOnly}
              className="w-full px-3.5 py-2.5 border border-gray-200 dark:border-gray-700 rounded-xl text-sm bg-gray-50 dark:bg-gray-800 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none placeholder-gray-300 dark:placeholder-gray-600 disabled:cursor-not-allowed disabled:opacity-60"
            />
          </div>

          {/* Tickets */}
          <div>
            <label className="block text-[11px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1.5">
              Tickets
            </label>
            <div className="space-y-1.5">
              {tickets.map((url) => {
                const filename = ticketFilename(url);
                const isImage = TICKET_IMAGE_EXTENSION_RE.test(filename);
                return (
                  <div
                    key={url}
                    className="flex items-center gap-2 px-2.5 py-2 border border-gray-200 dark:border-gray-700 rounded-xl bg-gray-50 dark:bg-gray-800"
                  >
                    <a href={linkFor(url)} target="_blank" rel="noopener noreferrer" className="shrink-0">
                      {isImage ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={linkFor(url)}
                          alt={filename}
                          className="w-9 h-9 rounded-lg object-cover border border-gray-200 dark:border-gray-700"
                        />
                      ) : (
                        <div className="w-9 h-9 rounded-lg bg-gray-100 dark:bg-gray-700 flex items-center justify-center text-gray-400 dark:text-gray-500">
                          <FileText size={16} />
                        </div>
                      )}
                    </a>
                    <a
                      href={linkFor(url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 min-w-0 truncate text-xs text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      {filename}
                    </a>
                    <button
                      type="button"
                      onClick={() => handleTicketDelete(url)}
                      disabled={readOnly}
                      className="shrink-0 p-1 text-gray-400 hover:text-red-500 dark:hover:text-red-400 transition-colors disabled:cursor-not-allowed disabled:hover:text-gray-400"
                      title="Remove ticket"
                    >
                      <X size={14} />
                    </button>
                  </div>
                );
              })}

              {!readOnly && (
                <label className="flex items-center justify-center gap-1.5 px-3 py-2 border border-dashed border-gray-300 dark:border-gray-600 rounded-xl text-xs font-medium text-gray-500 dark:text-gray-400 cursor-pointer hover:border-blue-400 dark:hover:border-blue-600 hover:text-blue-600 dark:hover:text-blue-400 transition-colors">
                  <Upload size={14} />
                  {uploadingTicket ? 'Uploading…' : 'Upload ticket'}
                  <input
                    type="file"
                    accept="image/*,application/pdf"
                    className="hidden"
                    disabled={uploadingTicket}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      if (isTicketFileTooLarge(file)) {
                        setTicketError(`"${file.name}" is over the ${MAX_TICKET_FILE_SIZE_LABEL} limit.`);
                        return;
                      }
                      handleTicketUpload(file);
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

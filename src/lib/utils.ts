import { Category, Hotel } from './types';

// Every date from start to end, inclusive — used to expand a hotel's
// check_in/check_out into individual calendar days (see getHotelDates
// below), and by the hotel form to auto-fill its day picker from those two
// fields until the user manually customizes it.
export function datesInRange(start: string, end: string): string[] {
  if (!start) return [];
  if (!end || end < start) return [start];
  const dates: string[] = [];
  const s = new Date(start + 'T12:00:00Z');
  const e = new Date(end + 'T12:00:00Z');
  for (let d = new Date(s); d <= e; d.setUTCDate(d.getUTCDate() + 1)) {
    dates.push(d.toISOString().split('T')[0]);
  }
  return dates;
}

// The trip days a hotel should show up on (day-header badge, distance-from-
// hotel on events). Prefers the explicit assigned_dates list — which can be
// any subset of days, not necessarily contiguous — and falls back to the
// inclusive check_in–check_out range for hotels saved before assigned_dates
// existed, so nothing already saved stops showing up.
export function getHotelDates(hotel: Hotel): string[] {
  if (hotel.assigned_dates.length > 0) return hotel.assigned_dates;
  return datesInRange(hotel.check_in ?? '', hotel.check_out ?? '');
}

// Where you sleep on a given day. Normally one lodging. On a changeover day
// (checking out of one place and into the next) there are two: the one you
// were already staying at is where the day starts, the one you check into is
// where it ends. Ordered by check-in, so the first is the start and the last
// is the end; with only one, it counts as both.
export type LodgingRole = 'start' | 'end' | 'stay';
export function lodgingsForDay(hotels: Hotel[], date: string): { hotel: Hotel; role: LodgingRole }[] {
  const today = hotels
    .filter((h) => getHotelDates(h).includes(date))
    .sort((a, b) => (a.check_in ?? '').localeCompare(b.check_in ?? '') || (a.check_out ?? '').localeCompare(b.check_out ?? '') || a.name.localeCompare(b.name));
  if (today.length <= 1) return today.map((hotel) => ({ hotel, role: 'stay' as const }));
  return today.map((hotel, i) => ({ hotel, role: i === 0 ? ('start' as const) : i === today.length - 1 ? ('end' as const) : ('stay' as const) }));
}

// The lodging shown at the very start and very end of a day's calendar. With
// one lodging, you wake up there unless it's check-in day and sleep there
// unless it's check-out day. On a changeover day the first lodging starts the
// day and the last one ends it.
export function dayLodgingEnds(hotels: Hotel[], date: string): { start: Hotel | null; end: Hotel | null } {
  const list = lodgingsForDay(hotels, date);
  if (list.length === 0) return { start: null, end: null };
  if (list.length === 1) {
    const h = list[0].hotel;
    return { start: h.check_in === date ? null : h, end: h.check_out === date ? null : h };
  }
  return { start: list[0].hotel, end: list[list.length - 1].hotel };
}

export const CATEGORY_COLORS: Record<Category, { bg: string; text: string; border: string; dot: string }> = {
  museum: {
    bg: 'bg-blue-50 dark:bg-blue-950',
    text: 'text-blue-700 dark:text-blue-300',
    border: 'border-blue-200 dark:border-blue-800',
    dot: 'bg-blue-400',
  },
  food: {
    bg: 'bg-rose-50 dark:bg-rose-950',
    text: 'text-rose-700 dark:text-rose-300',
    border: 'border-rose-200 dark:border-rose-800',
    dot: 'bg-rose-400',
  },
  landmark: {
    bg: 'bg-blue-50 dark:bg-blue-950',
    text: 'text-blue-700 dark:text-blue-300',
    border: 'border-blue-200 dark:border-blue-800',
    dot: 'bg-blue-400',
  },
  palace: {
    bg: 'bg-indigo-50 dark:bg-indigo-950',
    text: 'text-indigo-700 dark:text-indigo-300',
    border: 'border-indigo-200 dark:border-indigo-800',
    dot: 'bg-indigo-400',
  },
  cathedral: {
    bg: 'bg-slate-50 dark:bg-slate-950',
    text: 'text-slate-700 dark:text-slate-300',
    border: 'border-slate-200 dark:border-slate-800',
    dot: 'bg-slate-400',
  },
  tour: {
    bg: 'bg-rose-50 dark:bg-rose-950',
    text: 'text-rose-700 dark:text-rose-300',
    border: 'border-rose-200 dark:border-rose-800',
    dot: 'bg-rose-400',
  },
  entertainment: {
    bg: 'bg-red-50 dark:bg-red-950',
    text: 'text-red-700 dark:text-red-300',
    border: 'border-red-200 dark:border-red-800',
    dot: 'bg-red-400',
  },
  flights: {
    bg: 'bg-sky-50 dark:bg-sky-950',
    text: 'text-sky-700 dark:text-sky-300',
    border: 'border-sky-200 dark:border-sky-800',
    dot: 'bg-sky-400',
  },
  travel: {
    bg: 'bg-cyan-50 dark:bg-cyan-950',
    text: 'text-cyan-700 dark:text-cyan-300',
    border: 'border-cyan-200 dark:border-cyan-800',
    dot: 'bg-cyan-400',
  },
  slopes: { bg: 'bg-sky-50 dark:bg-sky-950', text: 'text-sky-700 dark:text-sky-300', border: 'border-sky-200 dark:border-sky-800', dot: 'bg-sky-400' },
  lesson: { bg: 'bg-indigo-50 dark:bg-indigo-950', text: 'text-indigo-700 dark:text-indigo-300', border: 'border-indigo-200 dark:border-indigo-800', dot: 'bg-indigo-400' },
  rental: { bg: 'bg-slate-50 dark:bg-slate-950', text: 'text-slate-700 dark:text-slate-300', border: 'border-slate-200 dark:border-slate-800', dot: 'bg-slate-400' },
  apres: { bg: 'bg-rose-50 dark:bg-rose-950', text: 'text-rose-700 dark:text-rose-300', border: 'border-rose-200 dark:border-rose-800', dot: 'bg-rose-400' },
  beach: { bg: 'bg-amber-50 dark:bg-amber-950', text: 'text-amber-700 dark:text-amber-300', border: 'border-amber-200 dark:border-amber-800', dot: 'bg-amber-400' },
  water: { bg: 'bg-cyan-50 dark:bg-cyan-950', text: 'text-cyan-700 dark:text-cyan-300', border: 'border-cyan-200 dark:border-cyan-800', dot: 'bg-cyan-400' },
  boat: { bg: 'bg-blue-50 dark:bg-blue-950', text: 'text-blue-700 dark:text-blue-300', border: 'border-blue-200 dark:border-blue-800', dot: 'bg-blue-400' },
  campsite: { bg: 'bg-emerald-50 dark:bg-emerald-950', text: 'text-emerald-700 dark:text-emerald-300', border: 'border-emerald-200 dark:border-emerald-800', dot: 'bg-emerald-400' },
  hike: { bg: 'bg-lime-50 dark:bg-lime-950', text: 'text-lime-700 dark:text-lime-300', border: 'border-lime-200 dark:border-lime-800', dot: 'bg-lime-500' },
  fishing: { bg: 'bg-sky-50 dark:bg-sky-950', text: 'text-sky-700 dark:text-sky-300', border: 'border-sky-200 dark:border-sky-800', dot: 'bg-sky-400' },
  campfire: { bg: 'bg-orange-50 dark:bg-orange-950', text: 'text-orange-700 dark:text-orange-300', border: 'border-orange-200 dark:border-orange-800', dot: 'bg-orange-400' },
  stargaze: { bg: 'bg-violet-50 dark:bg-violet-950', text: 'text-violet-700 dark:text-violet-300', border: 'border-violet-200 dark:border-violet-800', dot: 'bg-violet-400' },
  spa: { bg: 'bg-teal-50 dark:bg-teal-950', text: 'text-teal-700 dark:text-teal-300', border: 'border-teal-200 dark:border-teal-800', dot: 'bg-teal-400' },
  other: {
    bg: 'bg-gray-50 dark:bg-gray-800',
    text: 'text-gray-600 dark:text-gray-300',
    border: 'border-gray-200 dark:border-gray-700',
    dot: 'bg-gray-400',
  },
};

export const CATEGORY_LABELS: Record<Category, string> = {
  museum: 'Museum',
  food: 'Food & Dining',
  landmark: 'Landmark',
  palace: 'Palace',
  cathedral: 'Cathedral',
  tour: 'Tour',
  entertainment: 'Entertainment',
  flights: 'Flight',
  travel: 'Travel',
  other: 'Other',
  slopes: 'Skiing & snowboarding',
  lesson: 'Lesson',
  rental: 'Gear rental',
  apres: 'Après-ski',
  beach: 'Beach',
  water: 'Water sports',
  boat: 'Boat trip',
  spa: 'Spa & wellness',
  campsite: 'Campsite',
  hike: 'Hiking',
  fishing: 'Fishing',
  campfire: 'Campfire',
  stargaze: 'Stargazing',
};

export const CATEGORY_ICONS: Record<Category, string> = {
  museum: '🏛️',
  food: '🍽️',
  landmark: '🏰',
  palace: '🏛️',
  cathedral: '⛪',
  tour: '🧭',
  entertainment: '🎭',
  flights: '✈️',
  travel: '🚆',
  other: '📍',
  slopes: '⛷️',
  lesson: '🎿',
  rental: '🎿',
  apres: '🍻',
  beach: '🏖️',
  water: '🏄',
  boat: '⛵',
  spa: '💆',
  campsite: '⛺',
  hike: '🥾',
  fishing: '🎣',
  campfire: '🔥',
  stargaze: '🌌',
};

// Categories actually offered in the category picker (create/edit modals)
// and the filter menu. "museum" and "food" were removed from this list per
// request — they're kept in the maps above only so any pre-existing event
// still tagged with one of them keeps rendering correctly instead of
// breaking; nobody can pick either of them for new/edited events anymore.
export const SELECTABLE_CATEGORIES: Category[] = [
  'landmark',
  'palace',
  'cathedral',
  'tour',
  'entertainment',
  'flights',
  'travel',
  'other',
];

export type TripType = 'sightseeing' | 'ski' | 'beach' | 'camping';
export const TRIP_TYPES: TripType[] = ['sightseeing', 'ski', 'beach', 'camping'];
export const TRIP_TYPE_LABELS: Record<TripType, string> = { sightseeing: 'Sightseeing', ski: 'Ski', beach: 'Beach', camping: 'Camping' };
export function normalizeTripType(v: unknown): TripType {
  return TRIP_TYPES.includes(v as TripType) ? (v as TripType) : 'sightseeing';
}

// What the category picker offers for each kind of trip. Flights, travel and
// other are always available.
const CATEGORIES_BY_TRIP_TYPE: Record<TripType, Category[]> = {
  sightseeing: SELECTABLE_CATEGORIES,
  ski: ['slopes', 'lesson', 'rental', 'apres', 'food', 'spa', 'entertainment', 'flights', 'travel', 'other'],
  beach: ['beach', 'water', 'boat', 'spa', 'food', 'landmark', 'entertainment', 'flights', 'travel', 'other'],
  camping: ['campsite', 'hike', 'fishing', 'campfire', 'stargaze', 'water', 'food', 'landmark', 'flights', 'travel', 'other'],
};
export function categoriesForTripType(type: TripType, current?: Category): Category[] {
  const list = CATEGORIES_BY_TRIP_TYPE[type] ?? SELECTABLE_CATEGORIES;
  // An existing event keeps its category even if this trip type doesn't offer it.
  return current && !list.includes(current) ? [current, ...list] : list;
}

export function formatDate(dateStr: string): { weekday: string; monthDay: string } {
  const date = new Date(dateStr + 'T12:00:00Z');
  return {
    weekday: date.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }),
    monthDay: date.toLocaleDateString('en-US', { day: 'numeric', timeZone: 'UTC' }),
  };
}

export function formatDateFull(dateStr: string): string {
  const date = new Date(dateStr + 'T12:00:00Z');
  return date.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

// Compact "Aug 6" form — used where formatDateFull's "Wednesday, August 6"
// would be too long (e.g. a hotel's check-in/check-out range on a card).
export function formatDateShort(dateStr: string): string {
  const date = new Date(dateStr + 'T12:00:00Z');
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

// "Aug 6 – 16, 2026" / "Dec 28, 2026 – Jan 4, 2027" — for trip cards/headers.
export function formatDateRange(start: string, end: string): string {
  const s = new Date(start + 'T12:00:00Z');
  const e = new Date(end + 'T12:00:00Z');
  const opts = { timeZone: 'UTC' } as const;
  const month = (d: Date) => d.toLocaleDateString('en-US', { ...opts, month: 'short' });
  const day = (d: Date) => d.toLocaleDateString('en-US', { ...opts, day: 'numeric' });
  const year = (d: Date) => d.toLocaleDateString('en-US', { ...opts, year: 'numeric' });
  if (start === end) return `${month(s)} ${day(s)}, ${year(s)}`;
  if (year(s) !== year(e)) return `${month(s)} ${day(s)}, ${year(s)} – ${month(e)} ${day(e)}, ${year(e)}`;
  if (month(s) !== month(e)) return `${month(s)} ${day(s)} – ${month(e)} ${day(e)}, ${year(e)}`;
  return `${month(s)} ${day(s)} – ${day(e)}, ${year(e)}`;
}

// Rough "how long ago" phrasing — used for the offline banner's "last
// synced" note and for "last edited by ___" attribution. Doesn't need to be
// precise to the second, just give a sense of scale.
export function timeAgo(ms: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} min ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} hr ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay} day${diffDay === 1 ? '' : 's'} ago`;
}

export function formatTime(timeStr: string): string {
  const [hours, minutes] = timeStr.split(':').map(Number);
  const ampm = hours >= 12 ? 'PM' : 'AM';
  const h12 = hours % 12 || 12;
  return `${h12}:${String(minutes).padStart(2, '0')} ${ampm}`;
}

// 'local' = the trip destination's wall-clock time (what every event is
// stored and edited in); 'home' = the trip's home timezone, which a flight's
// departure/arrival can be shown in instead (see homeShiftMinutes in
// tripTime.ts for how far apart the two are).
export type CalendarTimezone = 'local' | 'home';

// Shifts a stored "HH:MM" (always destination-local time) into the given
// display timezone, for showing events on the calendar — never for
// editing/saving. `homeShiftMinutes` is how far home time is from local time.
export function shiftTime(timeStr: string, timezone: CalendarTimezone, homeShiftMinutes = 0): string {
  if (timezone !== 'home') return timeStr;
  const [hours, minutes] = timeStr.split(':').map(Number);
  const total = (((hours * 60 + minutes + homeShiftMinutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export function formatTimeInZone(timeStr: string, timezone: CalendarTimezone, homeShiftMinutes = 0): string {
  return formatTime(shiftTime(timeStr, timezone, homeShiftMinutes));
}

// Google's "universal" maps link — works cross-platform (opens the native
// Maps app on iOS/Android when installed, falls back to Google Maps on the
// web otherwise). Uses the directions action with no origin specified, which
// makes Google Maps default the starting point to the user's current
// location (prompting for location access/a starting point if it isn't
// available) rather than just centering on the destination. Prefers the
// geocoded coordinates; falls back to the raw address text if geocoding
// hasn't produced lat/lng for some reason.
export function getMapsUrl(a: { lat: number | null; lng: number | null; location: string | null }): string | null {
  if (a.lat != null && a.lng != null) {
    return `https://www.google.com/maps/dir/?api=1&destination=${a.lat},${a.lng}`;
  }
  if (a.location) {
    return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(a.location)}`;
  }
  return null;
}

type MapPoint = { lat: number | null; lng: number | null; location: string | null };

function mapsParam(p: MapPoint): string | null {
  if (p.lat != null && p.lng != null) return `${p.lat},${p.lng}`;
  if (p.location) return encodeURIComponent(p.location);
  return null;
}

// Same Google Maps directions link as getMapsUrl, but with both ends pinned
// explicitly — used to put the hotel at one end (origin or destination)
// instead of leaving it to default to wherever the user currently is. Works
// from geocoded lat/lng when available, or falls back to the raw address
// text for either end, so it's usable even for a not-yet-saved event that
// hasn't been geocoded yet.
export function getDirectionsUrl(origin: MapPoint, destination: MapPoint): string | null {
  const originParam = mapsParam(origin);
  const destParam = mapsParam(destination);
  if (!originParam || !destParam) return null;
  return `https://www.google.com/maps/dir/?api=1&origin=${originParam}&destination=${destParam}`;
}

const EARTH_RADIUS_KM = 6371;

// Straight-line ("as the crow flies") distance in km, not a driving/walking
// route — computing an actual route distance would mean calling a routing
// API (a new external dependency, plus usage limits/cost), whereas this
// only needs the lat/lng both sides already have from geocoding. Labeled as
// approximate everywhere it's shown so it isn't mistaken for a real route.
export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

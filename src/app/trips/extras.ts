'use server';

import { getAttractions, getHotels } from '@/app/actions';
import { getTrip } from '@/app/trips/actions';
import { getTravelSegments, TravelSegment } from '@/lib/travel';
import { getCitiesForDate, type TripCity, type TripPlace } from '@/lib/trip';
import { DayWeather, HourlyWeather, getHourlyWeather, getWeatherForDates } from '@/lib/weather';

// Weather for your own start city on the first day and your end city on the last.
export interface HomeWeather {
  start: DayWeather | null;
  end: DayWeather | null;
}

export interface TripExtras {
  weather: Record<string, DayWeather[]>;
  homeWeather: HomeWeather;
  travelSegments: Record<string, TravelSegment>;
}

// Weather and travel times come from outside services (forecast / history
// APIs and a routing server), which can be slow. They're loaded here, after
// the calendar is already on screen, instead of holding up the page itself.
export async function getTripExtras(tripId: string): Promise<TripExtras> {
  const trip = await getTrip(tripId); // null if it isn't yours — RLS
  if (!trip) return { weather: {}, homeWeather: { start: null, end: null }, travelSegments: {} };
  const [weather, homeWeather, travelSegments] = await Promise.all([
    getWeatherForDates(trip).catch(() => ({})),
    getHomeWeather(trip),
    Promise.all([getAttractions(tripId), getHotels(tripId)])
      .then(([attractions, hotels]) => getTravelSegments(attractions, hotels))
      .catch(() => ({})),
  ]);
  return { weather, homeWeather, travelSegments };
}

// Just the travel times between back-to-back events, re-read from the saved
// events. The calendar calls this again after events are added, moved or
// re-located, so new pairs get their times without reloading the page.
export async function getTripTravelSegments(tripId: string): Promise<Record<string, TravelSegment>> {
  const trip = await getTrip(tripId); // null if it isn't yours — RLS
  if (!trip) return {};
  return Promise.all([getAttractions(tripId), getHotels(tripId)])
    .then(([attractions, hotels]) => getTravelSegments(attractions, hotels))
    .catch(() => ({}));
}

// One day's weather for one place, reusing the trip weather lookup with a
// one-day, one-city "trip". Days too far out for a forecast give nothing.
async function weatherAt(place: TripPlace, date: string): Promise<DayWeather | null> {
  const city: TripCity = { id: 'home', name: place.name, country: place.country, country_code: place.country_code, lat: place.lat, lng: place.lng, timezone: place.timezone, start_date: date, end_date: date, position: 0 };
  const result = await getWeatherForDates({ start_date: date, end_date: date, cities: [city] }).catch(() => ({}) as Record<string, DayWeather[]>);
  const w = result[date]?.[0] ?? null;
  return w && w.kind !== 'typical' ? w : null;
}

async function getHomeWeather(trip: NonNullable<Awaited<ReturnType<typeof getTrip>>>): Promise<HomeWeather> {
  const o = trip.my_origin;
  if (!o) return { start: null, end: null };
  const [start, end] = await Promise.all([weatherAt(o, trip.start_date), weatherAt(o.end ?? o, trip.end_date)]);
  return { start, end };
}

// Hour-by-hour weather for one day, for each city the trip is in that day.
// Fetched only when someone opens it, so it costs nothing until used.
export async function getDayHourly(tripId: string, date: string): Promise<HourlyWeather[]> {
  const trip = await getTrip(tripId); // null if it isn't yours — RLS
  if (!trip || date < trip.start_date || date > trip.end_date) return [];
  const results = await Promise.all(getCitiesForDate(trip.cities, date).map((c) => getHourlyWeather(c, date).catch(() => null)));
  const out = results.filter((r): r is HourlyWeather => r !== null);

  // Your own start city on the first day and end city on the last, when there
  // is a real forecast or recording for it.
  const o = trip.my_origin;
  if (o) {
    const asCity = (p: TripPlace): TripCity => ({ id: 'home', name: p.name, country: p.country, country_code: p.country_code, lat: p.lat, lng: p.lng, timezone: p.timezone, start_date: date, end_date: date, position: 0 });
    const home: { key: string; place: TripPlace; label: string }[] = [];
    if (date === trip.start_date) home.push({ key: 'home:start', place: o, label: 'start' });
    if (date === trip.end_date) home.push({ key: 'home:end', place: o.end ?? o, label: 'end' });
    const extra = await Promise.all(
      home.map(async (h) => {
        const r = await getHourlyWeather(asCity(h.place), date).catch(() => null);
        return r && r.kind !== 'typical' ? { ...r, city: h.key, cityName: `${h.place.name} (${h.label})` } : null;
      })
    );
    const [start, end] = [extra.find((e) => e?.city === 'home:start'), extra.find((e) => e?.city === 'home:end')];
    return [...(start ? [start] : []), ...out, ...(end ? [end] : [])];
  }
  return out;
}

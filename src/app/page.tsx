import OfflinePrefetch from '@/components/OfflinePrefetch';
import Link from 'next/link';
import { Plus, AlertTriangle, Plane } from 'lucide-react';
import BrandMark from '@/components/BrandMark';
import { getTrips } from '@/app/trips/actions';
import { getCurrentUser, isSupabaseConfigured } from '@/lib/supabase/server';
import { generateTripDates, getCityOrder } from '@/lib/trip';
import TripForm from '@/components/TripForm';
import { homeCityFromTimezone } from '@/lib/ticket';
import NameGreeting from '@/components/NameGreeting';
import TripCard from '@/components/TripCard';
import UserMenu from '@/components/UserMenu';
import TripGlobe, { type GlobeTrip } from '@/components/TripGlobe';
import { formatDateRange } from '@/lib/utils';

export const metadata = { title: 'My trips · Trip Planner' };

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ edit?: string; new?: string }> }) {
  const { edit, new: isNew } = await searchParams;
  const creating = isNew === '1';
  const configured = isSupabaseConfigured();
  const user = await getCurrentUser();
  const trips = configured && user ? await getTrips() : [];
  const today = new Date().toISOString().slice(0, 10);

  // Current and upcoming first (soonest first), then past trips (most recent first).
  const current = trips.filter((t) => t.end_date >= today).sort((a, b) => a.start_date.localeCompare(b.start_date));
  const past = trips.filter((t) => t.end_date < today).sort((a, b) => b.start_date.localeCompare(a.start_date));

  const displayName = (user?.user_metadata?.full_name as string | undefined) ?? '';

  // Each trip's route for the globe: your start city, every stop in order, your end city.
  const ACCENT: Record<string, string> = { ski: '#5fcfea', sightseeing: '#2557d6', beach: '#0284c7', camping: '#14286b' };
  const globeTrips: GlobeTrip[] = [...current, ...past]
    .map((t) => {
      const stops = getCityOrder(t.cities).map((c) => ({ lat: c.lat, lng: c.lng, name: c.name }));
      const start = t.my_origin ? [{ lat: t.my_origin.lat, lng: t.my_origin.lng, name: t.my_origin.name }] : [];
      const endCity = t.my_origin?.end ?? t.my_origin;
      const end = endCity ? [{ lat: endCity.lat, lng: endCity.lng, name: endCity.name }] : [];
      return {
        id: t.id,
        name: t.name,
        color: ACCENT[t.trip_type] ?? '#2557d6',
        past: t.end_date < today,
        dates: formatDateRange(t.start_date, t.end_date),
        points: [...start, ...stops, ...end].filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng)),
      };
    })
    .filter((t) => t.points.length > 0);

  const renderCard = (t: (typeof trips)[number]) => (
    <TripCard
      key={t.id}
      id={t.id}
      name={t.name}
      stops={getCityOrder(t.cities).map((c) => ({ name: c.name, country: c.country }))}
      start={t.start_date}
      end={t.end_date}
      days={generateTripDates(t).length}
      isOwner={t.is_owner}
      passengers={t.people.map((p) => p.display_name)}
      number={t.ticket_no}
      tripType={t.trip_type}
      home={t.my_origin?.name ?? homeCityFromTimezone(t.home_timezone)}
      homeEnd={t.my_origin?.end?.name ?? t.my_origin?.name ?? homeCityFromTimezone(t.home_timezone)}
      myStart={t.my_origin ? { name: t.my_origin.name, country: t.my_origin.country, country_code: t.my_origin.country_code, lat: t.my_origin.lat, lng: t.my_origin.lng, timezone: t.my_origin.timezone } : null}
      myEnd={t.my_origin?.end ?? null}
      startEditing={t.is_owner && edit === t.id}
      initial={{
        name: t.name,
        start_date: t.start_date,
        end_date: t.end_date,
        home_timezone: t.home_timezone,
        trip_type: t.trip_type,
        cities: t.cities.map((c) => ({
          name: c.name,
          country: c.country,
          country_code: c.country_code,
          lat: c.lat,
          lng: c.lng,
          timezone: c.timezone,
          start_date: c.start_date,
          end_date: c.end_date,
        })),
      }}
    />
  );

  return (
    <main className="flex min-h-dvh flex-col bg-gray-50 dark:bg-gray-950">
      <OfflinePrefetch tripIds={current.map((t) => t.id)} />
      <header className="h-14 bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-800 flex items-center justify-between px-4 sm:px-6 shadow-sm">
        <div className="flex items-center gap-2">
          <BrandMark />
          <span className="font-semibold tracking-tight text-gray-900 dark:text-gray-100">Trip Planner</span>
        </div>
        <div className="flex items-center gap-2">
          {user && <UserMenu displayName={displayName} email={user.email ?? ''} />}
        </div>
      </header>

      <div className="mx-auto w-full max-w-3xl flex-1 px-4 sm:px-6 py-8">
        {!configured && (
          <div className="mb-6 flex items-center gap-2 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl px-4 py-2.5 text-amber-800 dark:text-amber-300 text-xs">
            <AlertTriangle size={14} className="shrink-0" />
            <span>
              Supabase is not configured. Copy <code className="font-mono bg-amber-100 dark:bg-amber-900/60 px-1 rounded">.env.local.example</code> to{' '}
              <code className="font-mono bg-amber-100 dark:bg-amber-900/60 px-1 rounded">.env.local</code> and add your project credentials.
            </span>
          </div>
        )}

        <div className="flex items-end justify-between gap-3 mb-6">
          <div>
            {displayName ? (
              <NameGreeting name={displayName.split(' ')[0]} />
            ) : (
              <h1 className="text-2xl font-semibold tracking-tight text-gray-900 dark:text-gray-100">My trips</h1>
            )}
            <p className="text-sm text-gray-500 dark:text-gray-400 mt-0.5">
              {trips.length === 0 ? 'Where to next?' : 'Pick up where you left off, or start a new adventure.'}
            </p>
          </div>
          {!creating && (
            <Link
              href="/?new=1"
              scroll={false}
              className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold transition-colors"
            >
              <Plus size={15} />
              New trip
            </Link>
          )}
        </div>

        {/* The globe stays at the top, even while the new-trip form is open. */}
        {globeTrips.length > 0 && (
          <div className="mb-8">
            <TripGlobe trips={globeTrips} />
          </div>
        )}

        {creating && (
          <div className="ticket ticket-editing ticket-sightseeing mb-8">
            <div className="ticket-paper ticket-paper-editing px-5 py-5 sm:px-6">
              <div className="mb-4 font-mono text-[11px] tracking-[0.08em] text-[var(--accent)]">NEW TRIP</div>
              <TripForm mode="create" />
            </div>
          </div>
        )}

        {trips.length === 0 && creating ? null : trips.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 px-6 py-14 text-center">
            <span className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400">
              <Plane size={22} />
            </span>
            <p className="font-semibold text-gray-900 dark:text-gray-100">No trips yet</p>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              Choose where you’re going and your dates — we’ll set up a day-by-day planner.
            </p>
            <Link
              href="/?new=1"
              className="mt-5 inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold transition-colors"
            >
              <Plus size={15} />
              Plan your first trip
            </Link>
          </div>
        ) : (
          <div className="space-y-8">
            {current.length > 0 && (
              <section>
                <h2 className="mb-3 flex items-center gap-2 font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-blue-600 dark:text-blue-400">
                  <span className="h-1.5 w-1.5 rounded-full bg-red-600 dark:bg-red-500" />
                  Upcoming
                </h2>
                <div className="grid gap-6">{current.map(renderCard)}</div>
              </section>
            )}
            {past.length > 0 && (
              <section>
                <h2 className="mb-3 font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-gray-400 dark:text-gray-500">Past trips</h2>
                <div className="grid gap-6">{past.map(renderCard)}</div>
              </section>
            )}
          </div>
        )}
      </div>
      <footer className="border-t border-gray-200 dark:border-gray-800 py-4 text-center text-xs text-gray-400 dark:text-gray-500">
        <Link href="/privacy" className="hover:underline">Privacy Policy</Link>
      </footer>
    </main>
  );
}

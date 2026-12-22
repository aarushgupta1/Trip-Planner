import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import webpush from 'web-push';
import { getNowInZone } from '@/lib/tripTime';
import { timeToMinutes } from '@/lib/timeUtils';
import { formatTime } from '@/lib/utils';

// Not a page — always run this fresh, never statically cached.
export const dynamic = 'force-dynamic';

// Everyone is reminded 30 minutes before an event; it isn't configurable.
const LEAD_MINUTES = 30;

// This runs from a cron job with nobody signed in, so it has to use the
// service-role key (server-only, bypasses Row Level Security) to see every
// user's upcoming events. It then only ever notifies the devices belonging
// to the user who owns each event's trip.
function getSupabase() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

function ymd(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function isAuthorized(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false; // Refuse to run wide open if it's never been configured.

  const authHeader = request.headers.get('authorization');
  if (authHeader === `Bearer ${secret}`) return true;

  const querySecret = request.nextUrl.searchParams.get('secret');
  return querySecret === secret;
}

interface AttractionRow {
  id: string;
  name: string;
  location: string | null;
  scheduled_date: string;
  start_time: string;
  trip_id: string;
  visible_to: string[] | null;
  trips: { owner_id: string | null; timezone: string } | { owner_id: string | null; timezone: string }[] | null;
}

interface SubscriptionRow {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

// Triggered on a schedule (see vercel.json or supabase/reminders_cron.sql —
// Vercel's Hobby plan only allows daily cron, which isn't frequent enough
// here, so Supabase's pg_cron is the more reliable option for most people).
// Finds every scheduled attraction starting in the next 30 minutes (in its
// own trip's local time) that hasn't already had a reminder sent, and pushes
// a notification to the devices of everyone on that trip (owner and invited
// members).
function ownerOf(a: AttractionRow): string {
  const trip = Array.isArray(a.trips) ? a.trips[0] : a.trips;
  return trip?.owner_id ?? '';
}

// Minutes from now (in the trip's own time) until the event starts. Works across
// midnight, so a 12:10 AM event is still reminded at 11:40 PM the evening before.
function minutesUntilStart(a: AttractionRow, timezone: string): number {
  const now = getNowInZone(timezone);
  const days = Math.round((Date.parse(a.scheduled_date + 'T00:00:00Z') - Date.parse(now.date + 'T00:00:00Z')) / 86_400_000);
  return days * 1440 + timeToMinutes(a.start_time) - now.minutes;
}

async function handleReminders(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return NextResponse.json({ error: 'Missing SUPABASE_SERVICE_ROLE_KEY' }, { status: 500 });
  }

  if (!process.env.VAPID_PRIVATE_KEY || !process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY) {
    return NextResponse.json({ error: 'Push not configured (missing VAPID keys)' }, { status: 500 });
  }

  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT || 'mailto:example@example.com',
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY
  );

  const supabase = getSupabase();

  // Trips can be in any time zone, so "today" differs per trip. Fetch a
  // window of calendar dates wide enough to cover every zone, then check
  // each event against its own trip's clock below.
  const nowUtc = new Date();
  const candidateDates = [ymd(new Date(nowUtc.getTime() - 86_400_000)), ymd(nowUtc), ymd(new Date(nowUtc.getTime() + 86_400_000))];

  const { data: attractions, error: attractionsError } = await supabase
    .from('attractions')
    .select('id, name, location, scheduled_date, start_time, trip_id, visible_to, trips!inner(owner_id, timezone)')
    .in('scheduled_date', candidateDates)
    .not('start_time', 'is', null);

  if (attractionsError) {
    return NextResponse.json({ error: attractionsError.message }, { status: 500 });
  }

  const upcoming = ((attractions ?? []) as unknown as AttractionRow[]).filter((a) => {
    const trip = Array.isArray(a.trips) ? a.trips[0] : a.trips;
    if (!trip || !trip.owner_id) return false; // unclaimed trips have nobody to notify
    return minutesUntilStart(a, trip.timezone) <= LEAD_MINUTES && minutesUntilStart(a, trip.timezone) >= 0;
  });

  if (upcoming.length === 0) {
    return NextResponse.json({ checked: 0, reminded: 0, pushesSent: 0 });
  }

  // Already reminded: either before reminders became per-person (everyone on
  // the event was notified together) or individually since.
  const ids = upcoming.map((a) => a.id);
  const [{ data: sentAll }, { data: sentUser }] = await Promise.all([
    supabase.from('event_reminders_sent').select('attraction_id').in('attraction_id', ids),
    supabase.from('event_reminders_user_sent').select('attraction_id, user_id').in('attraction_id', ids),
  ]);
  const sentToEveryone = new Set((sentAll ?? []).map((r) => r.attraction_id as string));
  const sentToUser = new Set((sentUser ?? []).map((r) => `${r.attraction_id}:${r.user_id}`));

  // Everyone on each trip: its owner plus any invited members.
  const tripIds = [...new Set(upcoming.map((a) => a.trip_id))];
  const { data: memberRows } = await supabase.from('trip_members').select('trip_id, user_id').in('trip_id', tripIds);
  const recipientsByTrip = new Map<string, Set<string>>();
  for (const a of upcoming) {
    const set = recipientsByTrip.get(a.trip_id) ?? new Set<string>();
    set.add(ownerOf(a));
    recipientsByTrip.set(a.trip_id, set);
  }
  for (const m of (memberRows ?? []) as { trip_id: string; user_id: string }[]) {
    recipientsByTrip.get(m.trip_id)?.add(m.user_id);
  }
  const allRecipients = new Set<string>();
  recipientsByTrip.forEach((set) => set.forEach((id) => allRecipients.add(id)));

  const { data: subscriptions, error: subsError } = await supabase
    .from('push_subscriptions')
    .select('id, user_id, endpoint, p256dh, auth')
    .in('user_id', [...allRecipients]);
  if (subsError) {
    return NextResponse.json({ error: subsError.message }, { status: 500 });
  }

  const subs = (subscriptions ?? []) as SubscriptionRow[];
  const invalidSubscriptionIds = new Set<string>();
  let pushesSent = 0;
  let reminded = 0;

  for (const attraction of upcoming) {
    if (sentToEveryone.has(attraction.id)) continue;
    // People on the trip who haven't been told yet.
    const due = [...(recipientsByTrip.get(attraction.trip_id) ?? [])].filter((userId) => {
      if (attraction.visible_to && !attraction.visible_to.includes(userId)) return false;
      return !sentToUser.has(`${attraction.id}:${userId}`);
    });
    if (due.length === 0) continue;

    const title = `Starting soon: ${attraction.name}`;
    const body = attraction.location
      ? `Starts at ${formatTime(attraction.start_time)} — ${attraction.location}`
      : `Starts at ${formatTime(attraction.start_time)}`;
    const payload = JSON.stringify({ title, body, tag: `event-${attraction.id}`, url: `/trips/${attraction.trip_id}` });
    const dueSet = new Set(due);

    await Promise.all(
      subs.filter((sub) => dueSet.has(sub.user_id)).map(async (sub) => {
        try {
          await webpush.sendNotification(
            { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
            payload
          );
          pushesSent++;
        } catch (err) {
          const statusCode = (err as { statusCode?: number }).statusCode;
          if (statusCode === 404 || statusCode === 410) {
            // Subscription is gone (browser data cleared, uninstalled, etc.) — prune it.
            invalidSubscriptionIds.add(sub.id);
          }
        }
      })
    );

    // Marked as handled regardless of individual push failures above — we
    // don't want to keep retrying every cron tick until the start time passes.
    await supabase.from('event_reminders_user_sent').insert(due.map((userId) => ({ attraction_id: attraction.id, user_id: userId })));
    reminded++;
  }

  if (invalidSubscriptionIds.size > 0) {
    await supabase.from('push_subscriptions').delete().in('id', [...invalidSubscriptionIds]);
  }

  return NextResponse.json({
    checked: upcoming.length,
    reminded,
    pushesSent,
    subscriptionsPruned: invalidSubscriptionIds.size,
  });
}

export async function GET(request: NextRequest) {
  return handleReminders(request);
}

export async function POST(request: NextRequest) {
  return handleReminders(request);
}

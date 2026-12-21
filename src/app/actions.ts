'use server';

import { revalidatePath } from 'next/cache';
import { Attraction, Category, DayNote, Hotel, Currency } from '@/lib/types';
import { CalendarTimezone } from '@/lib/utils';
import { geocodeAddress, searchLocations as searchLocationsGeo, GeocodeSuggestion } from '@/lib/geocode';
import { createSupabaseServer, isSupabaseConfigured } from '@/lib/supabase/server';
import { normalizeVisibility } from '@/lib/visibility';

// Every query below runs as the signed-in user (cookie session), so Row
// Level Security — not just the explicit trip_id filters — keeps each
// person's trips separate.
const getSupabase = createSupabaseServer;

async function getTripCountryCodes(tripId: string): Promise<string[]> {
  const { data } = await (await getSupabase()).from('trip_cities').select('country_code').eq('trip_id', tripId);
  return [...new Set((data ?? []).map((r) => String(r.country_code).toLowerCase()).filter(Boolean))];
}

// Everyone on a trip, as ids (for checking a chosen audience is real people).
async function tripPeopleIds(tripId: string): Promise<string[]> {
  const { data } = await (await getSupabase()).rpc('get_trip_people', { p_trip: tripId });
  return (Array.isArray(data) ? (data as { user_id: string }[]) : []).map((p) => p.user_id);
}

export async function getAttractions(tripId: string): Promise<Attraction[]> {
  if (!isSupabaseConfigured()) return [];

  const { data, error } = await (await getSupabase())
    .from('attractions')
    .select('*')
    .eq('trip_id', tripId)
    .order('start_time', { ascending: true, nullsFirst: false });

  if (error) throw new Error(error.message);
  return (data ?? []) as Attraction[];
}

export async function createAttractionObject(
  data: {
    id?: string; // chosen on the device so a change made offline can be replayed safely
    trip_id: string;
    name: string;
    description: string | null;
    category: Category;
    scheduled_date: string | null;
    start_time: string | null;
    end_time: string | null;
    notes: string | null;
    location: string | null;
    opening_hours?: string | null;
    open_days?: string | null;
    departure_timezone?: CalendarTimezone;
    arrival_timezone?: CalendarTimezone;
    visible_to?: string[] | null; // null/omitted = everyone on the trip
  },
  editedBy?: string | null
): Promise<Attraction> {
  const supabase = await getSupabase();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error('You need to sign in again.');
  const visibleTo = data.visible_to ? normalizeVisibility(data.visible_to, auth.user.id, await tripPeopleIds(data.trip_id)) : null;
  const geo = data.location ? await geocodeAddress(data.location, await getTripCountryCodes(data.trip_id)) : null;

  const { data: row, error } = await (await getSupabase())
    .from('attractions')
    .insert({
      ...data,
      visible_to: visibleTo,
      created_by: auth.user.id,
      lat: geo?.lat ?? null,
      lng: geo?.lng ?? null,
      edited_by: editedBy ?? null,
      updated_at: new Date().toISOString(),
    })
    .select()
    .single();
  if (error) throw new Error(error.message);
  revalidatePath('/');
  return row as Attraction;
}

export async function scheduleAttraction(id: string, scheduledDate: string | null): Promise<void> {
  const supabase = await getSupabase();
  const { error } = await supabase
    .from('attractions')
    .update({ scheduled_date: scheduledDate })
    .eq('id', id);

  if (error) throw new Error(error.message);
  // The day changed — clear any pending "reminder already sent" record so a
  // rescheduled event gets a fresh 30-minutes-prior notification for its new
  // slot instead of silently staying marked as already reminded.
  await supabase.from('event_reminders_sent').delete().eq('attraction_id', id);
  await supabase.from('event_reminders_user_sent').delete().eq('attraction_id', id);
  revalidatePath('/');
}

export async function updateAttraction(
  id: string,
  data: Partial<Pick<Attraction, 'name' | 'description' | 'category' | 'scheduled_date' | 'start_time' | 'end_time' | 'notes' | 'location' | 'opening_hours' | 'open_days' | 'departure_timezone' | 'arrival_timezone' | 'visible_to'>>,
  editedBy?: string | null
): Promise<void> {
  // Callers only pass `location` when it actually changed, so re-geocoding
  // here doesn't fire on every unrelated edit (e.g. just moving the time).
  const patch: Record<string, unknown> = { ...data, edited_by: editedBy ?? null, updated_at: new Date().toISOString() };
  const supabase = await getSupabase();
  // Only the person who added an event can change who sees it; for anyone
  // else the audience is left as it was.
  if ('visible_to' in patch) {
    const { data: auth } = await supabase.auth.getUser();
    const { data: row } = await supabase.from('attractions').select('trip_id, created_by').eq('id', id).single();
    if (!auth.user || !row || (row.created_by && row.created_by !== auth.user.id)) {
      delete patch.visible_to;
    } else {
      patch.visible_to = normalizeVisibility(patch.visible_to as string[] | null, auth.user.id, await tripPeopleIds(row.trip_id));
      if (!row.created_by) patch.created_by = auth.user.id;
    }
  }
  if ('location' in patch) {
    const location = (patch.location as string | null) || null;
    let geo = null;
    if (location) {
      const { data: owner } = await supabase.from('attractions').select('trip_id').eq('id', id).single();
      geo = await geocodeAddress(location, owner?.trip_id ? await getTripCountryCodes(owner.trip_id) : []);
    }
    patch.location = location;
    patch.lat = geo?.lat ?? null;
    patch.lng = geo?.lng ?? null;
  }


  // Some callers (e.g. the edit form) always resend scheduled_date/start_time
  // even when the user didn't touch them, so only clear the "already
  // reminded" record if the day or start time is genuinely changing —
  // otherwise every unrelated edit (description, notes, category…) would
  // reset it and risk a duplicate notification.
  if ('scheduled_date' in patch || 'start_time' in patch) {
    const { data: current } = await supabase
      .from('attractions')
      .select('scheduled_date, start_time')
      .eq('id', id)
      .single();
    const dateChanged = 'scheduled_date' in patch && patch.scheduled_date !== current?.scheduled_date;
    const timeChanged = 'start_time' in patch && patch.start_time !== current?.start_time;
    if (dateChanged || timeChanged) {
      await supabase.from('event_reminders_sent').delete().eq('attraction_id', id);
      await supabase.from('event_reminders_user_sent').delete().eq('attraction_id', id);
    }
  }

  const { error } = await supabase.from('attractions').update(patch).eq('id', id);
  if (error) throw new Error(error.message);
  revalidatePath('/');
}

export async function searchLocations(query: string, tripId: string): Promise<GeocodeSuggestion[]> {
  return searchLocationsGeo(query, await getTripCountryCodes(tripId));
}

// Returns the deleted row (rather than void) so callers can offer an "Undo"
// that re-inserts it — see restoreAttraction below.
export async function deleteAttraction(id: string): Promise<Attraction> {
  const { data, error } = await (await getSupabase()).from('attractions').delete().eq('id', id).select().single();
  if (error) throw new Error(error.message);
  revalidatePath('/');
  return data as Attraction;
}

// Used only by the "Undo" toast right after a delete — re-inserts the exact
// row (same id and all) so realtime INSERT handling on every device just
// picks it back up like any other new event, no special-casing needed.
export async function restoreAttraction(attraction: Attraction): Promise<Attraction> {
  const { data, error } = await (await getSupabase()).from('attractions').insert(attraction).select().single();
  if (error) throw new Error(error.message);
  revalidatePath('/');
  return data as Attraction;
}

export async function addTicketUrl(id: string, url: string): Promise<void> {
  const supabase = await getSupabase();
  const { data: row, error: fetchError } = await supabase
    .from('attractions')
    .select('ticket_urls')
    .eq('id', id)
    .single();
  if (fetchError) throw new Error(fetchError.message);

  const ticketUrls = [...((row?.ticket_urls as string[] | null) ?? []), url];
  const { error } = await supabase.from('attractions').update({ ticket_urls: ticketUrls }).eq('id', id);
  if (error) throw new Error(error.message);
  revalidatePath('/');
}

export async function removeTicketUrl(id: string, url: string): Promise<void> {
  const supabase = await getSupabase();
  const { data: row, error: fetchError } = await supabase
    .from('attractions')
    .select('ticket_urls')
    .eq('id', id)
    .single();
  if (fetchError) throw new Error(fetchError.message);

  const ticketUrls = ((row?.ticket_urls as string[] | null) ?? []).filter((u) => u !== url);
  const { error } = await supabase.from('attractions').update({ ticket_urls: ticketUrls }).eq('id', id);
  if (error) throw new Error(error.message);

  // Best-effort: also remove the underlying file from storage.
  const marker = '/storage/v1/object/public/tickets/';
  const idx = url.indexOf(marker);
  if (idx !== -1) {
    const path = url.slice(idx + marker.length);
    await supabase.storage.from('tickets').remove([path]);
  }

  revalidatePath('/');
}

// Tickets and documents kept on the trip itself, not on an event.
export interface TripDocument { id: string; url: string }

export async function getTripDocuments(tripId: string): Promise<TripDocument[]> {
  if (!isSupabaseConfigured()) return [];
  const { data, error } = await (await getSupabase())
    .from('trip_documents')
    .select('id, url')
    .eq('trip_id', tripId)
    .order('created_at', { ascending: true });
  if (error) return [];
  return (data ?? []) as TripDocument[];
}

export async function addTripDocument(tripId: string, url: string): Promise<TripDocument> {
  const { data, error } = await (await getSupabase())
    .from('trip_documents')
    .insert({ trip_id: tripId, url })
    .select('id, url')
    .single();
  if (error) throw new Error(error.message);
  return data as TripDocument;
}

export async function removeTripDocument(id: string): Promise<void> {
  const supabase = await getSupabase();
  const { data: row } = await supabase.from('trip_documents').select('url').eq('id', id).single();
  const { error } = await supabase.from('trip_documents').delete().eq('id', id);
  if (error) throw new Error(error.message);
  const marker = '/storage/v1/object/public/tickets/';
  const idx = row?.url ? (row.url as string).indexOf(marker) : -1;
  if (idx !== -1) await supabase.storage.from('tickets').remove([(row!.url as string).slice(idx + marker.length)]);
}

export async function getDayNotes(tripId: string): Promise<Record<string, string>> {
  if (!isSupabaseConfigured()) return {};

  const { data, error } = await (await getSupabase()).from('day_notes').select('date, note').eq('trip_id', tripId);
  if (error) return {};
  return Object.fromEntries(((data ?? []) as DayNote[]).map((row) => [row.date, row.note]));
}

export async function upsertDayNote(tripId: string, date: string, note: string, editedBy?: string | null): Promise<void> {
  const supabase = await getSupabase();

  // Empty notes are deleted rather than stored, so the table doesn't fill
  // up with blank rows for every day that's ever had its note cleared.
  if (note.trim() === '') {
    const { error } = await supabase.from('day_notes').delete().eq('trip_id', tripId).eq('date', date);
    if (error) throw new Error(error.message);
  } else {
    const { error } = await supabase
      .from('day_notes')
      .upsert(
        { trip_id: tripId, date, note, edited_by: editedBy ?? null, updated_at: new Date().toISOString() },
        { onConflict: 'trip_id,date' }
      );
    if (error) throw new Error(error.message);
  }

  revalidatePath('/');
}

export async function getHotels(tripId: string): Promise<Hotel[]> {
  if (!isSupabaseConfigured()) return [];

  const { data, error } = await (await getSupabase())
    .from('hotels')
    .select('*')
    .eq('trip_id', tripId)
    .order('check_in', { ascending: true, nullsFirst: false });

  if (error) throw new Error(error.message);
  return (data ?? []) as Hotel[];
}

export async function createHotel(
  data: {
    id?: string;
    trip_id: string;
    name: string;
    location: string | null;
    check_in: string | null;
    check_out: string | null;
    price: number | null;
    currency: Currency;
    confirmation_number: string | null;
    notes: string | null;
    assigned_dates: string[];
  },
  editedBy?: string | null
): Promise<Hotel> {
  const geo = data.location ? await geocodeAddress(data.location, await getTripCountryCodes(data.trip_id)) : null;

  const { data: row, error } = await (await getSupabase())
    .from('hotels')
    .insert({
      ...data,
      lat: geo?.lat ?? null,
      lng: geo?.lng ?? null,
      edited_by: editedBy ?? null,
      updated_at: new Date().toISOString(),
    })
    .select()
    .single();
  if (error) throw new Error(error.message);
  revalidatePath('/');
  return row as Hotel;
}

export async function updateHotel(
  id: string,
  data: Partial<Pick<Hotel, 'name' | 'location' | 'check_in' | 'check_out' | 'price' | 'currency' | 'confirmation_number' | 'notes' | 'assigned_dates'>>,
  editedBy?: string | null
): Promise<void> {
  // Only re-geocode when the location actually changed, same reasoning as
  // updateAttraction — callers only pass `location` when it's different.
  const patch: Record<string, unknown> = { ...data, edited_by: editedBy ?? null, updated_at: new Date().toISOString() };
  const supabase = await getSupabase();
  if ('location' in patch) {
    const location = (patch.location as string | null) || null;
    let geo = null;
    if (location) {
      const { data: owner } = await supabase.from('hotels').select('trip_id').eq('id', id).single();
      geo = await geocodeAddress(location, owner?.trip_id ? await getTripCountryCodes(owner.trip_id) : []);
    }
    patch.location = location;
    patch.lat = geo?.lat ?? null;
    patch.lng = geo?.lng ?? null;
  }

  const { error } = await supabase.from('hotels').update(patch).eq('id', id);
  if (error) throw new Error(error.message);
  revalidatePath('/');
}

// Returns the deleted row (rather than void) so callers can offer an "Undo"
// that re-inserts it — see restoreHotel below.
export async function deleteHotel(id: string): Promise<Hotel> {
  const { data, error } = await (await getSupabase()).from('hotels').delete().eq('id', id).select().single();
  if (error) throw new Error(error.message);
  revalidatePath('/');
  return data as Hotel;
}

// Used only by the "Undo" toast right after a delete — re-inserts the exact
// row (same id and all).
export async function restoreHotel(hotel: Hotel): Promise<Hotel> {
  const { data, error } = await (await getSupabase()).from('hotels').insert(hotel).select().single();
  if (error) throw new Error(error.message);
  revalidatePath('/');
  return data as Hotel;
}

// Registers (or re-registers) this device's push subscription for the
// signed-in user, so /api/send-event-reminders can wake it with a "starts in
// 30 min" notification for that user's trips. Goes through a database
// function (see save_push_subscription in schema.sql) so the same browser
// can be re-registered under a different account.
export async function savePushSubscription(sub: { endpoint: string; p256dh: string; auth: string }): Promise<void> {
  const { error } = await (await getSupabase()).rpc('save_push_subscription', {
    p_endpoint: sub.endpoint,
    p_p256dh: sub.p256dh,
    p_auth: sub.auth,
  });
  if (error) throw new Error(error.message);
}

// How many minutes before an event this person wants a reminder on this trip.
const REMINDER_CHOICES = [10, 30, 60, 120] as const;
export async function getReminderLead(tripId: string): Promise<number> {
  const supabase = await getSupabase();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return 30;
  const { data } = await supabase.from('trip_reminder_prefs').select('minutes').eq('trip_id', tripId).eq('user_id', auth.user.id).maybeSingle();
  return (data?.minutes as number | undefined) ?? 30;
}

export async function setReminderLead(tripId: string, minutes: number): Promise<void> {
  if (!(REMINDER_CHOICES as readonly number[]).includes(minutes)) throw new Error('Pick one of the listed times.');
  const supabase = await getSupabase();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error('You need to sign in again.');
  const { error } = await supabase.from('trip_reminder_prefs').upsert({ trip_id: tripId, user_id: auth.user.id, minutes });
  if (error) throw new Error(error.message);
}

// Called when a device turns event alerts off — removes it from the list
// /api/send-event-reminders sends to, so this device stops getting "starts
// in 30 min" pushes even though the browser-level notification permission
// (which can't be revoked from JS) stays granted.
export async function deletePushSubscription(endpoint: string): Promise<void> {
  const { error } = await (await getSupabase()).from('push_subscriptions').delete().eq('endpoint', endpoint);
  if (error) throw new Error(error.message);
}

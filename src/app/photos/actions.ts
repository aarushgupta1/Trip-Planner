'use server';

import { createSupabaseServer, getCurrentUser, isSupabaseConfigured } from '@/lib/supabase/server';
import { MAX_PHOTOS_PER_TRIP, type Photo } from '@/lib/photos';

type Row = { id: string; path: string; thumb_path: string; lat: number | null; lng: number | null; taken_at: string | null; created_by: string; approx: boolean };

export async function getPhotos(tripId: string): Promise<Photo[]> {
  if (!isSupabaseConfigured()) return [];
  const supabase = await createSupabaseServer();
  const user = await getCurrentUser();
  if (!user) return [];
  const { data } = await supabase
    .from('trip_photos')
    .select('id, path, thumb_path, lat, lng, taken_at, created_by, approx')
    .eq('trip_id', tripId)
    .order('taken_at', { ascending: true, nullsFirst: false });
  const url = (p: string) => supabase.storage.from('memories').getPublicUrl(p).data.publicUrl;
  return ((data ?? []) as Row[]).map((r) => ({
    id: r.id,
    url: url(r.path),
    thumbUrl: url(r.thumb_path),
    lat: r.lat,
    lng: r.lng,
    // timestamptz comes back as "…+00:00"; keep just the clock time as stored
    takenAt: r.taken_at ? r.taken_at.replace(' ', 'T').slice(0, 19) : null,
    mine: r.created_by === user.id,
    approx: r.approx,
  }));
}

export interface PhotoRecord {
  id: string;
  tripId: string;
  path: string;
  thumbPath: string;
  lat: number | null;
  lng: number | null;
  takenAt: string | null;
  width: number;
  height: number;
}

// Called once both image files are in storage.
export async function addPhotoRecord(r: PhotoRecord): Promise<{ ok: true } | { error: string }> {
  const user = await getCurrentUser();
  if (!user) return { error: 'You need to sign in again.' };
  if (!r.path.startsWith(`${r.tripId}/`) || !r.thumbPath.startsWith(`${r.tripId}/`)) return { error: 'Bad photo path.' };
  const supabase = await createSupabaseServer();
  const { count } = await supabase.from('trip_photos').select('id', { count: 'exact', head: true }).eq('trip_id', r.tripId);
  if ((count ?? 0) >= MAX_PHOTOS_PER_TRIP) return { error: `This trip's album is full (${MAX_PHOTOS_PER_TRIP} photos).` };
  const { error } = await supabase.from('trip_photos').insert({
    id: r.id,
    trip_id: r.tripId,
    path: r.path,
    thumb_path: r.thumbPath,
    lat: r.lat,
    lng: r.lng,
    taken_at: r.takenAt ? `${r.takenAt}+00` : null,
    width: r.width,
    height: r.height,
  });
  if (error && !/duplicate key/i.test(error.message)) return { error: error.message };
  return { ok: true };
}

export async function deletePhoto(id: string): Promise<{ ok: true } | { error: string }> {
  const supabase = await createSupabaseServer();
  const { data: row } = await supabase.from('trip_photos').select('path, thumb_path').eq('id', id).maybeSingle();
  if (!row) return { error: 'Only the person who added a photo can remove it.' };
  // Files first: the storage rule checks the photo row still exists.
  await supabase.storage.from('memories').remove([row.path, row.thumb_path]);
  const { error } = await supabase.from('trip_photos').delete().eq('id', id);
  if (error) return { error: error.message };
  return { ok: true };
}

// Pins photos that had no GPS to a spot chosen from the day they were taken.
// Only your own photos change (the database enforces it).
export async function placePhotos(items: { id: string; lat: number; lng: number }[]): Promise<{ ok: true; placed: number } | { error: string }> {
  const user = await getCurrentUser();
  if (!user) return { error: 'You need to sign in again.' };
  const supabase = await createSupabaseServer();
  let placed = 0;
  for (const it of items.slice(0, MAX_PHOTOS_PER_TRIP)) {
    if (!Number.isFinite(it.lat) || !Number.isFinite(it.lng) || Math.abs(it.lat) > 90 || Math.abs(it.lng) > 180) continue;
    const { data, error } = await supabase.from('trip_photos').update({ lat: it.lat, lng: it.lng, approx: true }).eq('id', it.id).is('lat', null).select('id');
    if (error) return { error: error.message };
    placed += data?.length ?? 0;
  }
  return { ok: true, placed };
}

// ---- public album link ----

export async function getAlbumLink(tripId: string): Promise<{ token: string | null; isOwner: boolean }> {
  if (!isSupabaseConfigured()) return { token: null, isOwner: false };
  const supabase = await createSupabaseServer();
  const [{ data: link }, { data: owner }] = await Promise.all([
    supabase.from('trip_album_links').select('token').eq('trip_id', tripId).maybeSingle(),
    supabase.rpc('is_trip_owner', { p_trip: tripId }),
  ]);
  return { token: (link?.token as string | undefined) ?? null, isOwner: owner === true };
}

export async function createAlbumLink(tripId: string): Promise<{ token: string } | { error: string }> {
  const supabase = await createSupabaseServer();
  const existing = await getAlbumLink(tripId);
  if (existing.token) return { token: existing.token };
  const { randomBytes } = await import('node:crypto');
  const token = randomBytes(18).toString('base64url');
  const { error } = await supabase.from('trip_album_links').insert({ trip_id: tripId, token });
  if (error) return { error: 'Only the trip owner can make a link.' };
  return { token };
}

export async function revokeAlbumLink(tripId: string): Promise<{ ok: true } | { error: string }> {
  const supabase = await createSupabaseServer();
  const { error } = await supabase.from('trip_album_links').delete().eq('trip_id', tripId);
  if (error) return { error: error.message };
  return { ok: true };
}

// ---- "new photos" count on the Memories button ----

// Photos other people added since you last opened Memories for this trip
// (everyone else's photos, if you've never opened it).
export async function getUnseenPhotoCount(tripId: string): Promise<number> {
  if (!isSupabaseConfigured()) return 0;
  const user = await getCurrentUser();
  if (!user) return 0;
  const supabase = await createSupabaseServer();
  const { data: seen } = await supabase.from('trip_photo_seen').select('seen_at').eq('trip_id', tripId).maybeSingle();
  let q = supabase.from('trip_photos').select('id', { count: 'exact', head: true }).eq('trip_id', tripId).neq('created_by', user.id);
  if (seen?.seen_at) q = q.gt('created_at', seen.seen_at as string);
  const { count } = await q;
  return count ?? 0;
}

export async function markPhotosSeen(tripId: string): Promise<void> {
  const user = await getCurrentUser();
  if (!user) return;
  const supabase = await createSupabaseServer();
  await supabase.from('trip_photo_seen').upsert({ trip_id: tripId, user_id: user.id, seen_at: new Date().toISOString() });
}

import { getSupabaseClient } from './supabase';
import { addPhotoRecord } from '@/app/photos/actions';
import { compressImage, parseExif, naiveLocalIso, FULL_MAX_EDGE, THUMB_MAX_EDGE, MAX_SOURCE_BYTES } from './photos';
import { newPhotoId } from './photoId';

// Everything needed to upload one photo later: the shrunk files and where/when.
export interface PhotoJob {
  id: string;
  tripId: string;
  full: Blob;
  thumb: Blob;
  lat: number | null;
  lng: number | null;
  takenAt: string | null;
  width: number;
  height: number;
}

// Reads place and time from the original, then makes the two shrunk copies.
export async function preparePhoto(tripId: string, file: File): Promise<PhotoJob> {
  if (file.size > MAX_SOURCE_BYTES) throw new Error(`"${file.name}" is too large.`);
  let exif = {} as ReturnType<typeof parseExif>;
  try {
    exif = parseExif(await file.slice(0, 512 * 1024).arrayBuffer());
  } catch {
    // no EXIF is fine
  }
  let full, thumb;
  try {
    full = await compressImage(file, FULL_MAX_EDGE, 0.8);
    thumb = await compressImage(file, THUMB_MAX_EDGE, 0.7);
  } catch {
    throw new Error(`Couldn't read "${file.name}". Try a JPEG or PNG.`);
  }
  return {
    id: newPhotoId(),
    tripId,
    full: full.blob,
    thumb: thumb.blob,
    // Photos aren't placed on a map, so any GPS data in the file is ignored.
    lat: null,
    lng: null,
    takenAt: exif.takenAt ?? (file.lastModified ? naiveLocalIso(new Date(file.lastModified)) : null),
    width: full.width,
    height: full.height,
  };
}

const alreadyThere = (m: string) => /already exists|duplicate/i.test(m);

export async function uploadPhotoNow(job: PhotoJob): Promise<void> {
  const client = getSupabaseClient();
  if (!client) throw new Error("Storage isn't configured.");
  const path = `${job.tripId}/${job.id}.jpg`;
  const thumbPath = `${job.tripId}/${job.id}-thumb.jpg`;
  for (const [p, blob] of [[path, job.full], [thumbPath, job.thumb]] as const) {
    const { error } = await client.storage.from('memories').upload(p, blob, { contentType: 'image/jpeg', cacheControl: '31536000' });
    if (error && !alreadyThere(error.message)) throw new Error(error.message);
  }
  const res = await addPhotoRecord({
    id: job.id,
    tripId: job.tripId,
    path,
    thumbPath,
    lat: job.lat,
    lng: job.lng,
    takenAt: job.takenAt,
    width: job.width,
    height: job.height,
  });
  if ('error' in res) throw new Error(res.error);
}

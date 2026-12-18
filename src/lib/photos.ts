export const MAX_PHOTOS_PER_TRIP = 100;
export const MAX_SOURCE_BYTES = 40 * 1024 * 1024; // refuse absurdly large originals before decoding
export const FULL_MAX_EDGE = 1600;
export const THUMB_MAX_EDGE = 320;

export interface Photo {
  id: string;
  url: string;
  thumbUrl: string;
  lat: number | null;
  lng: number | null;
  takenAt: string | null; // "YYYY-MM-DDTHH:MM:SS", the camera's own clock
  mine: boolean;
  approx?: boolean; // pinned from the day's city rather than the photo's own GPS
  pending?: boolean; // saved on this device, waiting to upload
}

export interface ExifInfo {
  lat?: number;
  lng?: number;
  takenAt?: string;
}

const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };

// Reads GPS position and time taken out of a JPEG's EXIF block. Returns
// whatever it can find; never throws on odd or truncated files.
export function parseExif(buf: ArrayBuffer): ExifInfo {
  try {
    const v = new DataView(buf);
    if (v.byteLength < 12 || v.getUint16(0) !== 0xffd8) return {};
    let off = 2;
    while (off + 4 < v.byteLength) {
      if (v.getUint8(off) !== 0xff) break;
      const marker = v.getUint8(off + 1);
      if (marker === 0xda) break; // start of image data
      const len = v.getUint16(off + 2);
      if (marker === 0xe1 && v.getUint32(off + 4) === 0x45786966) return readTiff(v, off + 10);
      off += 2 + len;
    }
  } catch {
    // fall through
  }
  return {};
}

interface Entry { type: number; count: number; at: number }

function readTiff(v: DataView, base: number): ExifInfo {
  const little = v.getUint16(base) === 0x4949;
  const u16 = (o: number) => v.getUint16(o, little);
  const u32 = (o: number) => v.getUint32(o, little);
  if (u16(base + 2) !== 42) return {};

  const readIfd = (ptr: number): Map<number, Entry> => {
    const out = new Map<number, Entry>();
    const start = base + ptr;
    const n = u16(start);
    for (let i = 0; i < n; i++) {
      const o = start + 2 + i * 12;
      if (o + 12 > v.byteLength) break;
      const type = u16(o + 2);
      const count = u32(o + 4);
      const size = (TYPE_SIZE[type] ?? 1) * count;
      out.set(u16(o), { type, count, at: size <= 4 ? o + 8 : base + u32(o + 8) });
    }
    return out;
  };
  const ascii = (e: Entry | undefined) => {
    if (!e || e.type !== 2) return '';
    let s = '';
    for (let i = 0; i < e.count; i++) {
      const c = v.getUint8(e.at + i);
      if (c === 0) break;
      s += String.fromCharCode(c);
    }
    return s;
  };
  const rationals = (e: Entry | undefined, n: number): number[] | null => {
    if (!e || e.type !== 5 || e.count < n) return null;
    const out: number[] = [];
    for (let i = 0; i < n; i++) {
      const den = u32(e.at + i * 8 + 4);
      out.push(den === 0 ? NaN : u32(e.at + i * 8) / den);
    }
    return out;
  };

  const info: ExifInfo = {};
  const ifd0 = readIfd(u32(base + 4));

  const exifPtr = ifd0.get(0x8769);
  let when = '';
  if (exifPtr) when = ascii(readIfd(u32(exifPtr.at)).get(0x9003));
  if (!when) when = ascii(ifd0.get(0x0132));
  const m = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/.exec(when);
  if (m && m[1] !== '0000') info.takenAt = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`;

  const gpsPtr = ifd0.get(0x8825);
  if (gpsPtr) {
    const gps = readIfd(u32(gpsPtr.at));
    const la = rationals(gps.get(2), 3);
    const lo = rationals(gps.get(4), 3);
    if (la && lo) {
      let lat = la[0] + la[1] / 60 + la[2] / 3600;
      let lng = lo[0] + lo[1] / 60 + lo[2] / 3600;
      if (ascii(gps.get(1)).toUpperCase().startsWith('S')) lat = -lat;
      if (ascii(gps.get(3)).toUpperCase().startsWith('W')) lng = -lng;
      if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0)) {
        info.lat = lat;
        info.lng = lng;
      }
    }
  }
  return info;
}

// Local clock time as "YYYY-MM-DDTHH:MM:SS" (used when a photo has no EXIF time).
export function naiveLocalIso(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function scaleToFit(w: number, h: number, maxEdge: number): { width: number; height: number } {
  const k = Math.min(1, maxEdge / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
}

// The date part of a stored taken_at (works for "…T…" and "… …" forms).
export function photoDay(takenAt: string | null): string | null {
  return takenAt && /^\d{4}-\d{2}-\d{2}/.test(takenAt) ? takenAt.slice(0, 10) : null;
}

export interface DayGroup { day: string | null; photos: Photo[] }

// Photos grouped by the day they were taken, oldest day first; photos with no
// date go last. Within a day, by time.
export function groupByDay(photos: Photo[]): DayGroup[] {
  const map = new Map<string | null, Photo[]>();
  for (const p of photos) {
    const d = photoDay(p.takenAt);
    map.set(d, [...(map.get(d) ?? []), p]);
  }
  const days = [...map.keys()].filter((d): d is string => d !== null).sort();
  const groups: DayGroup[] = days.map((day) => ({ day, photos: (map.get(day) ?? []).sort((a, b) => (a.takenAt ?? '').localeCompare(b.takenAt ?? '')) }));
  if (map.has(null)) groups.push({ day: null, photos: map.get(null)! });
  return groups;
}

// Decode (honouring the phone's rotation), shrink, and re-encode as JPEG.
// Re-encoding also drops the EXIF block, so the saved copy carries no GPS.
export async function compressImage(file: Blob, maxEdge: number, quality: number): Promise<{ blob: Blob; width: number; height: number }> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const { width, height } = scaleToFit(bitmap.width, bitmap.height, maxEdge);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('No canvas');
    ctx.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', quality));
    if (!blob) throw new Error('Could not encode');
    return { blob, width, height };
  } finally {
    bitmap.close();
  }
}

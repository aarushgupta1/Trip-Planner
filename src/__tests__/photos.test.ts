import { describe, it, expect } from 'vitest';
import { parseExif, groupByDay, scaleToFit, photoDay, naiveLocalIso, type Photo } from '@/lib/photos';

// Builds a tiny JPEG whose EXIF holds a taken-at time and a GPS position.
function jpegWithExif(opts: { lat?: [number, number, number, string]; lng?: [number, number, number, string]; when?: string; big?: boolean }): ArrayBuffer {
  const le = !opts.big;
  const out = new Uint8Array(512);
  const v = new DataView(out.buffer);
  // TIFF starts at byte 12 of the file (SOI 2 + marker 2 + len 2 + "Exif\0\0" 6)
  const T = 12;
  const w16 = (o: number, n: number) => v.setUint16(o, n, le);
  const w32 = (o: number, n: number) => v.setUint32(o, n, le);
  v.setUint16(0, 0xffd8);
  v.setUint16(2, 0xffe1);
  v.setUint16(4, 400);
  [0x45, 0x78, 0x69, 0x66, 0, 0].forEach((b, i) => out[6 + i] = b);
  out[T] = out[T + 1] = le ? 0x49 : 0x4d;
  w16(T + 2, 42);
  w32(T + 4, 8);
  // IFD0 at T+8: 2 entries -> ExifIFD ptr, GPS ptr
  const ifd0 = T + 8;
  w16(ifd0, 2);
  const entry = (o: number, tag: number, type: number, count: number, val: number) => { w16(o, tag); w16(o + 2, type); w32(o + 4, count); w32(o + 8, val); };
  entry(ifd0 + 2, 0x8769, 4, 1, 100); // ExifIFD at TIFF+100
  entry(ifd0 + 14, 0x8825, 4, 1, 160); // GPS at TIFF+160
  w32(ifd0 + 26, 0);
  // ExifIFD: DateTimeOriginal, ascii 19+1 bytes at TIFF+300
  w16(T + 100, 1);
  entry(T + 102, 0x9003, 2, 20, 300);
  const when = opts.when ?? '';
  for (let i = 0; i < when.length; i++) out[T + 300 + i] = when.charCodeAt(i);
  // GPS IFD: latRef, lat, lngRef, lng
  w16(T + 160, 4);
  const asciiInline = (o: number, tag: number, ch: string) => { w16(o, tag); w16(o + 2, 2); w32(o + 4, 2); out[o + 8] = ch.charCodeAt(0); };
  const rat = (at: number, vals: [number, number, number]) => vals.forEach((n, i) => { w32(T + at + i * 8, n); w32(T + at + i * 8 + 4, 1); });
  if (opts.lat) { asciiInline(T + 162, 1, opts.lat[3]); entry(T + 174, 2, 5, 3, 340); rat(340, [opts.lat[0], opts.lat[1], opts.lat[2]]); }
  if (opts.lng) { asciiInline(T + 186, 3, opts.lng[3]); entry(T + 198, 4, 5, 3, 380); rat(380, [opts.lng[0], opts.lng[1], opts.lng[2]]); }
  return out.buffer;
}

describe('parseExif', () => {
  it('reads time and GPS (little endian)', () => {
    const r = parseExif(jpegWithExif({ when: '2026:08:07 14:30:05', lat: [48, 12, 36, 'N'], lng: [16, 22, 12, 'E'] }));
    expect(r.takenAt).toBe('2026-08-07T14:30:05');
    expect(r.lat).toBeCloseTo(48.21, 2);
    expect(r.lng).toBeCloseTo(16.37, 2);
  });
  it('applies S and W as negative', () => {
    const r = parseExif(jpegWithExif({ lat: [33, 51, 0, 'S'], lng: [151, 12, 0, 'W'] }));
    expect(r.lat).toBeLessThan(0);
    expect(r.lng).toBeLessThan(0);
  });
  it('reads big-endian files too', () => {
    const r = parseExif(jpegWithExif({ big: true, when: '2025:01:02 03:04:05', lat: [10, 0, 0, 'N'], lng: [20, 0, 0, 'E'] }));
    expect(r.takenAt).toBe('2025-01-02T03:04:05');
    expect(r.lat).toBe(10);
    expect(r.lng).toBe(20);
  });
  it('returns nothing for non-JPEGs and junk', () => {
    expect(parseExif(new ArrayBuffer(0))).toEqual({});
    expect(parseExif(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]).buffer)).toEqual({});
    expect(parseExif(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 4, 0x45, 0x78, 0x69, 0x66, 0, 0]).buffer)).toEqual({});
  });
  it('ignores a 0,0 position', () => {
    const r = parseExif(jpegWithExif({ lat: [0, 0, 0, 'N'], lng: [0, 0, 0, 'E'] }));
    expect(r.lat).toBeUndefined();
  });
});

describe('helpers', () => {
  const p = (id: string, takenAt: string | null): Photo => ({ id, url: '', thumbUrl: '', lat: null, lng: null, takenAt, mine: true });
  it('groups by day, undated last, sorted by time', () => {
    const g = groupByDay([p('c', '2026-08-08T09:00:00'), p('b', '2026-08-07T15:00:00'), p('a', '2026-08-07T09:00:00'), p('z', null)]);
    expect(g.map((x) => x.day)).toEqual(['2026-08-07', '2026-08-08', null]);
    expect(g[0].photos.map((x) => x.id)).toEqual(['a', 'b']);
  });
  it('scales down but never up', () => {
    expect(scaleToFit(4000, 3000, 1600)).toEqual({ width: 1600, height: 1200 });
    expect(scaleToFit(800, 600, 1600)).toEqual({ width: 800, height: 600 });
  });
  it('extracts the day', () => {
    expect(photoDay('2026-08-07T14:30:05')).toBe('2026-08-07');
    expect(photoDay(null)).toBeNull();
  });
  it('formats a local naive time', () => {
    expect(naiveLocalIso(new Date(2026, 7, 7, 9, 5, 3))).toBe('2026-08-07T09:05:03');
  });
});

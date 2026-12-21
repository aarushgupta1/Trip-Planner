'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, ChevronDown, ChevronLeft, ChevronRight, Download, ImagePlus, Link2, MapPin, Share2, Trash2, X } from 'lucide-react';
import { getSupabaseClient } from '@/lib/supabase';
import { getPhotos, deletePhoto, placePhotos, getAlbumLink, createAlbumLink, revokeAlbumLink } from '@/app/photos/actions';
import { addPhotoOffline, getEngine } from '@/lib/offline/client';
import { getOfflineStore } from '@/lib/offline/store';
import { readSnapshot, writeSnapshot } from '@/lib/offline/snapshot';
import { preparePhoto, type PhotoJob } from '@/lib/photoUpload';
import { groupByDay, photoDay, MAX_PHOTOS_PER_TRIP, type Photo } from '@/lib/photos';
import { formatDateFull } from '@/lib/utils';
import { ZipBuilder } from '@/lib/zip';
import { useTrip } from './TripProvider';
import { useOnlineStatus } from '@/lib/useOnlineStatus';

const MemoryMap = dynamic(() => import('./MemoryMap'), { ssr: false });

// The trip's shared photo album, with every photo that has a location pinned
// on a map. Photos added offline wait on this device and upload later.
export default function MemoriesPanel({ tripId, onClose }: { tripId: string; onClose: () => void }) {
  const { trip, dates, getCityForDate, getCitiesForDate } = useTrip();
  const isOnline = useOnlineStatus();
  const [photos, setPhotos] = useState<Photo[] | null>(null);
  const [pending, setPending] = useState<Photo[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zipping, setZipping] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null); // photo id in the viewer
  const [focus, setFocus] = useState<Photo | null>(null);
  const objectUrls = useRef<string[]>([]);
  const [canShareFiles] = useState(() => typeof navigator !== 'undefined' && typeof navigator.canShare === 'function' && typeof navigator.share === 'function');
  const [linkOpen, setLinkOpen] = useState(false);
  const [link, setLink] = useState<{ token: string | null; isOwner: boolean } | null>(null);
  const [copied, setCopied] = useState(false);
  const [mapOpen, setMapOpen] = useState(true);
  const fileInput = useRef<HTMLInputElement>(null);

  // Photos still waiting on this device, shown straight away.
  const loadPending = useCallback(async (): Promise<Photo[]> => {
    try {
      const ops = (await getOfflineStore().listOps()).filter((o) => o.name === 'addPhoto' && o.tripId === tripId);
      return ops.map((o) => {
        const job = o.args[0] as PhotoJob;
        const url = URL.createObjectURL(job.full);
        const thumbUrl = URL.createObjectURL(job.thumb);
        objectUrls.current.push(url, thumbUrl);
        return { id: job.id, url, thumbUrl, lat: job.lat, lng: job.lng, takenAt: job.takenAt, mine: true, pending: true };
      });
    } catch {
      return [];
    }
  }, [tripId]);

  const refresh = useCallback(async () => {
    const waiting = await loadPending();
    setPending(waiting);
    try {
      const rows = await getPhotos(tripId);
      setPhotos(rows);
      writeSnapshot(tripId, 'photos', rows);
    } catch {
      const saved = await readSnapshot<Photo[]>(tripId, 'photos');
      setPhotos((cur) => cur ?? saved ?? []);
    }
  }, [tripId, loadPending]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
    const urls = objectUrls.current;
    return () => { urls.forEach((u) => URL.revokeObjectURL(u)); };
  }, [refresh]);

  useEffect(() => getEngine().onFlushed((ids) => { if (ids.includes(tripId)) void refresh(); }), [tripId, refresh]);

  useEffect(() => {
    const client = getSupabaseClient();
    if (!client) return;
    const ch = client
      .channel(`photos-realtime-${tripId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'trip_photos', filter: `trip_id=eq.${tripId}` }, () => void refresh())
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'trip_photos' }, () => void refresh())
      .subscribe();
    return () => { client.removeChannel(ch); };
  }, [tripId, refresh]);

  // Backup: every uploaded photo in one ZIP on this device (the copies stored
  // in the app, in the order taken).
  const downloadAll = async () => {
    const list = photos ?? [];
    if (zipping || list.length === 0) return;
    if (!isOnline) { setError('Downloading photos needs a connection.'); return; }
    setError(null);
    setZipping(`0/${list.length}`);
    try {
      const data: Uint8Array[] = new Array(list.length);
      let next = 0;
      let done = 0;
      const worker = async () => {
        while (next < list.length) {
          const i = next++;
          const res = await fetch(list[i].url);
          if (!res.ok) throw new Error('fetch failed');
          data[i] = new Uint8Array(await res.arrayBuffer());
          setZipping(`${++done}/${list.length}`);
        }
      };
      await Promise.all([worker(), worker(), worker(), worker()]);
      const zip = new ZipBuilder();
      list.forEach((p, i) => {
        const stamp = p.takenAt ? `_${p.takenAt.slice(0, 16).replace('T', '_').replace(':', '-')}` : '';
        zip.add(`${String(i + 1).padStart(3, '0')}${stamp}.jpg`, data[i], p.takenAt ? new Date(p.takenAt) : new Date());
      });
      const url = URL.createObjectURL(zip.finish());
      const a = document.createElement('a');
      a.href = url;
      a.download = `${trip.name.replace(/[^\w\- ]+/g, '').trim() || 'trip'} photos.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      setError("Couldn't download every photo. Check your connection and try again.");
    } finally {
      setZipping(null);
    }
  };

  const all = [...(photos ?? []).filter((p) => !pending.some((q) => q.id === p.id)), ...pending];
  const located = all.filter((p) => p.lat != null && p.lng != null);
  const groups = groupByDay(all);
  const flat = groups.flatMap((g) => g.photos);
  const viewing = open ? flat.find((p) => p.id === open) ?? null : null;
  const viewIdx = viewing ? flat.indexOf(viewing) : -1;
  const full = all.length >= MAX_PHOTOS_PER_TRIP;

  const add = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setError(null);
    const list = [...files].filter((f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name));
    const room = MAX_PHOTOS_PER_TRIP - all.length;
    if (list.length > room) setError(room <= 0 ? `This trip's album is full (${MAX_PHOTOS_PER_TRIP} photos).` : `Only ${room} more fit — adding the first ${room}.`);
    let n = 0;
    for (const file of list.slice(0, Math.max(0, room))) {
      n++;
      setBusy(`Adding ${n} of ${Math.min(list.length, room)}…`);
      try {
        const job = await preparePhoto(tripId, file);
        await addPhotoOffline(job);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Couldn't add that photo.");
      }
    }
    setBusy(null);
    await refresh();
  };

  const remove = async (p: Photo) => {
    if (!isOnline) { setError('Removing a photo needs a connection.'); return; }
    setError(null);
    const before = photos;
    setPhotos((cur) => (cur ?? []).filter((x) => x.id !== p.id));
    setOpen(null);
    const r = await deletePhoto(p.id).catch(() => ({ error: "Couldn't remove that photo." }));
    if ('error' in r) { setPhotos(before); setError(r.error); }
  };

  // The photos sit side by side in a strip. Moving to a neighbour slides the
  // strip across, and your finger drags it directly (see the swipe code below).
  const GAP = 16;
  const SLIDE_MS = 240;
  const strip = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState(0); // how far the strip is dragged/slid, px
  const [sliding, setSliding] = useState(false);
  const slideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (slideTimer.current) clearTimeout(slideTimer.current); }, []);

  // Send a single photo: the phone's share menu (Messages, AirDrop, …) when
  // available, otherwise save it to the device.
  const photoFile = async (p: Photo) => {
    const blob = await (await fetch(p.url)).blob();
    return new File([blob], `photo-${p.id.slice(0, 8)}.jpg`, { type: 'image/jpeg' });
  };
  const download = async (p: Photo) => {
    try {
      const file = await photoFile(p);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(file);
      a.download = file.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    } catch {
      window.open(p.url, '_blank');
    }
  };
  const share = async (p: Photo) => {
    try {
      const file = await photoFile(p);
      if (navigator.canShare({ files: [file] })) await navigator.share({ files: [file] });
      else await download(p);
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) setError("Couldn't share that photo.");
    }
  };

  const toggleLink = async () => {
    const next = !linkOpen;
    setLinkOpen(next);
    if (next && !link) setLink(await getAlbumLink(tripId).catch(() => ({ token: null, isOwner: false })));
  };
  const albumUrl = link?.token ? `${window.location.origin}/album/${link.token}` : '';
  const makeLink = async () => {
    const r = await createAlbumLink(tripId);
    if ('error' in r) setError(r.error);
    else setLink((l) => ({ token: r.token, isOwner: l?.isOwner ?? true }));
  };
  const turnOffLink = async () => {
    const r = await revokeAlbumLink(tripId);
    if ('error' in r) setError(r.error);
    else setLink((l) => ({ token: null, isOwner: l?.isOwner ?? true }));
  };
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(albumUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setError('Couldn\'t copy — select the link and copy it.');
    }
  };

  const step = (d: number) => {
    const next = flat[viewIdx + d];
    const width = strip.current?.clientWidth ?? 0;
    if (sliding) return;
    setSliding(true);
    if (!next || !width) {
      setOffset(0); // nothing that way: spring back
      slideTimer.current = setTimeout(() => setSliding(false), SLIDE_MS);
      return;
    }
    setOffset(-d * (width + GAP));
    slideTimer.current = setTimeout(() => {
      // Swap which photo is "current" and reset the strip in the same render,
      // so nothing visibly jumps.
      setSliding(false);
      setOffset(0);
      setOpen(next.id);
    }, SLIDE_MS);
  };

  // Esc closes the photo (and arrow keys move between photos).
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); setOpen(null); }
      else if (e.key === 'ArrowLeft') step(-1);
      else if (e.key === 'ArrowRight') step(1);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  // Swiping: the strip follows your finger, so you see the neighbouring photo
  // arrive before you let go (like the iPhone Photos app). A quick flick or a
  // drag past a quarter of the width moves on; otherwise it springs back.
  const swipe = useRef<{ x: number; y: number; id: number; locked: boolean; t: number; lastX: number; lastT: number; v: number } | null>(null);
  const swipeDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' || sliding) return;
    swipe.current = { x: e.clientX, y: e.clientY, id: e.pointerId, locked: false, t: e.timeStamp, lastX: e.clientX, lastT: e.timeStamp, v: 0 };
  };
  const swipeMove = (e: React.PointerEvent) => {
    const s0 = swipe.current;
    if (!s0 || s0.id !== e.pointerId) return;
    const dx = e.clientX - s0.x;
    const dy = e.clientY - s0.y;
    if (!s0.locked && Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      s0.locked = true;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    }
    if (!s0.locked) return;
    const dt = e.timeStamp - s0.lastT;
    if (dt > 0) s0.v = (e.clientX - s0.lastX) / dt; // px per ms, recent
    s0.lastX = e.clientX; s0.lastT = e.timeStamp;
    const atEdge = (dx > 0 && viewIdx === 0) || (dx < 0 && viewIdx === flat.length - 1);
    setOffset(atEdge ? dx / 3 : dx); // a little resistance at the ends
  };
  const swipeEnd = (e: React.PointerEvent) => {
    const s0 = swipe.current;
    swipe.current = null;
    if (!s0 || s0.id !== e.pointerId || !s0.locked) return;
    const dx = e.clientX - s0.x;
    const width = strip.current?.clientWidth ?? 1;
    const flick = Math.abs(s0.v) > 0.5;
    const far = Math.abs(dx) > width * 0.25;
    if ((flick || far) && (flick ? Math.sign(s0.v) === Math.sign(dx) : true)) step(dx < 0 ? 1 : -1);
    else step(0);
  };

  const center = getCityForDate(dates[0]);

  // A photo with no GPS can be pinned to the city you were in on the day it
  // was taken (only your own photos, and only for days within the trip).
  // A day can belong to more than one city (a travel day or day trip); then
  // there's no single right answer, so the person picks.
  const candidatesFor = (p: Photo) => {
    if (p.lat != null || !p.mine || p.pending) return [];
    const day = photoDay(p.takenAt);
    if (!day || !dates.includes(day)) return [];
    return getCitiesForDate(day).map((c) => ({ id: p.id, lat: c.lat, lng: c.lng, name: c.name }));
  };
  // Only unambiguous photos are pinned in bulk.
  const guesses = all.map(candidatesFor).filter((c) => c.length === 1).map((c) => c[0]);
  const needChoice = all.map(candidatesFor).filter((c) => c.length > 1).length;
  const [placing, setPlacing] = useState(false);
  const placeByDate = async (items: { id: string; lat: number; lng: number }[]) => {
    if (!isOnline) { setError('Placing photos needs a connection.'); return; }
    setError(null);
    setPlacing(true);
    const r = await placePhotos(items.map(({ id, lat, lng }) => ({ id, lat, lng }))).catch(() => ({ error: "Couldn't place those photos." }));
    setPlacing(false);
    if ('error' in r) setError(r.error);
    else await refresh();
  };

  return (
    <>
      <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3 dark:border-gray-800">
        <div className="flex items-center gap-2">
          <Camera size={16} className="text-blue-600 dark:text-blue-400" />
          <h2 className="text-sm font-bold text-gray-900 dark:text-gray-100">Photos</h2>
          {photos && <span className="text-xs text-gray-400 dark:text-gray-500">{all.length}/{MAX_PHOTOS_PER_TRIP} photos</span>}
        </div>
        <div className="flex items-center gap-1">
          {(photos?.length ?? 0) > 0 && (
            <button
              type="button"
              onClick={() => void downloadAll()}
              disabled={!!zipping}
              title="Download every photo as a ZIP, as a backup on this device"
              className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-50 disabled:opacity-60 dark:text-blue-400 dark:hover:bg-blue-950/40"
            >
              <Download size={13} /> {zipping ? `Preparing ${zipping}` : 'Download all'}
            </button>
          )}
          {all.length > 0 && (
            <button
              type="button"
              onClick={() => void toggleLink()}
              aria-expanded={linkOpen}
              className={['inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold transition-colors', linkOpen ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300' : 'text-blue-700 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/40'].join(' ')}
            >
              <Link2 size={13} /> Share album
            </button>
          )}
        <button onClick={onClose} aria-label="Close photos" className="rounded-lg p-1 text-gray-400 hover:text-gray-700 dark:hover:text-gray-200">
          <X size={18} />
        </button>
        </div>
      </div>

      <div className="relative min-h-0 flex-1">
      <div className="h-full overflow-y-auto">
        {all.length > 0 && linkOpen && (
          <div className="border-b border-gray-100 px-4 py-3 dark:border-gray-800">
            {linkOpen && (
              <div className="rounded-xl border border-gray-200 bg-gray-50 p-3 text-xs dark:border-gray-700 dark:bg-gray-800">
                {link === null ? (
                  <p className="text-gray-400">Loading…</p>
                ) : link.token ? (
                  <>
                    <p className="mb-2 text-gray-500 dark:text-gray-400">Anyone with this link can view the photos (not their locations), without an account.</p>
                    <div className="flex gap-2">
                      <input readOnly value={albumUrl} onFocus={(e) => e.currentTarget.select()} aria-label="Album link" className="min-w-0 flex-1 rounded-lg border border-gray-200 bg-white px-2 py-1.5 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100" />
                      <button type="button" onClick={() => void copyLink()} className="rounded-lg bg-blue-600 px-3 font-semibold text-white hover:bg-blue-700">{copied ? 'Copied' : 'Copy'}</button>
                    </div>
                    {link.isOwner && (
                      <button type="button" onClick={() => void turnOffLink()} className="mt-2 font-medium text-red-600 hover:underline dark:text-red-400">Turn off this link</button>
                    )}
                  </>
                ) : link.isOwner ? (
                  <>
                    <p className="mb-2 text-gray-500 dark:text-gray-400">Make a link that lets anyone view this trip&apos;s photos (not their locations), without an account. You can turn it off any time.</p>
                    <button type="button" onClick={() => void makeLink()} className="rounded-lg bg-blue-600 px-3 py-1.5 font-semibold text-white hover:bg-blue-700">Create link</button>
                  </>
                ) : (
                  <p className="text-gray-500 dark:text-gray-400">There&apos;s no link yet. Only the trip owner can make one.</p>
                )}
              </div>
            )}
          </div>
        )}
        {located.length > 0 && (
          <>
            <button
              type="button"
              onClick={() => setMapOpen((v) => !v)}
              aria-expanded={mapOpen}
              className="flex w-full items-center justify-between border-b border-gray-100 px-4 py-2 text-xs font-semibold text-gray-600 hover:bg-gray-50 dark:border-gray-800 dark:text-gray-300 dark:hover:bg-gray-800/60"
            >
              <span className="inline-flex items-center gap-1.5"><MapPin size={13} className="text-blue-600" /> Map · {located.length} {located.length === 1 ? 'photo' : 'photos'} placed</span>
              <ChevronDown size={14} className={['transition-transform', mapOpen ? 'rotate-180' : ''].join(' ')} />
            </button>
            {/* Stays mounted when folded away, so the map keeps its place. */}
            <div className={['relative isolate z-0 overflow-hidden bg-gray-100 transition-[height] duration-300', mapOpen ? 'h-60 border-b border-gray-100 dark:border-gray-800' : 'h-0'].join(' ')}>
              <MemoryMap photos={located} fallbackCenter={center} focus={focus} onOpen={(p) => setOpen(p.id)} />
            </div>
          </>
        )}

        <div className="flex items-center gap-3 px-4 py-3">
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            disabled={full || !!busy}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-40"
          >
            <ImagePlus size={14} /> Add photos
          </button>
          <input ref={fileInput} type="file" accept="image/*" multiple className="hidden" onChange={(e) => { void add(e.target.files); e.target.value = ''; }} />
          {(busy || !isOnline) && (
            <p className="min-w-0 text-[11px] text-gray-400 dark:text-gray-500">
              {busy ?? "You're offline — photos upload when you're back online."}
            </p>
          )}
        </div>
        {(guesses.length > 0 || needChoice > 0) && (
          <div className="mx-4 mb-3 flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs dark:border-amber-800 dark:bg-amber-950/40">
            <p className="text-amber-900 dark:text-amber-200">
              {guesses.length > 0
                ? `${guesses.length} of your ${guesses.length === 1 ? 'photo has' : 'photos have'} no location. Pin ${guesses.length === 1 ? 'it' : 'them'} roughly, using the city you were in that day?`
                : `${needChoice} of your ${needChoice === 1 ? 'photo has' : 'photos have'} no location.`}
              {needChoice > 0 && ` ${needChoice === 1 ? 'One was' : `${needChoice} were`} taken on a day with more than one city, so open ${needChoice === 1 ? 'it' : 'them'} to choose.`}
            </p>
            {guesses.length > 0 && (
              <button type="button" disabled={placing} onClick={() => void placeByDate(guesses)} className="shrink-0 rounded-lg bg-amber-500 px-3 py-1.5 font-semibold text-white hover:bg-amber-600 disabled:opacity-50">
                {placing ? 'Placing…' : 'Pin them'}
              </button>
            )}
          </div>
        )}
        {error && <p className="px-4 pb-2 text-xs font-medium text-red-600 dark:text-red-400">{error}</p>}

        <div className="px-4 pb-6">
          {photos === null ? (
            <p className="py-4 text-sm text-gray-400">Loading…</p>
          ) : all.length === 0 ? (
            <p className="py-4 text-xs text-gray-400 dark:text-gray-500">No photos yet.</p>
          ) : (
            groups.map((g) => (
              <section key={g.day ?? 'none'} className="mb-4">
                <h3 className="mb-1.5 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-gray-400 dark:text-gray-500">
                  {g.day ? formatDateFull(g.day) : 'No date'}
                </h3>
                <div className="grid grid-cols-3 gap-1.5">
                  {g.photos.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => { setOpen(p.id); if (p.lat != null) setFocus(p); }}
                      className="group relative aspect-square overflow-hidden rounded-lg bg-gray-100 dark:bg-gray-800"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={p.thumbUrl} alt="" loading="lazy" className="h-full w-full object-cover transition-transform group-hover:scale-105" />
                      {p.lat == null && <span className="absolute bottom-1 left-1 rounded bg-black/50 px-1 text-[9px] text-white">no location</span>}
                      {p.pending && <span className="absolute right-1 top-1 rounded bg-amber-500 px-1 text-[9px] font-semibold text-white">waiting</span>}
                    </button>
                  ))}
                </div>
              </section>
            ))
          )}
        </div>

      </div>

        {viewing && (
          <div className="absolute inset-0 z-20 flex flex-col bg-black/95" role="dialog" aria-label="Photo">
            <div className="flex items-center justify-between px-3 py-2 text-white">
              <span className="text-xs text-white/70">
                {viewIdx + 1} / {flat.length}
                {viewing.lat != null && <span className="ml-2 inline-flex items-center gap-1"><MapPin size={11} /> on the map</span>}
              </span>
              <div className="flex items-center gap-1">
                {canShareFiles && (
                  <button onClick={() => void share(viewing)} aria-label="Share photo" className="rounded-lg p-1.5 hover:bg-white/10"><Share2 size={16} /></button>
                )}
                <button onClick={() => void download(viewing)} aria-label="Save photo" className="rounded-lg p-1.5 hover:bg-white/10"><Download size={16} /></button>
                {viewing.mine && !viewing.pending && (
                  <button onClick={() => void remove(viewing)} aria-label="Remove photo" className="rounded-lg p-1.5 hover:bg-white/10"><Trash2 size={16} /></button>
                )}
                <button onClick={() => setOpen(null)} aria-label="Close photo" className="rounded-full bg-white/15 p-2 hover:bg-white/25"><X size={20} /></button>
              </div>
            </div>
            <div
              ref={strip}
              className="relative min-h-0 flex-1 touch-pan-y select-none overflow-hidden"
              onClick={(e) => { if (e.target === e.currentTarget) setOpen(null); }}
              onPointerDown={swipeDown}
              onPointerMove={swipeMove}
              onPointerUp={swipeEnd}
              onPointerCancel={() => { swipe.current = null; setOffset(0); }}
            >
              {[-1, 0, 1].map((rel) => {
                const p = flat[viewIdx + rel];
                if (!p) return null;
                return (
                  <div
                    key={p.id}
                    className="absolute inset-0 flex items-center justify-center"
                    style={{ transform: `translateX(calc(${rel * 100}% + ${rel * GAP + offset}px))`, transition: sliding ? `transform ${SLIDE_MS}ms ease-out` : 'none' }}
                    onClick={(e) => { if (e.target === e.currentTarget) setOpen(null); }}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p.url} alt="" draggable={false} className="max-h-full max-w-full object-contain" />
                  </div>
                );
              })}
              {viewIdx > 0 && <button onClick={() => step(-1)} aria-label="Previous photo" className="absolute left-2 rounded-full bg-black/40 p-2 text-white hover:bg-black/60"><ChevronLeft size={20} /></button>}
              {viewIdx < flat.length - 1 && <button onClick={() => step(1)} aria-label="Next photo" className="absolute right-2 rounded-full bg-black/40 p-2 text-white hover:bg-black/60"><ChevronRight size={20} /></button>}
            </div>
            {(() => {
              const options = candidatesFor(viewing);
              return options.length > 0 ? (
                <div className="flex flex-wrap items-center justify-center gap-2 px-4 pb-2 text-xs text-white/80">
                  <span>No location{options.length > 1 ? ' · which city?' : ''}</span>
                  {options.map((g) => (
                    <button key={g.name} onClick={() => void placeByDate([g])} disabled={placing} className="rounded-full bg-white/15 px-3 py-1 font-semibold text-white hover:bg-white/25 disabled:opacity-50">
                      {placing ? 'Placing…' : `Pin near ${g.name}`}
                    </button>
                  ))}
                </div>
              ) : viewing.approx ? (
                <p className="px-4 pb-1 text-center text-[11px] text-amber-300">Approximate: pinned by the day it was taken</p>
              ) : null;
            })()}
            {viewing.takenAt && <p className="px-4 py-2 text-center text-xs text-white/70">{formatDateFull(viewing.takenAt.slice(0, 10))} · {viewing.takenAt.slice(11, 16)}</p>}
          </div>
        )}
      </div>
    </>
  );
}

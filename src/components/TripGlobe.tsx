'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { geoOrthographic, geoPath, geoDistance, geoCentroid, geoInterpolate, type GeoProjection } from 'd3-geo';
import { Play, Square } from 'lucide-react';
import { feature } from 'topojson-client';
import land110 from 'world-atlas/land-110m.json';

export interface GlobePoint { lat: number; lng: number; name: string }
export interface GlobeTrip {
  id: string;
  name: string;
  color: string;
  past: boolean;
  dates: string;
  passengers: { name: string; me: boolean }[]; // everyone on the trip
  points: GlobePoint[]; // start city, each stop in order, end city
}

const SEAT_COLORS = ['#7fb0ff', '#5fcfea', '#f5a3c7', '#ffd37a', '#a9e5a1', '#c7a6ff', '#ffb38a', '#9fe0d6'];
const MAX_SHOWN = 10;

// Everyone on the trip, riding along: one simple figure per passenger, seated
// in a row at the bottom of the globe while a replay flies.
function Cabin({ passengers }: { passengers: GlobeTrip['passengers'] }) {
  const shown = passengers.slice(0, MAX_SHOWN);
  const extra = passengers.length - shown.length;
  const size = shown.length > 6 ? 24 : 30;
  return (
    <div className="pointer-events-none absolute bottom-2 left-9 right-12 flex flex-col items-center gap-1 rounded-xl bg-[#14286b]/80 px-2 pb-1.5 pt-1.5 text-white shadow-md">
      <div className="flex items-end justify-center gap-1.5">
        {shown.map((p, i) => (
          <div key={i} className="passenger-in flex flex-col items-center" style={{ animationDelay: `${300 + i * 220}ms` }} title={p.me ? `${p.name} (you)` : p.name}>
            <svg viewBox="0 0 24 30" width={size} height={size * 1.25} className="passenger-bob" style={{ animationDelay: `${i * 370}ms` }} aria-hidden>
              <circle cx="12" cy="8" r="5.2" fill={SEAT_COLORS[i % SEAT_COLORS.length]} stroke={p.me ? '#fff' : 'none'} strokeWidth="1.6" />
              <path d="M3 30 C3 20 7 15 12 15 C17 15 21 20 21 30 Z" fill={SEAT_COLORS[i % SEAT_COLORS.length]} stroke={p.me ? '#fff' : 'none'} strokeWidth="1.6" />
            </svg>
            <span className="max-w-[3.2rem] truncate text-[9px] font-medium leading-tight opacity-90">{p.me ? 'You' : p.name.split(' ')[0]}</span>
          </div>
        ))}
        {extra > 0 && <span className="mb-3 text-[10px] font-semibold opacity-90">+{extra}</span>}
      </div>
      <span className="font-mono text-[9px] uppercase tracking-[0.14em] opacity-70">{passengers.length} on board</span>
    </div>
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const LAND = feature(land110 as any, (land110 as any).objects.land);

const lonLat = (p: GlobePoint): [number, number] => [p.lng, p.lat];
const lineOf = (t: GlobeTrip) => ({ type: 'LineString' as const, coordinates: dedupe(t.points).map(lonLat) });
function dedupe(pts: GlobePoint[]): GlobePoint[] {
  return pts.filter((p, i) => i === 0 || p.lat !== pts[i - 1].lat || p.lng !== pts[i - 1].lng);
}

// A replay flies a plane along the trip's route: the line draws behind it, the
// camera follows, and each city's name appears as it's reached.
interface Replay {
  id: string;
  startedAt: number;
  duration: number;
  samples: { pos: [number, number]; u: number }[]; // u = share of the journey, 0..1
  stops: { name: string; pos: [number, number]; u: number }[];
  holdUntil?: number;
}

function buildReplay(t: GlobeTrip, now: number): Replay | null {
  const pts = dedupe(t.points);
  if (pts.length < 2) return null;
  const legs = pts.slice(1).map((p, i) => {
    const a = lonLat(pts[i]); const b = lonLat(p);
    return { a, b, w: Math.max(geoDistance(a, b), 0.08) };
  });
  const total = legs.reduce((n, l) => n + l.w, 0);
  const samples: Replay['samples'] = [{ pos: lonLat(pts[0]), u: 0 }];
  const stops: Replay['stops'] = [{ name: pts[0].name, pos: lonLat(pts[0]), u: 0 }];
  let acc = 0;
  legs.forEach((l, i) => {
    const interp = geoInterpolate(l.a, l.b);
    for (let s = 1; s <= 48; s++) samples.push({ pos: interp(s / 48), u: (acc + (l.w * s) / 48) / total });
    acc += l.w;
    stops.push({ name: pts[i + 1].name, pos: l.b, u: acc / total });
  });
  return { id: t.id, startedAt: now, duration: Math.min(34000, Math.max(10000, legs.length * 5500)), samples, stops };
}

function at(rp: Replay, p: number): { pos: [number, number]; ahead: [number, number]; upTo: [number, number][] } {
  const s = rp.samples;
  let i = 1;
  while (i < s.length - 1 && s[i].u < p) i++;
  const a = s[i - 1]; const b = s[i];
  const f = b.u === a.u ? 1 : Math.min(1, Math.max(0, (p - a.u) / (b.u - a.u)));
  const pos: [number, number] = geoInterpolate(a.pos, b.pos)(f);
  return { pos, ahead: b.pos, upTo: [...s.slice(0, i).map((x) => x.pos), pos] };
}

// Compass heading (degrees clockwise from north) from one point toward another.
function bearingDeg(a: [number, number], b: [number, number]): number {
  const R = Math.PI / 180;
  const p1 = a[1] * R; const p2 = b[1] * R; const dl = (b[0] - a[0]) * R;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return (Math.atan2(y, x) / R + 360) % 360;
}

// A drag-to-spin globe of every trip, drawn on a canvas with no 3D library.
export default function TripGlobe({ trips }: { trips: GlobeTrip[] }) {
  const router = useRouter();
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState<string | null>(null);
  const hoverRef = useRef<string | null>(null);
  const tripsRef = useRef(trips);
  const view = useRef({ rot: [-10, -25] as [number, number], scale: 1, target: null as [number, number] | null, spinning: true, dragging: false, scaleTarget: null as number | null, beforeReplay: 1, lastDragAt: -Infinity });
  const projRef = useRef<GeoProjection | null>(null);
  const sizeRef = useRef(0);
  const replay = useRef<Replay | null>(null);
  const [replaying, setReplaying] = useState<string | null>(null);
  const reduceMotion = useRef(false);

  const stopReplay = () => {
    view.current.scaleTarget = view.current.beforeReplay; // zoom back out
    replay.current = null;
    setReplaying(null);
    view.current.spinning = !reduceMotion.current;
  };
  const startReplay = (t: GlobeTrip) => {
    const rp = buildReplay(t, -1);
    if (!rp) return;
    replay.current = rp;
    view.current.target = null;
    view.current.spinning = false;
    view.current.beforeReplay = view.current.scale;
    view.current.scaleTarget = null; // the flight camera sets its own zoom
    setReplaying(t.id);
    setHoverBoth(t.id);
  };

  const setHoverBoth = (id: string | null) => {
    hoverRef.current = id;
    setHover(id);
  };

  // Rotate to centre a trip.
  const focus = (t: GlobeTrip) => {
    const c = geoCentroid({ type: 'LineString', coordinates: dedupe(t.points).map(lonLat) });
    view.current.target = [-c[0], -c[1]];
    view.current.spinning = false;
  };

  useEffect(() => { tripsRef.current = trips; }, [trips]);

  useEffect(() => {
    const el = canvas.current;
    const box = wrap.current;
    if (!el || !box) return;
    const ctx = el.getContext('2d');
    if (!ctx) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    reduceMotion.current = reduce;
    if (reduce) view.current.spinning = false;
    let raf = 0;
    let visible = true;
    // Flight camera: looks down from behind the plane with its heading at the
    // top of the screen. `camMix` fades it in and out (0 = normal globe view).
    let heading = 0;
    let bank = 0;
    let headingInit = false;
    let camMix = 0;
    let wasReplaying = false;
    let lastRot: [number, number] = [view.current.rot[0], view.current.rot[1]];

    const resize = () => {
      const w = box.clientWidth;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      sizeRef.current = w;
      el.width = w * dpr;
      el.height = w * dpr;
      el.style.height = `${w}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(box);
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; });
    io.observe(box);

    const draw = () => {
      raf = requestAnimationFrame(draw);
      if (!visible) return;
      const v = view.current;
      // ease the zoom toward its target (back out after a replay)
      if (v.scaleTarget != null) {
        v.scale += (v.scaleTarget - v.scale) * 0.05;
        if (Math.abs(v.scaleTarget - v.scale) < 0.005) { v.scale = v.scaleTarget; v.scaleTarget = null; }
      }
      const rp = replay.current;
      let flight: ReturnType<typeof at> | null = null;
      let progress = 0;
      let planeRot: [number, number] | null = null;
      if (!rp && wasReplaying) { v.rot = [lastRot[0], lastRot[1]]; wasReplaying = false; }
      if (rp) {
        wasReplaying = true;
        if (rp.startedAt < 0) { rp.startedAt = performance.now(); headingInit = false; } // clock starts on the first frame
        const elapsed = performance.now() - rp.startedAt;
        progress = reduce ? 1 : Math.min(1, elapsed / rp.duration);
        flight = at(rp, progress);
        // Heading: where the route goes next, smoothed so turns feel like banking.
        const ahead = at(rp, Math.min(1, progress + 0.004)).pos;
        const want = geoDistance(flight.pos, ahead) > 1e-5 ? bearingDeg(flight.pos, ahead) : heading;
        if (!headingInit) { heading = want; headingInit = true; }
        const dh = ((want - heading + 540) % 360) - 180;
        heading = (heading + dh * 0.05 + 360) % 360;
        bank = bank * 0.93 + Math.max(-28, Math.min(28, dh * 1.4)) * 0.07;
        planeRot = [-flight.pos[0], -flight.pos[1]];
        // Zoom: low and close at the cities, climbing between them.
        let alt = 0;
        for (let i = 0; i < rp.stops.length - 1; i++) {
          const s0 = rp.stops[i].u; const s1 = rp.stops[i + 1].u;
          if (progress >= s0 && progress <= s1 && s1 > s0) { alt = Math.sin(Math.PI * ((progress - s0) / (s1 - s0))); break; }
        }
        const zoom = 2.1 - 0.8 * alt;
        v.scale += (zoom - v.scale) * 0.04;
        if (progress >= 1) {
          rp.holdUntil ??= performance.now() + 2400;
          if (performance.now() > rp.holdUntil) { replay.current = null; setReplaying(null); v.spinning = !reduce; v.scaleTarget = v.beforeReplay; }
        }
      } else if (v.target) {
        v.rot = [v.rot[0] + (v.target[0] - v.rot[0]) * 0.05, v.rot[1] + (v.target[1] - v.rot[1]) * 0.05];
        if (Math.abs(v.target[0] - v.rot[0]) < 0.05 && Math.abs(v.target[1] - v.rot[1]) < 0.05) v.target = null;
      } else if (v.spinning && !v.dragging) {
        v.rot = [v.rot[0] + 0.05, v.rot[1]];
      }
      camMix += ((rp ? 1 : 0) - camMix) * 0.05;
      if (camMix < 0.002) camMix = 0;
      const mix = camMix * camMix * (3 - 2 * camMix);
      let rot: [number, number] = v.rot;
      if (planeRot) {
        const dx = ((planeRot[0] - v.rot[0] + 540) % 360) - 180;
        rot = [v.rot[0] + dx * mix, v.rot[1] + (planeRot[1] - v.rot[1]) * mix];
      }
      lastRot = rot;
      const w = sizeRef.current;
      const r = (w / 2) * 0.92 * v.scale;
      const cx = w / 2;
      const cy = w / 2 + (w * 0.68 - w / 2) * mix; // the plane sits low, so you see ahead of it
      const proj = geoOrthographic().translate([cx, cy]).scale(r).rotate([rot[0], rot[1], heading * mix]).clipAngle(90);
      projRef.current = proj;
      const path = geoPath(proj, ctx);
      ctx.clearRect(0, 0, w, w);

      // sky behind the globe while flying
      if (mix > 0.01) {
        ctx.save();
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(0, 0, w, w, 14); else ctx.rect(0, 0, w, w);
        ctx.clip();
        const sky = ctx.createLinearGradient(0, 0, 0, w);
        sky.addColorStop(0, '#6f9fe6');
        sky.addColorStop(0.55, '#c4daf6');
        sky.addColorStop(1, '#eef5fe');
        ctx.globalAlpha = mix; ctx.fillStyle = sky; ctx.fillRect(0, 0, w, w);
        ctx.restore();
      }

      // soft atmosphere glow just outside the globe
      const halo = ctx.createRadialGradient(cx, cy, r * 0.98, cx, cy, r * 1.09);
      halo.addColorStop(0, 'rgba(90,140,230,0.14)');
      halo.addColorStop(1, 'rgba(90,140,230,0)');
      ctx.beginPath(); ctx.arc(cx, cy, r * 1.09, 0, Math.PI * 2); ctx.fillStyle = halo; ctx.fill();

      // ocean, lit from the upper left
      const g = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.05, cx, cy, r);
      g.addColorStop(0, '#f2f8ff');
      g.addColorStop(1, '#cfe0f4');
      ctx.beginPath(); path({ type: 'Sphere' }); ctx.fillStyle = g; ctx.fill();
      ctx.beginPath(); path(LAND as never); ctx.fillStyle = '#b4c3d6'; ctx.fill();
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 0.5; ctx.stroke();

      // shading over ocean and land: darker toward the edge, a soft highlight
      // up-left, so the sphere reads as round
      const shade = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.35, r * 0.2, cx, cy, r);
      shade.addColorStop(0, 'rgba(20,50,110,0)');
      shade.addColorStop(0.6, 'rgba(20,50,110,0.03)');
      shade.addColorStop(1, 'rgba(20,50,110,0.16)');
      ctx.beginPath(); path({ type: 'Sphere' }); ctx.fillStyle = shade; ctx.fill();
      const shine = ctx.createRadialGradient(cx - r * 0.4, cy - r * 0.45, 0, cx - r * 0.4, cy - r * 0.45, r * 0.55);
      shine.addColorStop(0, 'rgba(255,255,255,0.18)');
      shine.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.beginPath(); path({ type: 'Sphere' }); ctx.fillStyle = shine; ctx.fill();

      const active = hoverRef.current;
      const list = tripsRef.current;
      const ordered = [...list].sort((a, b) => Number(b.id === active) - Number(a.id === active)).reverse();
      for (const t of ordered) {
        const on = t.id === active;
        const dim = active && !on;
        ctx.globalAlpha = dim ? 0.18 : t.past && !on ? 0.5 : 1;
        const replayingThis = !!rp && rp.id === t.id;
        ctx.beginPath();
        if (replayingThis && flight) {
          // faint full route, bright part already flown
          path(lineOf(t)); ctx.strokeStyle = t.color; ctx.globalAlpha = 0.25; ctx.lineWidth = 2; ctx.stroke();
          ctx.globalAlpha = 1; ctx.beginPath();
          path({ type: 'LineString', coordinates: flight.upTo });
          ctx.strokeStyle = t.color; ctx.lineWidth = 3.6; ctx.lineCap = 'round'; ctx.stroke();
        } else {
          path(lineOf(t));
          ctx.strokeStyle = t.color; ctx.lineWidth = on ? 3.2 : 2; ctx.lineCap = 'round'; ctx.stroke();
        }
        const reached = (p: GlobePoint) => replayingThis && rp!.stops.some((s) => s.name === p.name && s.pos[0] === p.lng && s.pos[1] === p.lat && s.u <= progress);
        for (const p of dedupe(t.points)) {
          const xy = proj(lonLat(p));
          if (!xy || geoDistance(lonLat(p), [-rot[0], -rot[1]]) > Math.PI / 2) continue;
          ctx.beginPath(); ctx.arc(xy[0], xy[1], on ? 4.5 : 3.2, 0, Math.PI * 2);
          ctx.fillStyle = '#fff'; ctx.fill();
          ctx.lineWidth = 2; ctx.strokeStyle = t.color; ctx.stroke();
          if (on && (!replayingThis || reached(p))) {
            ctx.font = '600 11px Inter, system-ui, sans-serif';
            ctx.fillStyle = '#1f2937'; ctx.textAlign = 'center';
            ctx.fillText(p.name, xy[0], xy[1] - 9);
          }
        }
        ctx.globalAlpha = 1;
      }
      // the plane, seen from behind and above (nose to the top of the screen)
      if (rp && flight && geoDistance(flight.pos, [-rot[0], -rot[1]]) < Math.PI / 2) {
        const a = proj(flight.pos); const b = proj(flight.ahead);
        if (a && b) {
          const ang = Math.hypot(b[0] - a[0], b[1] - a[1]) > 0.01 ? Math.atan2(b[1] - a[1], b[0] - a[0]) : -Math.PI / 2;
          const k = 1 + 1.0 * mix;
          ctx.save(); ctx.translate(a[0], a[1]); ctx.rotate(ang); ctx.scale(k, k * Math.cos((bank * Math.PI) / 180));
          ctx.shadowColor = 'rgba(20,40,90,0.35)'; ctx.shadowBlur = 10 * mix; ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 12 * mix;
          ctx.fillStyle = '#fff'; ctx.strokeStyle = '#dc2626'; ctx.lineWidth = 1.5 / k;
          ctx.beginPath();
          ctx.moveTo(11, 0); ctx.lineTo(-3, -3); ctx.lineTo(-4, -10); ctx.lineTo(-7, -10); ctx.lineTo(-6, -2.5); ctx.lineTo(-10, -1.8); ctx.lineTo(-11, -4); ctx.lineTo(-13, -4); ctx.lineTo(-13, 4); ctx.lineTo(-11, 4); ctx.lineTo(-10, 1.8); ctx.lineTo(-6, 2.5); ctx.lineTo(-7, 10); ctx.lineTo(-4, 10); ctx.lineTo(-3, 3);
          ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
        }
      }
      // where we're heading
      if (rp && mix > 0.6) {
        const next = rp.stops.find((st) => st.u > progress + 1e-6);
        ctx.save();
        ctx.globalAlpha = Math.min(1, (mix - 0.6) / 0.4);
        ctx.font = '600 13px Inter, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.shadowColor = 'rgba(15,30,70,0.5)'; ctx.shadowBlur = 6;
        ctx.fillStyle = '#fff';
        ctx.fillText(next ? `Heading to ${next.name}` : `Arrived in ${rp.stops[rp.stops.length - 1].name}`, w / 2, 26);
        ctx.restore();
      }
      // edge shading
      ctx.beginPath(); path({ type: 'Sphere' }); ctx.strokeStyle = 'rgba(37,87,214,0.25)'; ctx.lineWidth = 1; ctx.stroke();
    };
    raf = requestAnimationFrame(draw);

    // Which trip is under the pointer? Compare against points along each arc.
    const tripAt = (x: number, y: number): string | null => {
      const proj = projRef.current;
      if (!proj) return null;
      const centre: [number, number] = [-view.current.rot[0], -view.current.rot[1]];
      let best: { id: string; d: number } | null = null;
      for (const t of tripsRef.current) {
        const pts = dedupe(t.points);
        for (let i = 0; i < pts.length; i++) {
          const a = lonLat(pts[i]);
          const b = lonLat(pts[Math.min(i + 1, pts.length - 1)]);
          for (let s = 0; s <= 20; s++) {
            const f = s / 20;
            // interpolate along the straight lon/lat line; good enough for hit-testing
            const p: [number, number] = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
            if (geoDistance(p, centre) > Math.PI / 2) continue;
            const xy = proj(p);
            if (!xy) continue;
            const d = Math.hypot(xy[0] - x, xy[1] - y);
            if (d < 12 && (!best || d < best.d)) best = { id: t.id, d };
          }
        }
      }
      return best?.id ?? null;
    };

    // Pointer handling: one finger/mouse spins the globe, two fingers pinch to zoom.
    const pointers = new Map<number, [number, number]>();
    let last: [number, number] | null = null;
    let moved = 0;
    let pinch: { dist: number; scale: number } | null = null;
    let pinched = false;
    const pos = (e: PointerEvent): [number, number] => {
      const r = el.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    const pinchDist = () => {
      const [a, b] = [...pointers.values()];
      return Math.hypot(a[0] - b[0], a[1] - b[1]);
    };
    // Drop out of a replay. After a replay the globe zooms back out, unless
    // the person is zooming themselves.
    const endReplay = (zoomBack: boolean) => {
      if (!replay.current) return;
      replay.current = null;
      setReplaying(null);
      view.current.scaleTarget = zoomBack ? view.current.beforeReplay : null;
    };
    const down = (e: PointerEvent) => {
      el.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, pos(e));
      view.current.target = null;
      if (pointers.size === 1) {
        last = pos(e); moved = 0; pinched = false;
        view.current.dragging = true;
        if (!replay.current) view.current.scaleTarget = null;
      } else if (pointers.size === 2) {
        pinch = { dist: pinchDist() || 1, scale: view.current.scale };
        pinched = true;
        view.current.dragging = false;
        view.current.scaleTarget = null;
        endReplay(false);
      }
    };
    const move = (e: PointerEvent) => {
      const p = pos(e);
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, p);
      if (pinch && pointers.size >= 2) {
        view.current.scale = Math.max(0.8, Math.min(3, pinch.scale * (pinchDist() / pinch.dist)));
        return;
      }
      if (last && view.current.dragging) {
        const k = 0.35 / view.current.scale;
        const dx = p[0] - last[0]; const dy = p[1] - last[1];
        moved += Math.abs(dx) + Math.abs(dy);
        view.current.lastDragAt = e.timeStamp;
        if (moved > 6) endReplay(true);
        view.current.rot = [view.current.rot[0] + dx * k, Math.max(-80, Math.min(80, view.current.rot[1] - dy * k))];
        last = p;
      } else if (e.pointerType === 'mouse') {
        const id = tripAt(p[0], p[1]);
        if (id !== hoverRef.current) setHoverBoth(id);
        el.style.cursor = id ? 'pointer' : 'grab';
      }
    };
    const release = (e: PointerEvent, click: boolean) => {
      if (moved > 5) view.current.lastDragAt = e.timeStamp;
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      if (pointers.size === 1) {
        // one finger left after a pinch: carry on spinning from where it is, no jump
        last = [...pointers.values()][0]; view.current.dragging = true; moved = 99;
        return;
      }
      view.current.dragging = false; last = null;
      if (click && !pinched && moved < 5) {
        const p = pos(e);
        const id = tripAt(p[0], p[1]);
        if (id) router.push(`/trips/${id}`);
      }
    };
    const up = (e: PointerEvent) => release(e, true);
    const cancel = (e: PointerEvent) => release(e, false); // e.g. the browser took the gesture to scroll the page
    // Two-finger scrolling must keep scrolling the page. A trackpad pinch
    // arrives as a wheel event with ctrlKey set (and Ctrl+scroll does the same
    // with a mouse), so only those zoom the globe.
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      view.current.scaleTarget = null;
      view.current.scale = Math.max(0.8, Math.min(3, view.current.scale * Math.exp(-e.deltaY * 0.01)));
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', cancel);
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      cancelAnimationFrame(raf); ro.disconnect(); io.disconnect();
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', cancel);
      el.removeEventListener('wheel', wheel);
    };
  }, [router]);

  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-800 dark:bg-gray-900">
      <div className="grid items-center gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,16rem)]">
        <div ref={wrap} className="relative mx-auto w-full max-w-[26rem]">
          <div className="absolute bottom-1 right-1 flex flex-col overflow-hidden rounded-lg border border-gray-200 bg-white/90 text-gray-600 shadow-sm">
            <button type="button" aria-label="Zoom in" onClick={() => { view.current.scaleTarget = Math.min(3, view.current.scale * 1.3); }} className="px-2 py-0.5 text-base leading-none hover:bg-gray-100">+</button>
            <button type="button" aria-label="Zoom out" onClick={() => { view.current.scaleTarget = Math.max(0.8, view.current.scale / 1.3); }} className="border-t border-gray-200 px-2 py-0.5 text-base leading-none hover:bg-gray-100">−</button>
          </div>
          {replaying && (() => {
            const t = trips.find((x) => x.id === replaying);
            return t && t.passengers.length > 0 ? <Cabin key={t.id} passengers={t.passengers} /> : null;
          })()}
          <canvas
            ref={canvas}
            className="block w-full cursor-grab touch-none select-none"
            role="img"
            aria-label="Globe showing the routes of your trips. Drag to rotate, pinch or use the zoom buttons to zoom, click a route to open it."
            onPointerLeave={() => { if (!view.current.dragging && !replay.current) { setHoverBoth(null); view.current.spinning = !reduceMotion.current; } }}
          />
        </div>
        <ul className="space-y-1">
          {trips.map((t) => (
            <li key={t.id}>
              {/* One highlighted row holds both the trip and its replay button, so moving
                  between them never counts as leaving the row (and the globe doesn't spin off). */}
              <div
                onMouseEnter={(e) => {
                  // Passing over the list while (or just after) spinning the globe by hand
                  // must not yank it away from where the cursor put it.
                  if (view.current.dragging || e.timeStamp - view.current.lastDragAt < 1500) return;
                  setHoverBoth(t.id); focus(t);
                }}
                onMouseLeave={() => { if (replay.current) return; setHoverBoth(null); view.current.spinning = !reduceMotion.current; }}
                className={['flex items-center gap-1 rounded-lg pr-1.5 transition-colors', hover === t.id ? 'bg-gray-100 dark:bg-gray-800' : 'hover:bg-gray-50 dark:hover:bg-gray-800/60'].join(' ')}
              >
              <button
                type="button"
                onFocus={() => { setHoverBoth(t.id); focus(t); }}
                onBlur={() => setHoverBoth(null)}
                onClick={() => router.push(`/trips/${t.id}`)}
                className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 py-1.5 text-left"
              >
                <span className="h-2.5 w-6 shrink-0 rounded-full" style={{ background: t.color, opacity: t.past ? 0.5 : 1 }} />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-gray-900 dark:text-gray-100">{t.name}</span>
                  <span className="block font-mono text-[10px] uppercase tracking-wider text-gray-400">{t.dates}</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => (replaying === t.id ? stopReplay() : startReplay(t))}
                disabled={dedupe(t.points).length < 2}
                aria-label={replaying === t.id ? `Stop replay of ${t.name}` : `Replay ${t.name}`}
                title={replaying === t.id ? 'Stop' : 'Replay this trip'}
                className="shrink-0 rounded-full border border-gray-200 p-1.5 text-blue-700 transition-colors hover:bg-blue-50 disabled:opacity-30 dark:border-gray-700"
              >
                {replaying === t.id ? <Square size={12} fill="currentColor" /> : <Play size={12} fill="currentColor" />}
              </button>
              </div>
            </li>
          ))}
        </ul>
      </div>
      <p className="mt-2 text-center font-mono text-[10px] uppercase tracking-[0.14em] text-gray-400">Drag to spin · pinch or +/− to zoom · click a route to open · ▶ replays a trip</p>
    </div>
  );
}

'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { geoOrthographic, geoPath, geoGraticule10, geoDistance, geoCentroid, type GeoProjection } from 'd3-geo';
import { feature } from 'topojson-client';
import land110 from 'world-atlas/land-110m.json';

export interface GlobePoint { lat: number; lng: number; name: string }
export interface GlobeTrip {
  id: string;
  name: string;
  color: string;
  past: boolean;
  dates: string;
  points: GlobePoint[]; // start city, each stop in order, end city
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const LAND = feature(land110 as any, (land110 as any).objects.land);

const lonLat = (p: GlobePoint): [number, number] => [p.lng, p.lat];
const lineOf = (t: GlobeTrip) => ({ type: 'LineString' as const, coordinates: dedupe(t.points).map(lonLat) });
function dedupe(pts: GlobePoint[]): GlobePoint[] {
  return pts.filter((p, i) => i === 0 || p.lat !== pts[i - 1].lat || p.lng !== pts[i - 1].lng);
}

// A drag-to-spin globe of every trip, drawn on a canvas with no 3D library.
export default function TripGlobe({ trips }: { trips: GlobeTrip[] }) {
  const router = useRouter();
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState<string | null>(null);
  const hoverRef = useRef<string | null>(null);
  const tripsRef = useRef(trips);
  const view = useRef({ rot: [-10, -25] as [number, number], scale: 1, target: null as [number, number] | null, spinning: true, dragging: false });
  const projRef = useRef<GeoProjection | null>(null);
  const sizeRef = useRef(0);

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
    if (reduce) view.current.spinning = false;
    let raf = 0;
    let visible = true;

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
      if (v.target) {
        v.rot = [v.rot[0] + (v.target[0] - v.rot[0]) * 0.08, v.rot[1] + (v.target[1] - v.rot[1]) * 0.08];
        if (Math.abs(v.target[0] - v.rot[0]) < 0.05 && Math.abs(v.target[1] - v.rot[1]) < 0.05) v.target = null;
      } else if (v.spinning && !v.dragging) {
        v.rot = [v.rot[0] + 0.12, v.rot[1]];
      }
      const w = sizeRef.current;
      const r = (w / 2) * 0.92 * v.scale;
      const proj = geoOrthographic().translate([w / 2, w / 2]).scale(r).rotate([v.rot[0], v.rot[1]]).clipAngle(90);
      projRef.current = proj;
      const path = geoPath(proj, ctx);
      ctx.clearRect(0, 0, w, w);

      // ocean
      const g = ctx.createRadialGradient(w / 2 - r * 0.3, w / 2 - r * 0.3, r * 0.1, w / 2, w / 2, r);
      g.addColorStop(0, '#f4f9ff');
      g.addColorStop(1, '#d6e6f7');
      ctx.beginPath(); path({ type: 'Sphere' }); ctx.fillStyle = g; ctx.fill();
      ctx.beginPath(); path(geoGraticule10()); ctx.strokeStyle = 'rgba(37,87,214,0.10)'; ctx.lineWidth = 0.6; ctx.stroke();
      ctx.beginPath(); path(LAND as never); ctx.fillStyle = '#b9c7d8'; ctx.fill();
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 0.5; ctx.stroke();

      const active = hoverRef.current;
      const list = tripsRef.current;
      const ordered = [...list].sort((a, b) => Number(b.id === active) - Number(a.id === active)).reverse();
      for (const t of ordered) {
        const on = t.id === active;
        const dim = active && !on;
        ctx.globalAlpha = dim ? 0.18 : t.past && !on ? 0.5 : 1;
        ctx.beginPath(); path(lineOf(t));
        ctx.strokeStyle = t.color; ctx.lineWidth = on ? 3.2 : 2; ctx.lineCap = 'round'; ctx.stroke();
        for (const p of dedupe(t.points)) {
          const xy = proj(lonLat(p));
          if (!xy || geoDistance(lonLat(p), [-v.rot[0], -v.rot[1]]) > Math.PI / 2) continue;
          ctx.beginPath(); ctx.arc(xy[0], xy[1], on ? 4.5 : 3.2, 0, Math.PI * 2);
          ctx.fillStyle = '#fff'; ctx.fill();
          ctx.lineWidth = 2; ctx.strokeStyle = t.color; ctx.stroke();
          if (on) {
            ctx.font = '600 11px Inter, system-ui, sans-serif';
            ctx.fillStyle = '#1f2937'; ctx.textAlign = 'center';
            ctx.fillText(p.name, xy[0], xy[1] - 9);
          }
        }
        ctx.globalAlpha = 1;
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

    let last: [number, number] | null = null;
    let moved = 0;
    const pos = (e: PointerEvent): [number, number] => {
      const r = el.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    const down = (e: PointerEvent) => {
      el.setPointerCapture(e.pointerId);
      last = pos(e); moved = 0;
      view.current.dragging = true; view.current.target = null;
    };
    const move = (e: PointerEvent) => {
      const p = pos(e);
      if (last && view.current.dragging) {
        const k = 0.35 / view.current.scale;
        const dx = p[0] - last[0]; const dy = p[1] - last[1];
        moved += Math.abs(dx) + Math.abs(dy);
        view.current.rot = [view.current.rot[0] + dx * k, Math.max(-80, Math.min(80, view.current.rot[1] - dy * k))];
        last = p;
      } else {
        const id = tripAt(p[0], p[1]);
        if (id !== hoverRef.current) setHoverBoth(id);
        el.style.cursor = id ? 'pointer' : 'grab';
      }
    };
    const up = (e: PointerEvent) => {
      view.current.dragging = false; last = null;
      if (moved < 5) {
        const p = pos(e);
        const id = tripAt(p[0], p[1]);
        if (id) router.push(`/trips/${id}`);
      }
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      view.current.scale = Math.max(0.8, Math.min(3, view.current.scale * (e.deltaY < 0 ? 1.1 : 0.9)));
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      cancelAnimationFrame(raf); ro.disconnect(); io.disconnect();
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('wheel', wheel);
    };
  }, [router]);

  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-800 dark:bg-gray-900">
      <div className="grid items-center gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,16rem)]">
        <div ref={wrap} className="mx-auto w-full max-w-[26rem]">
          <canvas
            ref={canvas}
            className="block w-full cursor-grab touch-none select-none"
            role="img"
            aria-label="Globe showing the routes of your trips. Drag to rotate, scroll to zoom, click a route to open it."
            onPointerLeave={() => { if (!view.current.dragging) { setHoverBoth(null); view.current.spinning = true; } }}
          />
        </div>
        <ul className="space-y-1">
          {trips.map((t) => (
            <li key={t.id}>
              <button
                type="button"
                onMouseEnter={() => { setHoverBoth(t.id); focus(t); }}
                onMouseLeave={() => { setHoverBoth(null); view.current.spinning = true; }}
                onFocus={() => { setHoverBoth(t.id); focus(t); }}
                onBlur={() => setHoverBoth(null)}
                onClick={() => router.push(`/trips/${t.id}`)}
                className={['flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors', hover === t.id ? 'bg-gray-100 dark:bg-gray-800' : 'hover:bg-gray-50 dark:hover:bg-gray-800/60'].join(' ')}
              >
                <span className="h-2.5 w-6 shrink-0 rounded-full" style={{ background: t.color, opacity: t.past ? 0.5 : 1 }} />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-gray-900 dark:text-gray-100">{t.name}</span>
                  <span className="block font-mono text-[10px] uppercase tracking-wider text-gray-400">{t.dates}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <p className="mt-2 text-center font-mono text-[10px] uppercase tracking-[0.14em] text-gray-400">Drag to spin · scroll to zoom · click a route to open</p>
    </div>
  );
}

'use client';

import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { Photo } from '@/lib/photos';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

// Photos taken at (nearly) the same spot share one pin.
function spots(photos: Photo[]): { lat: number; lng: number; photos: Photo[] }[] {
  const map = new Map<string, { lat: number; lng: number; photos: Photo[] }>();
  for (const p of photos) {
    if (p.lat == null || p.lng == null) continue;
    const key = `${p.lat.toFixed(3)},${p.lng.toFixed(3)}`;
    const cur = map.get(key);
    if (cur) cur.photos.push(p);
    else map.set(key, { lat: p.lat, lng: p.lng, photos: [p] });
  }
  return [...map.values()];
}

// Loaded only on the client (next/dynamic, ssr: false) — Leaflet needs `window`.
export default function MemoryMap({
  photos,
  fallbackCenter,
  focus,
  onOpen,
}: {
  photos: Photo[];
  fallbackCenter: { lat: number; lng: number };
  focus: Photo | null;
  onOpen: (photo: Photo) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const openRef = useRef(onOpen);
  useEffect(() => { openRef.current = onOpen; });
  const fitted = useRef(false);

  useEffect(() => {
    if (!box.current || mapRef.current) return;
    const map = L.map(box.current, { zoomControl: true }).setView([fallbackCenter.lat, fallbackCenter.lng], 5);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
      maxZoom: 19,
      crossOrigin: true,
    }).addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    const t = setTimeout(() => map.invalidateSize(), 80);
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(box.current);
    return () => {
      clearTimeout(t);
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();
    const pts: L.LatLngExpression[] = [];
    for (const spot of spots(photos)) {
      const top = spot.photos[spot.photos.length - 1];
      const badge = spot.photos.length > 1
        ? `<span style="position:absolute;top:-6px;right:-6px;background:#dc2626;color:#fff;border-radius:9999px;font:700 10px Inter,system-ui,sans-serif;min-width:18px;height:18px;display:flex;align-items:center;justify-content:center;border:2px solid #fff;">${spot.photos.length}</span>`
        : '';
      const approx = spot.photos.every((p) => p.approx);
      L.marker([spot.lat, spot.lng], {
        icon: L.divIcon({
          className: '',
          html: `<div style="position:relative;width:46px;height:46px;border-radius:10px;border:3px ${approx ? 'dashed #f59e0b' : 'solid #fff'};box-shadow:0 2px 8px rgba(0,0,0,.4);background:#cbd5e1 url('${esc(top.thumbUrl)}') center/cover;">${badge}</div>`,
          iconSize: [46, 46],
          iconAnchor: [23, 23],
        }),
      })
        .on('click', () => openRef.current(top))
        .addTo(layer);
      pts.push([spot.lat, spot.lng]);
    }
    if (pts.length > 0 && !fitted.current) {
      map.fitBounds(L.latLngBounds(pts), { padding: [40, 40], maxZoom: 14 });
      fitted.current = true;
    }
  }, [photos]);

  useEffect(() => {
    const map = mapRef.current;
    if (map && focus && focus.lat != null && focus.lng != null) map.flyTo([focus.lat, focus.lng], Math.max(map.getZoom(), 13), { duration: 0.8 });
  }, [focus]);

  return <div ref={box} className="h-full w-full" />;
}

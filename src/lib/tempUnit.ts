'use client';

import { useSyncExternalStore } from 'react';

// Temperatures are stored and fetched in °F; this only changes how they're shown.
// The choice is remembered on this device.
export type TempUnit = 'F' | 'C';

const KEY = 'trip-planner:temp-unit';
const EVENT = 'temp-unit-change';

export function getTempUnit(): TempUnit {
  try {
    return localStorage.getItem(KEY) === 'C' ? 'C' : 'F';
  } catch {
    return 'F';
  }
}

export function setTempUnit(unit: TempUnit) {
  try {
    localStorage.setItem(KEY, unit);
  } catch {}
  window.dispatchEvent(new Event(EVENT));
}

const subscribe = (cb: () => void) => {
  window.addEventListener(EVENT, cb);
  window.addEventListener('storage', cb);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener('storage', cb);
  };
};

export function useTempUnit(): TempUnit {
  return useSyncExternalStore(subscribe, getTempUnit, () => 'F');
}

export const toUnit = (f: number, unit: TempUnit) => (unit === 'C' ? Math.round(((f - 32) * 5) / 9) : f);

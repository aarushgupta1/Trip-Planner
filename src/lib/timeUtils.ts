import { Attraction } from './types';

export const PIXELS_PER_HOUR = 64;
export const PIXELS_PER_MINUTE = PIXELS_PER_HOUR / 60;
// Height of the strip above and below each day's time grid where the lodging
// you wake up at (very start) and go to sleep at (very end) is shown.
export const LODGING_BAR_PX = 26;
export const GRID_START_HOUR = 0; // midnight (24-hour calendar; the label is left blank)
export const GRID_END_HOUR = 24; // midnight again
export const SLOT_MINUTES = 30;
export const DAYS_PER_PAGE = 4;
export const DEFAULT_DURATION_MINUTES = 60;

export const DAY_HEADER_HEIGHT = 52; // px
export const ANYTIME_ZONE_HEIGHT = 52; // px

export function timeToMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

export function minutesToTime(totalMinutes: number): string {
  const clamped = Math.max(GRID_START_HOUR * 60, Math.min(totalMinutes, (GRID_END_HOUR - 1) * 60 + 59));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function getEventTop(startTime: string): number {
  const startMinutes = timeToMinutes(startTime);
  return Math.max(0, startMinutes - GRID_START_HOUR * 60) * PIXELS_PER_MINUTE;
}

export function getEventHeight(startTime: string, endTime: string | null): number {
  const startMinutes = timeToMinutes(startTime);
  const endMinutes = endTime
    ? Math.min(timeToMinutes(endTime), GRID_END_HOUR * 60)
    : Math.min(startMinutes + DEFAULT_DURATION_MINUTES, GRID_END_HOUR * 60);
  return Math.max(endMinutes - startMinutes, 15) * PIXELS_PER_MINUTE;
}

export function getDuration(startTime: string, endTime: string | null): number {
  if (!endTime) return DEFAULT_DURATION_MINUTES;
  return Math.max(timeToMinutes(endTime) - timeToMinutes(startTime), 15);
}

export function formatHour(hour: number): string {
  const ampm = hour >= 12 ? 'pm' : 'am';
  const h12 = hour % 12 || 12;
  return `${h12}${ampm}`;
}

export function findTimeConflict(
  attractions: Attraction[],
  date: string,
  startTime: string,
  endTime: string | null,
  excludeId?: string
): Attraction | null {
  const newStart = timeToMinutes(startTime);
  const newEnd = endTime ? timeToMinutes(endTime) : newStart + DEFAULT_DURATION_MINUTES;
  return attractions.find((a) => {
    if (a.id === excludeId) return false;
    if (a.scheduled_date !== date) return false;
    if (!a.start_time) return false;
    const aStart = timeToMinutes(a.start_time);
    const aEnd = a.end_time ? timeToMinutes(a.end_time) : aStart + DEFAULT_DURATION_MINUTES;
    return newStart < aEnd && newEnd > aStart;
  }) ?? null;
}

// Parses flexible manual time entry (e.g. "930a", "9:30 pm", "21:30", "14")
// into a 24-hour "HH:MM" string, or null if it can't be understood as a time.
export function parseTimeInput(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;

  const meridiemMatch = trimmed.match(/^(.*?)\s*(am|pm|a|p)\.?$/);
  const meridiem = meridiemMatch ? meridiemMatch[2] : null;
  const body = (meridiemMatch ? meridiemMatch[1] : trimmed).trim();

  let hour: number;
  let minute: number;

  const colonMatch = body.match(/^(\d{1,2})[:.](\d{1,2})$/);
  if (colonMatch) {
    hour = Number(colonMatch[1]);
    minute = Number(colonMatch[2]);
  } else if (/^\d{1,2}$/.test(body)) {
    hour = Number(body);
    minute = 0;
  } else if (/^\d{3}$/.test(body)) {
    hour = Number(body.slice(0, 1));
    minute = Number(body.slice(1));
  } else if (/^\d{4}$/.test(body)) {
    hour = Number(body.slice(0, 2));
    minute = Number(body.slice(2));
  } else {
    return null;
  }

  if (minute > 59) return null;

  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    const isPM = meridiem.startsWith('p');
    hour = hour % 12;
    if (isPM) hour += 12;
  } else if (hour > 23) {
    return null;
  }

  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

export function generateTimeSlots(date: string): Array<{ id: string; top: number }> {
  const slots: Array<{ id: string; top: number }> = [];
  for (let hour = GRID_START_HOUR; hour < GRID_END_HOUR; hour++) {
    for (let min = 0; min < 60; min += SLOT_MINUTES) {
      const time = `${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
      const top = (hour - GRID_START_HOUR) * PIXELS_PER_HOUR + min * PIXELS_PER_MINUTE;
      slots.push({ id: `${date}T${time}`, top });
    }
  }
  return slots;
}

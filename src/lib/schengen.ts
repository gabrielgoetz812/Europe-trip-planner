import { isSchengen } from './schengen-config';

/** A day (YYYY-MM-DD) and the countries where any part of it was spent. */
export interface DayPresence { date: string; countries: string[]; }

export interface SchengenDay {
  date: string;
  countries: string[];
  schengen: boolean;
  usedInWindow: number; // Schengen days in the 180-day window ending on this date (inclusive)
  remaining: number;    // 90 - usedInWindow
}

export interface SchengenResult {
  days: SchengenDay[];
  maxUsed: number;
  limitReachedOn: string | null; // first date where usedInWindow hits 90
  overstayOn: string | null;     // first date where usedInWindow exceeds 90
}

const DAY = 86400000;
export const toDayNum = (d: string) => Math.floor(Date.parse(d + 'T00:00:00Z') / DAY);
export const fromDayNum = (n: number) => new Date(n * DAY).toISOString().slice(0, 10);

/**
 * Rolling 90/180 rule: at most 90 days in any 180-day window. The window ending on day D
 * covers D-179..D. Entry and exit days count as full days; any day partly spent in a
 * Schengen country is a Schengen day.
 */
export function computeSchengen(presence: DayPresence[], priorSchengenDates: string[] = []): SchengenResult {
  const schengenDays = new Set<number>(priorSchengenDates.map(toDayNum));
  const byDate = new Map<number, string[]>();
  for (const p of presence) {
    const n = toDayNum(p.date);
    const merged = new Set([...(byDate.get(n) ?? []), ...p.countries]);
    byDate.set(n, [...merged]);
    if (p.countries.some((c) => isSchengen(c, p.date))) schengenDays.add(n);
  }
  const sortedDates = [...byDate.keys()].sort((a, b) => a - b);
  const days: SchengenDay[] = [];
  let maxUsed = 0, limitReachedOn: string | null = null, overstayOn: string | null = null;
  const all = [...schengenDays].sort((a, b) => a - b);
  for (const n of sortedDates) {
    let used = 0;
    for (const s of all) if (s > n - 180 && s <= n) used++;
    const countries = byDate.get(n)!;
    days.push({ date: fromDayNum(n), countries, schengen: schengenDays.has(n), usedInWindow: used, remaining: 90 - used });
    maxUsed = Math.max(maxUsed, used);
    if (used >= 90 && !limitReachedOn) limitReachedOn = fromDayNum(n);
    if (used > 90 && !overstayOn) overstayOn = fromDayNum(n);
  }
  return { days, maxUsed, limitReachedOn, overstayOn };
}

/** Expand inclusive date ranges into daily presence, filling gaps between known days with the last location. */
export function fillTimeline(entries: DayPresence[]): DayPresence[] {
  if (!entries.length) return [];
  const map = new Map<number, Set<string>>();
  for (const e of entries) {
    const n = toDayNum(e.date);
    const s = map.get(n) ?? new Set<string>();
    e.countries.forEach((c) => s.add(c));
    map.set(n, s);
  }
  const keys = [...map.keys()].sort((a, b) => a - b);
  const out: DayPresence[] = [];
  let last: string[] = [];
  for (let n = keys[0]; n <= keys[keys.length - 1]; n++) {
    const s = map.get(n);
    if (s && s.size) {
      out.push({ date: fromDayNum(n), countries: [...s] });
      // Where you end the day is the last country added for that day.
      last = [[...s][s.size - 1]];
    } else out.push({ date: fromDayNum(n), countries: last });
  }
  return out;
}

export function rangeDays(from: string, to: string): string[] {
  const a = toDayNum(from), b = toDayNum(to);
  const out: string[] = [];
  for (let n = a; n <= b; n++) out.push(fromDayNum(n));
  return out;
}

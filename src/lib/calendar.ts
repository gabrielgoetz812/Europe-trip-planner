import type { Leg, Marker, Stay } from './types';

export type CalKind = 'leg' | 'stay' | 'marker';
export interface CalEvent {
  kind: CalKind;
  id: string;           // leg / stay / marker id
  refId: string;        // id to open (stays open their marker)
  title: string;
  start: string;        // ISO datetime for legs; YYYY-MM-DD for stays/markers
  end: string;          // ISO datetime for legs; YYYY-MM-DD (inclusive) for stays/markers
  allDay: boolean;
  tz?: string | null;     // zone of `start`
  tzEnd?: string | null;  // zone of `end` (arrival zone for legs)
  mode?: Leg['mode'];
  category?: Marker['category'];
}

export interface Overlap { kind: 'legs' | 'stays' | 'bad-times'; a: CalEvent; b?: CalEvent; detail: string; on: string; /* first day of the conflict */ }

/** Calendar date (YYYY-MM-DD) of an instant in a time zone (browser zone if none or invalid). */
export function dayIn(iso: string, tz?: string | null): string {
  const d = new Date(iso);
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz ?? undefined, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d); }
  catch { return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(d); }
}

export function collectEvents(legs: Leg[], stays: Stay[], markers: Marker[]): CalEvent[] {
  const out: CalEvent[] = [];
  const byId = new Map(markers.map((m) => [m.id, m]));
  for (const l of legs) {
    if (l.deleted_at || !l.depart_at) continue;
    out.push({ kind: 'leg', id: l.id, refId: l.id, title: `${l.from_name || 'Start'} → ${l.to_name || 'End'}`, start: l.depart_at, end: l.arrive_at ?? l.depart_at,
      allDay: false, tz: l.timezone_from, tzEnd: l.arrive_at ? l.timezone_to : l.timezone_from, mode: l.mode });
  }
  for (const s of stays) {
    if (s.deleted_at) continue;
    const m = byId.get(s.marker_id);
    out.push({ kind: 'stay', id: s.id, refId: s.marker_id, title: m?.name ?? 'Stay', start: s.check_in, end: s.check_out, allDay: true, category: 'stay' });
  }
  // Markers with dates (sights, bookings…). Stay markers that already have stay records are not repeated.
  const withStays = new Set(stays.filter((s) => !s.deleted_at).map((s) => s.marker_id));
  for (const m of markers) {
    if (m.deleted_at || !m.date_from || withStays.has(m.id)) continue;
    out.push({ kind: 'marker', id: m.id, refId: m.id, title: m.name, start: m.date_from, end: m.date_to ?? m.date_from, allDay: true, category: m.category });
  }
  return out;
}

/** Events touching a given day (YYYY-MM-DD). Legs belong to every day between departure and arrival in their own zones. */
export function eventsOnDay(events: CalEvent[], day: string): CalEvent[] {
  return events.filter((e) => {
    const s = e.allDay ? e.start : dayIn(e.start, e.tz);
    const t = e.allDay ? e.end : dayIn(e.end, e.tzEnd ?? e.tz);
    return s <= day && day <= t;
  }).sort((a, b) => Number(a.allDay) === Number(b.allDay) ? a.start.localeCompare(b.start) : a.allDay ? -1 : 1);
}

/**
 * Find conflicts:
 * - two dated legs whose times overlap (you can't be on both);
 * - two stays (or dated stay markers) sharing a night — checking out and checking in on the same day is fine;
 * - a leg that arrives before it departs.
 */
export function findOverlaps(events: CalEvent[]): Overlap[] {
  const out: Overlap[] = [];
  const legs = events.filter((e) => e.kind === 'leg').sort((a, b) => a.start.localeCompare(b.start));
  for (const l of legs) if (Date.parse(l.end) < Date.parse(l.start)) out.push({ kind: 'bad-times', a: l, detail: 'arrives before it departs', on: dayIn(l.start, l.tz) });
  for (let i = 0; i < legs.length; i++)
    for (let j = i + 1; j < legs.length; j++) {
      const a = legs[i], b = legs[j];
      if (Date.parse(b.start) >= Date.parse(a.end)) continue;
      if (Date.parse(a.start) < Date.parse(b.end)) out.push({ kind: 'legs', a, b, detail: 'travel times overlap', on: dayIn(b.start, b.tz) });
    }
  const stays = events.filter((e) => e.kind === 'stay' || (e.kind === 'marker' && e.category === 'stay'));
  for (let i = 0; i < stays.length; i++)
    for (let j = i + 1; j < stays.length; j++) {
      const a = stays[i], b = stays[j];
      // Nights are [check_in, check_out): overlap if a.in < b.out && b.in < a.out.
      if (a.start < b.end && b.start < a.end) out.push({ kind: 'stays', a, b, detail: 'booked for the same night', on: a.start > b.start ? a.start : b.start });
    }
  return out;
}

/** Nights between the first and last stay that have no accommodation. */
export function uncoveredNights(events: CalEvent[]): string[] {
  const stays = events.filter((e) => e.kind === 'stay' || (e.kind === 'marker' && e.category === 'stay'));
  if (!stays.length) return [];
  const first = stays.reduce((m, s) => (s.start < m ? s.start : m), stays[0].start);
  const last = stays.reduce((m, s) => (s.end > m ? s.end : m), stays[0].end);
  const out: string[] = [];
  for (let d = Date.parse(first + 'T00:00:00Z'); d < Date.parse(last + 'T00:00:00Z'); d += 86400000) {
    const day = new Date(d).toISOString().slice(0, 10);
    if (!stays.some((s) => s.start <= day && day < s.end)) out.push(day);
  }
  return out;
}

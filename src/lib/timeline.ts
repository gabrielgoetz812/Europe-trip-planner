import type { Leg, Marker, Stay } from './types';
import { countriesAlong, countryAt, type CountryIndex } from './countries';
import { rangeDays, fillTimeline, type DayPresence } from './schengen';

import { dayIn } from './calendar';

/** Local date at the place when the leg has a time zone; otherwise the UTC date (close to European local dates). */
const dateOf = (iso: string | null, tz?: string | null) => (!iso ? null : tz ? dayIn(iso, tz) : iso.slice(0, 10));

/** Build a day-by-day country timeline from stays and dated legs. */
export function buildTimeline(index: CountryIndex, legs: Leg[], stays: Stay[], markers: Marker[]): DayPresence[] {
  type Ev = { sortKey: string; date: string; countries: string[] };
  const evs: Ev[] = [];
  const markerById = new Map(markers.map((m) => [m.id, m]));
  for (const s of stays) {
    if (s.deleted_at) continue;
    const m = markerById.get(s.marker_id);
    const iso = s.country_code ?? (m ? countryAt(index, [m.lng, m.lat])?.iso : undefined);
    if (!iso) continue;
    for (const d of rangeDays(s.check_in, s.check_out)) evs.push({ sortKey: d + 'T12', date: d, countries: [iso] });
  }
  for (const l of legs) {
    if (l.deleted_at || !l.depart_at) continue;
    const dep = dateOf(l.depart_at, l.timezone_from)!;
    const arr = dateOf(l.arrive_at, l.timezone_to) ?? dep;
    const along = countriesAlong(index, l.geometry);
    const days = rangeDays(dep, arr);
    // Every country along the route counts on every day the leg is in progress
    // (conservative: an overnight train through a Schengen country counts there).
    days.forEach((d, i) => evs.push({ sortKey: i === 0 ? l.depart_at! : d + 'T00:00', date: d, countries: along }));
  }
  evs.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
  return fillTimeline(evs.map((e) => ({ date: e.date, countries: e.countries })));
}

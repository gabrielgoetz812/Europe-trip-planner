/**
 * Time zone helpers. Leg times are entered as wall-clock time at the place (departure time in the
 * departure zone, arrival time in the arrival zone) and stored as UTC ISO strings.
 */

/** True if the IANA zone name is known to this browser. */
export function isValidZone(tz: string): boolean {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
}

/** Offset of `tz` from UTC at instant `ms`, in minutes (e.g. -420 for America/Denver in winter). */
export function zoneOffsetMin(tz: string, ms: number): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(new Date(ms));
  const g = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const asUtc = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second'));
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60000);
}

/** "YYYY-MM-DDTHH:mm" wall-clock time in `tz` (browser zone if empty) → UTC ISO string. */
export function zonedInputToISO(v: string, tz?: string | null): string | null {
  if (!v) return null;
  if (!tz) return new Date(v).toISOString();
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(v);
  if (!m) return null;
  const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  // Two passes settle the offset, including across DST changes.
  let t = wall - zoneOffsetMin(tz, wall) * 60000;
  t = wall - zoneOffsetMin(tz, t) * 60000;
  return new Date(t).toISOString();
}

/** UTC ISO string → "YYYY-MM-DDTHH:mm" wall-clock time in `tz` (browser zone if empty). */
export function isoToZonedInput(iso: string | null, tz?: string | null): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  if (!tz) { const d = new Date(ms); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; }
  const d = new Date(ms + zoneOffsetMin(tz, ms) * 60000);
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

/** All zones, ordered Europe, Americas, Atlantic, UTC, then the rest; each with a readable label. */
export function zoneOptions(now = Date.now()): { value: string; label: string }[] {
  const all: string[] = (Intl as any).supportedValuesOf ? (Intl as any).supportedValuesOf('timeZone') : ['UTC', 'Europe/London', 'Europe/Madrid', 'America/Denver', 'America/New_York'];
  const rank = (t: string) => t.startsWith('Europe/') ? 0 : t.startsWith('America/') ? 1 : t.startsWith('Atlantic/') ? 2 : t === 'UTC' ? 3 : 4;
  const list = [...new Set([...all, 'UTC'])].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  return list.map((t) => {
    const off = zoneOffsetMin(t, now);
    const sign = off < 0 ? '−' : '+';
    const hm = `${String(Math.floor(Math.abs(off) / 60)).padStart(2, '0')}:${String(Math.abs(off) % 60).padStart(2, '0')}`;
    let name = '';
    try { name = new Intl.DateTimeFormat('en-US', { timeZone: t, timeZoneName: 'longGeneric' }).formatToParts(now).find((p) => p.type === 'timeZoneName')?.value ?? ''; } catch { /* older browsers */ }
    return { value: t, label: `UTC${sign}${hm}${name && !name.startsWith('GMT') ? ` · ${name}` : ''}` };
  });
}

import type { Leg, Marker, Stay, Trip, LineString, LngLat, Mode, Method } from './types';
import { lineLengthM } from './geo';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const live = <T extends { deleted_at: string | null }>(xs: T[]) => xs.filter((x) => !x.deleted_at);

export function toGPX(trip: Trip, legs: Leg[], markers: Marker[]): string {
  const wpts = live(markers).map((m) =>
    `  <wpt lat="${m.lat}" lon="${m.lng}"><name>${esc(m.name)}</name>${m.notes ? `<desc>${esc(m.notes)}</desc>` : ''}<type>${m.category}</type></wpt>`).join('\n');
  const trks = live(legs).sort((a, b) => a.seq - b.seq).map((l) =>
    `  <trk><name>${esc(`${l.seq}. ${l.from_name} → ${l.to_name} (${l.mode})`)}</name><type>${l.mode}</type>` +
    `<desc>${esc(`${(l.distance_m / 1000).toFixed(1)} km, method ${l.method}${l.notes ? '. ' + l.notes : ''}`)}</desc><trkseg>` +
    l.geometry.coordinates.map(([x, y]) => `<trkpt lat="${y}" lon="${x}"/>`).join('') + '</trkseg></trk>').join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="europe-trip-planner" xmlns="http://www.topografix.com/GPX/1/1">\n  <metadata><name>${esc(trip.name)}</name></metadata>\n${wpts}\n${trks}\n</gpx>\n`;
}

export function toGeoJSON(trip: Trip, legs: Leg[], markers: Marker[], stays: Stay[]) {
  return {
    type: 'FeatureCollection',
    properties: { trip: { name: trip.name, start_date: trip.start_date, end_date: trip.end_date }, stays: live(stays) },
    features: [
      ...live(legs).map((l) => ({ type: 'Feature', geometry: l.geometry, properties: { kind: 'leg', ...omit(l, ['geometry']) } })),
      ...live(markers).map((m) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [m.lng, m.lat] }, properties: { kind: 'marker', ...m } })),
    ],
  };
}

function omit<T extends object>(o: T, keys: string[]) {
  const r: any = { ...o };
  for (const k of keys) delete r[k];
  return r;
}

const csvCell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toCSV(legs: Leg[]): string {
  const cols = ['seq', 'mode', 'from_name', 'to_name', 'depart_at', 'arrive_at', 'distance_km', 'method', 'operator', 'service_name', 'booking_ref', 'cost_amount', 'cost_currency', 'notes'];
  const rows = live(legs).sort((a, b) => a.seq - b.seq).map((l) =>
    cols.map((c) => csvCell(c === 'distance_km' ? (l.distance_m / 1000).toFixed(1) : (l as any)[c])).join(','));
  return [cols.join(','), ...rows].join('\r\n') + '\r\n';
}

function icsDateTime(iso: string): string {
  // Convert to UTC so calendar apps place it correctly regardless of zone.
  const d = new Date(iso);
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}
const icsText = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
function fold(line: string): string {
  const out: string[] = [];
  while (line.length > 74) { out.push(line.slice(0, 74)); line = ' ' + line.slice(74); }
  out.push(line);
  return out.join('\r\n');
}

export function toICS(trip: Trip, legs: Leg[], stays: Stay[], markers: Marker[], now = new Date()): string {
  const stamp = icsDateTime(now.toISOString());
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//europe-trip-planner//EN', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${icsText(trip.name)}`];
  for (const l of live(legs)) {
    if (!l.depart_at) continue;
    const end = l.arrive_at ?? l.depart_at;
    lines.push('BEGIN:VEVENT', `UID:leg-${l.id}@europe-trip-planner`, `DTSTAMP:${stamp}`,
      `DTSTART:${icsDateTime(l.depart_at)}`, `DTEND:${icsDateTime(end)}`,
      fold(`SUMMARY:${icsText(`${modeLabel(l.mode)} ${l.from_name} → ${l.to_name}${l.service_name ? ' (' + l.service_name + ')' : ''}`)}`),
      fold(`DESCRIPTION:${icsText([l.operator, l.booking_ref && 'Booking ' + l.booking_ref, `${(l.distance_m / 1000).toFixed(0)} km`, l.notes].filter(Boolean).join('\n'))}`),
      fold(`LOCATION:${icsText(l.from_name)}`), 'END:VEVENT');
  }
  const mById = new Map(markers.map((m) => [m.id, m]));
  for (const s of live(stays)) {
    const m = mById.get(s.marker_id);
    const endExclusive = new Date(Date.parse(s.check_out + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
    lines.push('BEGIN:VEVENT', `UID:stay-${s.id}@europe-trip-planner`, `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${s.check_in.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${endExclusive.replace(/-/g, '')}`,
      fold(`SUMMARY:${icsText('Stay: ' + (m?.name ?? 'Accommodation'))}`),
      ...(s.notes ? [fold(`DESCRIPTION:${icsText(s.notes)}`)] : []), 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

export const modeLabel = (m: Mode) => ({ train: 'Train', bus: 'Bus', ferry: 'Ferry', walk: 'Walk', drive: 'Drive', flight: 'Flight' })[m];

// ---------- Import ----------
export interface ImportedLeg { mode: Mode; from_name: string; to_name: string; geometry: LineString; method: Method; notes?: string; }
export interface ImportedMarker { name: string; lat: number; lng: number; notes?: string; category?: string; }
export interface ImportResult { legs: ImportedLeg[]; markers: ImportedMarker[]; }

const guessMode = (s: unknown): Mode => {
  const v = String(s ?? '').toLowerCase();
  if (/train|rail/.test(v)) return 'train';
  if (/bus|coach/.test(v)) return 'bus';
  if (/ferry|boat/.test(v)) return 'ferry';
  if (/walk|foot|hik/.test(v)) return 'walk';
  if (/fl(y|ight)|air/.test(v)) return 'flight';
  if (/drive|car/.test(v)) return 'drive';
  return 'train';
};

export function importGeoJSON(gj: any): ImportResult {
  const res: ImportResult = { legs: [], markers: [] };
  const feats = gj.type === 'FeatureCollection' ? gj.features : gj.type === 'Feature' ? [gj] : [];
  for (const f of feats) {
    const p = f.properties ?? {};
    const g = f.geometry;
    if (!g) continue;
    const name = p.name ?? p.Name ?? p.title ?? '';
    if (g.type === 'Point') res.markers.push({ name: name || 'Imported point', lng: g.coordinates[0], lat: g.coordinates[1], notes: p.description ?? p.notes, category: p.category });
    else if (g.type === 'LineString' || g.type === 'MultiLineString') {
      const coords: LngLat[] = g.type === 'LineString' ? g.coordinates : g.coordinates.flat();
      const clean = coords.map((c) => [c[0], c[1]] as LngLat);
      if (clean.length < 2) continue;
      res.legs.push({ mode: guessMode(p.mode ?? name), from_name: p.from_name ?? 'Start', to_name: p.to_name ?? 'End',
        geometry: { type: 'LineString', coordinates: clean }, method: p.method ?? 'hand_drawn', notes: p.notes ?? p.description });
    }
  }
  return res;
}

export function importGPX(xml: string): ImportResult {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const res: ImportResult = { legs: [], markers: [] };
  const text = (el: Element, tag: string) => el.getElementsByTagName(tag)[0]?.textContent ?? undefined;
  for (const w of Array.from(doc.getElementsByTagName('wpt')))
    res.markers.push({ name: text(w, 'name') ?? 'Waypoint', lat: +w.getAttribute('lat')!, lng: +w.getAttribute('lon')!, notes: text(w, 'desc') });
  const tracks = [...Array.from(doc.getElementsByTagName('trk')), ...Array.from(doc.getElementsByTagName('rte'))];
  for (const t of tracks) {
    const pts = [...Array.from(t.getElementsByTagName('trkpt')), ...Array.from(t.getElementsByTagName('rtept'))]
      .map((p) => [+p.getAttribute('lon')!, +p.getAttribute('lat')!] as LngLat);
    if (pts.length < 2) continue;
    const name = text(t, 'name') ?? '';
    const [from, to] = name.includes('→') ? name.replace(/^\d+\.\s*/, '').replace(/\s*\(.*\)$/, '').split('→').map((s) => s.trim()) : ['Start', 'End'];
    res.legs.push({ mode: guessMode(text(t, 'type') ?? name), from_name: from, to_name: to, geometry: { type: 'LineString', coordinates: pts }, method: 'hand_drawn', notes: text(t, 'desc') });
  }
  return res;
}

export { lineLengthM };

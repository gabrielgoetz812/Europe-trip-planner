import { api, type RouteResult } from './api';
import { store } from './store';
import { decodePolyline, geodesicDensify, lineLengthM, hasLongStraightSegment } from './lib/geo';
import type { Leg, LineString, LngLat, Method, Mode, Source } from './lib/types';

export interface LegDraft {
  mode: Mode;
  geometry: LineString;
  original_geometry?: LineString | null;
  method: Method;
  source: Source;
  engine_distance_m?: number | null;
  warning?: string;
}

/** Thin a long point list to at most n points (keeps first and last) for engines with location limits. */
function thin(points: LngLat[], n: number): LngLat[] {
  if (points.length <= n) return points;
  const out: LngLat[] = [];
  for (let i = 0; i < n; i++) out.push(points[Math.round((i * (points.length - 1)) / (n - 1))]);
  return out;
}

const fromRoute = (mode: Mode, r: RouteResult, method: Method, original?: LineString | null): LegDraft => ({
  mode, geometry: r.geometry, method, source: r.engine, engine_distance_m: r.engine_distance_m, original_geometry: original ?? null,
  ...(r.note ? { warning: r.note } : {}),
});

/** Route a set of tapped points for a mode. Falls back to the drawn line with a warning if the router fails. */
export async function routeForMode(mode: Mode, points: LngLat[], how: 'route' | 'drawn'): Promise<LegDraft> {
  const drawn: LineString = { type: 'LineString', coordinates: points };
  if (mode === 'flight') {
    const coords = points.length === 2 ? geodesicDensify(points[0], points[1]) : points;
    return { mode, geometry: { type: 'LineString', coordinates: coords }, method: 'straight_line', source: 'manual' };
  }
  if (how === 'drawn') return { mode, geometry: drawn, method: points.length === 2 ? 'straight_line' : 'hand_drawn', source: 'manual' };
  try {
    return await snap(mode, points, null);
  } catch (e) {
    return { mode, geometry: drawn, method: 'hand_drawn', source: 'manual', warning: `Routing failed (${(e as Error).message}); saved as drawn.` };
  }
}

/** Snap to rail (OpenRailRouting) or road (Valhalla) based on mode. */
export async function snap(mode: Mode, points: LngLat[], original: LineString | null, target?: 'rail' | 'road'): Promise<LegDraft> {
  const t = target ?? (mode === 'train' ? 'rail' : 'road');
  if (t === 'rail') return fromRoute(mode, await api.railRoute(thin(points, 50)), 'rail_routed', original);
  const costing = mode === 'bus' ? 'bus' : mode === 'walk' ? 'pedestrian' : 'auto';
  // 19 points = two Valhalla requests of 10 (the server splits longer lists).
  const r = await api.roadRoute(thin(points, 19), costing, mode === 'ferry');
  return fromRoute(mode, r, mode === 'ferry' ? 'ferry_routed' : 'road_routed', original);
}

/** Snap an existing leg; keeps the previous geometry as original_geometry. */
export async function snapLeg(leg: Leg, target: 'rail' | 'road') {
  const pts = leg.geometry.coordinates;
  // Use the drawn vertices as via points, thinned so the router sees the intended path.
  const d = await snap(leg.mode, thin(pts, target === 'rail' ? 50 : 19), leg.original_geometry ?? leg.geometry, target);
  const saved = await store.update<Leg>('legs', leg.id, {
    geometry: d.geometry, original_geometry: d.original_geometry, method: d.method, source: d.source, engine_distance_m: d.engine_distance_m,
  }, leg.version);
  return { saved, note: d.warning };
}

// ---------- Transitous (MOTIS) ----------
const RAIL_MODES = new Set(['RAIL', 'HIGHSPEED_RAIL', 'LONG_DISTANCE', 'NIGHT_RAIL', 'REGIONAL_FAST_RAIL', 'REGIONAL_RAIL', 'SUBURBAN', 'SUBWAY', 'METRO', 'TRAM', 'FUNICULAR']);
export function motisMode(m: string): Mode {
  if (RAIL_MODES.has(m)) return 'train';
  if (m === 'BUS' || m === 'COACH') return 'bus';
  if (m === 'FERRY') return 'ferry';
  if (m === 'AIRPLANE') return 'flight';
  if (m === 'CAR') return 'drive';
  return 'walk';
}

export function motisGeometry(leg: any): LineString {
  const g = leg.legGeometry;
  const coords = g?.points ? decodePolyline(g.points, g.precision ?? 6) : [[leg.from.lon, leg.from.lat], [leg.to.lon, leg.to.lat]] as LngLat[];
  return { type: 'LineString', coordinates: coords };
}

export function motisStops(leg: any): LngLat[] {
  return [leg.from, ...(leg.intermediateStops ?? []), leg.to].map((s: any) => [s.lon, s.lat] as LngLat);
}

/**
 * Turn one MOTIS transit leg into a leg draft. If the timetable geometry has long straight
 * segments, re-route it: rail through OpenRailRouting /route with every stop as a via point
 * (stop-only points are too sparse for /match, verified 2026-12-12), falling back to /match;
 * bus through Valhalla. The timetable geometry is kept as original_geometry.
 */
export async function draftFromMotis(leg: any): Promise<LegDraft & { fields: Partial<Leg> }> {
  const mode = motisMode(leg.mode);
  const geom = motisGeometry(leg);
  const stops = motisStops(leg);
  const fields: Partial<Leg> = {
    from_name: leg.from.name, from_lat: leg.from.lat, from_lng: leg.from.lon,
    to_name: leg.to.name, to_lat: leg.to.lat, to_lng: leg.to.lon,
    depart_at: leg.startTime, arrive_at: leg.endTime,
    timezone_from: leg.from.tz ?? null, timezone_to: leg.to.tz ?? null,
    operator: leg.agencyName ?? null,
    service_name: [leg.displayName ?? leg.routeShortName, leg.tripShortName && leg.tripShortName !== leg.routeShortName ? leg.tripShortName : null, leg.headsign ? `→ ${leg.headsign}` : null].filter(Boolean).join(' ') || null,
  };
  const base: LegDraft = { mode, geometry: geom, method: 'timetable_shape', source: 'transitous', original_geometry: null };
  if (!hasLongStraightSegment(geom) || mode === 'flight' || mode === 'walk') return { ...base, fields };
  try {
    if (mode === 'train') {
      try {
        return { ...fromRoute(mode, await api.railRoute(thin(stops, 50)), 'rail_routed', geom), fields };
      } catch {
        return { ...fromRoute(mode, await api.railMatch(geom.coordinates), 'rail_routed', geom), fields };
      }
    }
    if (mode === 'bus') return { ...fromRoute(mode, await api.roadRoute(thin(stops, 19), 'bus'), 'road_routed', geom), fields };
    if (mode === 'ferry') return { ...base, method: 'straight_line', fields };
  } catch (e) {
    return { ...base, method: 'straight_line', fields, warning: `Timetable shape is stop-to-stop and re-routing failed (${(e as Error).message}).` };
  }
  return { ...base, fields };
}

export const legLengthM = (g: LineString) => lineLengthM(g);

/**
 * Move a leg's start or end point. Hand-drawn and straight legs just get the new end vertex;
 * routed legs are re-routed from the new point through the leg's existing shape (thinned to
 * via points, dropping the one next to the moved end). The previous line is kept as original_geometry.
 */
export async function moveLegEndpoint(leg: Leg, which: 'start' | 'end', p: LngLat, name: string) {
  const old = leg.geometry.coordinates;
  const start = which === 'start' ? p : old[0];
  const end = which === 'end' ? p : old[old.length - 1];
  let d: { geometry: LineString; method: Method; source: Source; engine_distance_m: number | null; warning?: string };
  if (leg.mode === 'flight') {
    d = { geometry: { type: 'LineString', coordinates: geodesicDensify(start, end) }, method: 'straight_line', source: leg.source, engine_distance_m: null };
  } else if (leg.method === 'hand_drawn' || leg.method === 'straight_line') {
    const coords = old.slice();
    if (which === 'start') coords[0] = p; else coords[coords.length - 1] = p;
    d = { geometry: { type: 'LineString', coordinates: coords }, method: leg.method, source: leg.source, engine_distance_m: null };
  } else {
    const target = leg.method === 'rail_routed' || (leg.mode === 'train' && leg.method === 'timetable_shape') ? 'rail' : 'road';
    let vias = thin(old, target === 'rail' ? 12 : 8).slice(1, -1);
    vias = which === 'start' ? vias.slice(1) : vias.slice(0, -1);
    try {
      const r = await snap(leg.mode, [start, ...vias, end], null, target);
      d = { geometry: r.geometry, method: r.method, source: leg.source === 'transitous' ? 'transitous' : r.source, engine_distance_m: r.engine_distance_m ?? null, warning: r.warning };
    } catch (e) {
      const coords = old.slice();
      if (which === 'start') coords[0] = p; else coords[coords.length - 1] = p;
      d = { geometry: { type: 'LineString', coordinates: coords }, method: 'hand_drawn', source: 'manual', engine_distance_m: null,
        warning: `Re-routing failed (${(e as Error).message}); moved the point and marked the leg hand-drawn.` };
    }
  }
  const patch: Partial<Leg> = {
    geometry: d.geometry, original_geometry: leg.geometry, method: d.method, source: d.source, engine_distance_m: d.engine_distance_m,
    ...(which === 'start' ? { from_lng: start[0], from_lat: start[1], from_name: name } : { to_lng: end[0], to_lat: end[1], to_name: name }),
  };
  const saved = await store.update<Leg>('legs', leg.id, patch, leg.version);
  return { saved, warning: d.warning };
}

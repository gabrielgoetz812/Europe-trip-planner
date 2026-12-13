import type { Env } from './env';
import { HttpError, userAgent } from './env';
import { cachedFetch } from './upstream';
import { decodePolyline, lineLengthM, pointDistanceM } from '../../src/lib/geo';
import type { LngLat } from '../../src/lib/types';

export interface RouteResult {
  geometry: { type: 'LineString'; coordinates: LngLat[] };
  distance_m: number;          // geodesic length of the returned geometry
  engine_distance_m: number;   // routing engine's own summary distance
  engine: 'openrailrouting' | 'valhalla';
  cached: boolean;
  note?: string;               // e.g. an endpoint was moved to the nearest station
}

const ORR = (env: Env) => (env.OPENRAILROUTING_URL ?? 'https://routing.openrailrouting.org').replace(/\/$/, '');
const VALHALLA = (env: Env) => (env.VALHALLA_URL ?? 'https://valhalla1.openstreetmap.de').replace(/\/$/, '');

function checkPoints(points: unknown): LngLat[] {
  if (!Array.isArray(points) || points.length < 2 || points.length > 200) throw new HttpError(400, 'points must be 2–200 [lng, lat] pairs');
  return points.map((p: any) => {
    if (!Array.isArray(p) || !isFinite(p[0]) || !isFinite(p[1])) throw new HttpError(400, 'invalid point');
    return [Number(p[0]), Number(p[1])] as LngLat;
  });
}

function parseGraphHopper(body: string): { coords: LngLat[]; distance: number } {
  const j = JSON.parse(body);
  const path = j.paths?.[0];
  if (!path?.points?.coordinates) throw new HttpError(502, j.message ?? 'OpenRailRouting returned no path');
  return { coords: path.points.coordinates.map((c: number[]) => [c[0], c[1]]), distance: path.distance };
}

/** Profiles served by routing.openrailrouting.org (GET /info, verified 2026-12-12). */
export const RAIL_PROFILES = ['all_tracks', 'all_tracks_1435', 'tgv_all', 'non_tgv', 'tramtrain'];

/** Transitous stop modes that run on rail tracks OpenRailRouting knows. */
const TRACK_MODES = new Set(['RAIL', 'HIGHSPEED_RAIL', 'LONG_DISTANCE', 'NIGHT_RAIL', 'REGIONAL_FAST_RAIL', 'REGIONAL_RAIL', 'SUBURBAN', 'SUBWAY', 'METRO', 'TRAM']);
/** How far from an unsnappable endpoint we look for a rail station. */
const STATION_SEARCH_M = 10_000;

/** Nearest rail station to a point, from Transitous /api/v1/reverse-geocode (type=STOP), or null. */
async function nearestRailStation(env: Env, [lng, lat]: LngLat): Promise<{ name: string; at: LngLat; distM: number } | null> {
  const base = (env.TRANSITOUS_URL ?? 'https://api.transitous.org').replace(/\/$/, '');
  const qs = new URLSearchParams({ place: `${lat},${lng}`, type: 'STOP', numResults: '20' });
  let r = await cachedFetch(env, 'transitous-geocode', `${base}/api/v1/reverse-geocode?${qs}`, {}, 60 * 60 * 24 * 30);
  if (r.status === 400) { qs.delete('numResults'); r = await cachedFetch(env, 'transitous-geocode', `${base}/api/v1/reverse-geocode?${qs}`, {}, 60 * 60 * 24 * 30); }
  if (r.status >= 400) return null;
  const matches = JSON.parse(r.body);
  let best: { name: string; at: LngLat; distM: number } | null = null;
  for (const m of Array.isArray(matches) ? matches : []) {
    if (!isFinite(m.lat) || !isFinite(m.lon)) continue;
    // Without mode info we can't tell a rail station from a bus stop, so skip it.
    if (!Array.isArray(m.modes) || !m.modes.some((x: string) => TRACK_MODES.has(x))) continue;
    const at: LngLat = [m.lon, m.lat];
    const distM = pointDistanceM([lng, lat], at);
    if (distM <= STATION_SEARCH_M && (!best || distM < best.distM)) best = { name: m.name ?? 'station', at, distM };
  }
  return best;
}

/**
 * Rail routing through the given points (GraphHopper-style /route).
 * When OpenRailRouting can't place a point on a track ("Cannot find point N"):
 * a via point is dropped; a start or end point is replaced by the nearest rail station within 10 km
 * and joined to it with a straight connector, which is reported in `note` and counted in the distance.
 */
export async function railRoute(env: Env, pointsIn: unknown, profile = 'all_tracks'): Promise<RouteResult> {
  const original = checkPoints(pointsIn);
  if (!RAIL_PROFILES.includes(profile)) throw new HttpError(400, 'invalid profile');
  const pts = original.slice();
  let head: { at: LngLat; text: string } | null = null, tail: { at: LngLat; text: string } | null = null;
  const notes: string[] = [];
  let dropped = 0;
  for (let attempt = 0; ; attempt++) {
    const qs = new URLSearchParams({ profile, points_encoded: 'false', instructions: 'false', calc_points: 'true' });
    for (const [lng, lat] of pts) qs.append('point', `${lat},${lng}`);
    const r = await cachedFetch(env, 'openrailrouting', `${ORR(env)}/route?${qs}`);
    if (r.status < 400) {
      const { coords, distance } = parseGraphHopper(r.body);
      if (head) coords.unshift(head.at);
      if (tail) coords.push(tail.at);
      const geometry = { type: 'LineString' as const, coordinates: coords };
      if (dropped) notes.push(`${dropped} drawn point${dropped > 1 ? 's' : ''} away from any track ignored`);
      return { geometry, distance_m: lineLengthM(geometry), engine_distance_m: distance, engine: 'openrailrouting', cached: r.cached,
        ...(notes.length ? { note: notes.join('; ') } : {}) };
    }
    const msg = safeMessage(r.body);
    const miss = /Cannot find point (\d+)/i.exec(msg);
    if (r.status !== 400 || !miss || attempt >= 6) throw new HttpError(502, `OpenRailRouting error ${r.status}: ${msg}`);
    const i = Number(miss[1]);
    if (i > 0 && i < pts.length - 1) { pts.splice(i, 1); dropped++; continue; }
    const which = i === 0 ? 'Start' : 'End';
    const isFirstTry: boolean = i === 0 ? !head : !tail;
    const station: { name: string; at: LngLat; distM: number } | null = isFirstTry ? await nearestRailStation(env, pts[i]) : null;
    if (!station) {
      throw new HttpError(422, `${which} point is not near a railway line${isFirstTry ? ' and no rail station was found within 10 km' : ''}. Move the ${which.toLowerCase()} to a station (Move start/end in the leg editor) or snap to road instead.`);
    }
    const km = (station.distM / 1000).toFixed(1);
    const text: string = `${which} point is off the railway; joined to ${station.name} (${km} km straight connector, included in the distance)`;
    if (i === 0) head = { at: original[0], text }; else tail = { at: original[original.length - 1], text };
    notes.push(text);
    pts[i] = station.at;
  }
}

/** Map-match a rough line (e.g. stop-to-stop straight segments) onto the rail network (GraphHopper /match with GPX body). */
export async function railMatch(env: Env, pointsIn: unknown, profile = 'all_tracks', accuracyM = 100): Promise<RouteResult> {
  const points = checkPoints(pointsIn);
  const gpx = `<?xml version="1.0"?><gpx version="1.1" creator="europe-trip-planner" xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg>` +
    points.map(([lng, lat]) => `<trkpt lat="${lat}" lon="${lng}"/>`).join('') + `</trkseg></trk></gpx>`;
  const acc = Math.min(100, Math.max(5, accuracyM)); // server accepts 5–100 m
  const qs = new URLSearchParams({ profile, points_encoded: 'false', instructions: 'false', gps_accuracy: String(acc), type: 'json' });
  const r = await cachedFetch(env, 'openrailrouting', `${ORR(env)}/match?${qs}`, { method: 'POST', body: gpx, headers: { 'content-type': 'application/gpx+xml' } });
  if (r.status >= 400) throw new HttpError(502, `OpenRailRouting match error ${r.status}: ${safeMessage(r.body)}`);
  const { coords, distance } = parseGraphHopper(r.body);
  const geometry = { type: 'LineString' as const, coordinates: coords };
  return { geometry, distance_m: lineLengthM(geometry), engine_distance_m: distance, engine: 'openrailrouting', cached: r.cached };
}

export type RoadCosting = 'auto' | 'bus' | 'pedestrian';

/** The FOSSGIS Valhalla server accepts at most 10 locations per request (seen live 2026-12-12). */
export const VALHALLA_MAX_LOCATIONS = 10;

/**
 * Road / bus / walking / ferry routing via Valhalla (FOSSGIS server, max 1 rps, enforced in upstream.ts).
 * More than 10 points are split into consecutive requests that share their end/start point, and the
 * shapes and distances are joined.
 */
export async function roadRoute(env: Env, pointsIn: unknown, costing: RoadCosting = 'auto', preferFerry = false): Promise<RouteResult> {
  const points = checkPoints(pointsIn);
  if (points.length > 40) throw new HttpError(400, 'at most 40 points for road routing');
  if (!['auto', 'bus', 'pedestrian'].includes(costing)) throw new HttpError(400, 'invalid costing');
  const chunks: LngLat[][] = [];
  for (let i = 0; i < points.length - 1; i += VALHALLA_MAX_LOCATIONS - 1) chunks.push(points.slice(i, i + VALHALLA_MAX_LOCATIONS));
  const coords: LngLat[] = [];
  let engine = 0, cached = true;
  for (const chunk of chunks) {
    const body = {
      locations: chunk.map(([lon, lat], i) => ({ lat, lon, type: i === 0 || i === chunk.length - 1 ? 'break' : 'through' })),
      costing,
      costing_options: preferFerry ? { [costing]: { use_ferry: 1 } } : undefined,
      directions_type: 'none',
      units: 'kilometers',
    };
    const r = await cachedFetch(env, 'valhalla', `${VALHALLA(env)}/route`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
    if (r.status >= 400) throw new HttpError(502, `Valhalla error ${r.status}: ${safeMessage(r.body)}`);
    const j = JSON.parse(r.body);
    for (const leg of j.trip?.legs ?? []) {
      const pts = decodePolyline(leg.shape, 6);
      coords.push(...(coords.length ? pts.slice(1) : pts));
    }
    engine += (j.trip?.summary?.length ?? 0) * 1000;
    cached = cached && r.cached;
  }
  if (coords.length < 2) throw new HttpError(502, 'Valhalla returned no shape');
  const geometry = { type: 'LineString' as const, coordinates: coords };
  return { geometry, distance_m: lineLengthM(geometry), engine_distance_m: engine, engine: 'valhalla', cached };
}

export async function transitPlan(env: Env, params: URLSearchParams) {
  const base = (env.TRANSITOUS_URL ?? 'https://api.transitous.org').replace(/\/$/, '');
  const path = env.TRANSITOUS_PLAN_PATH ?? '/api/v6/plan';
  const allowed = ['fromPlace', 'toPlace', 'time', 'arriveBy', 'transitModes', 'maxTransfers', 'numItineraries', 'searchWindow', 'pageCursor', 'directModes', 'detailedTransfers'];
  const qs = new URLSearchParams();
  for (const k of allowed) { const v = params.get(k); if (v != null && v !== '') qs.set(k, v); }
  if (!qs.get('fromPlace') || !qs.get('toPlace')) throw new HttpError(400, 'fromPlace and toPlace are required');
  if (!qs.has('detailedTransfers')) qs.set('detailedTransfers', 'false');
  // Timetables change; cache plans for 6 hours.
  const r = await cachedFetch(env, 'transitous', `${base}${path}?${qs}`, {}, 6 * 3600);
  return r;
}

export interface GeocodeResult { body: string; source: 'photon' | 'nominatim' | 'transitous'; note?: string }

/**
 * Photon (komoot): used for search-as-you-type. Fair use, no stated limit; cached for 90 days.
 * If Photon fails, falls back to Transitous's geocoder so search keeps working.
 */
export async function geocode(env: Env, q: string, lang = 'en'): Promise<GeocodeResult> {
  if (!q || q.length < 2 || q.length > 200) throw new HttpError(400, 'query must be 2–200 characters');
  const base = (env.PHOTON_URL ?? 'https://photon.komoot.io').replace(/\/$/, '');
  const qs = new URLSearchParams({ q, limit: '8', lang: ['en', 'de', 'fr', 'it'].includes(lang) ? lang : 'en', bbox: '-32,27,45,72' });
  let failure: string;
  try {
    const r = await cachedFetch(env, 'photon', `${base}/api/?${qs}`, {}, 60 * 60 * 24 * 90);
    if (r.status < 400) return { body: r.body, source: 'photon' };
    failure = `Photon HTTP ${r.status}: ${safeMessage(r.body)}`;
  } catch (e) { failure = `Photon: ${(e as Error).message}`; }
  console.error('geocode fallback:', failure);
  return { ...(await transitousGeocode(env, q, lang)), note: failure };
}

/** Transitous (MOTIS) /api/v1/geocode, converted to the same GeoJSON shape as Photon. */
export async function transitousGeocode(env: Env, q: string, lang = 'en'): Promise<GeocodeResult> {
  const base = (env.TRANSITOUS_URL ?? 'https://api.transitous.org').replace(/\/$/, '');
  const qs = new URLSearchParams({ text: q, language: lang, numResults: '8' });
  const r = await cachedFetch(env, 'transitous-geocode', `${base}/api/v1/geocode?${qs}`, {}, 60 * 60 * 24 * 30);
  if (r.status >= 400) throw new HttpError(502, `Place search failed (Transitous HTTP ${r.status}: ${safeMessage(r.body)})`);
  const matches = JSON.parse(r.body) as any[];
  const features = (Array.isArray(matches) ? matches : []).map((m) => {
    const areas: any[] = m.areas ?? [];
    const city = areas.find((a) => a.default)?.name ?? areas.find((a) => a.adminLevel >= 7)?.name;
    return { type: 'Feature', geometry: { type: 'Point', coordinates: [m.lon, m.lat] },
      properties: { name: m.name, street: m.street, housenumber: m.houseNumber, city, country: m.country, osm_value: m.type === 'STOP' ? 'station' : m.category ?? m.type } };
  });
  return { body: JSON.stringify({ type: 'FeatureCollection', features }), source: 'transitous' };
}

/**
 * Nominatim: explicit searches only (never autocomplete), max 1 rps globally, cached.
 * Policy: https://operations.osmfoundation.org/policies/nominatim/ — switch off with NOMINATIM_ENABLED=false.
 */
export async function nominatim(env: Env, q: string): Promise<GeocodeResult> {
  if (env.NOMINATIM_ENABLED === 'false') return geocode(env, q);
  if (!q || q.length < 2 || q.length > 200) throw new HttpError(400, 'query must be 2–200 characters');
  const base = (env.NOMINATIM_URL ?? 'https://nominatim.openstreetmap.org').replace(/\/$/, '');
  const qs = new URLSearchParams({ q, format: 'geojson', limit: '8', 'accept-language': 'en' });
  let failure: string;
  try {
    const r = await cachedFetch(env, 'nominatim', `${base}/search?${qs}`, {}, 60 * 60 * 24 * 90);
    if (r.status < 400) return { body: r.body, source: 'nominatim' };
    failure = `Nominatim HTTP ${r.status}: ${safeMessage(r.body)}`;
  } catch (e) { failure = `Nominatim: ${(e as Error).message}`; }
  console.error('nominatim fallback:', failure);
  return { ...(await transitousGeocode(env, q)), note: failure };
}

const ORM_STYLES = new Set(['standard', 'maxspeed', 'electrification']);

async function proxyTile(env: Env, ctx: { waitUntil(p: Promise<unknown>): void }, cacheId: string, url: string): Promise<Response> {
  const cacheKey = new Request(`https://tile-cache.invalid/${cacheId}`);
  const cache = (caches as any).default as Cache | undefined;
  const hit = await cache?.match(cacheKey);
  if (hit) return hit;
  const upstream = await fetch(url, { headers: { 'user-agent': userAgent(env) } });
  // Stop on 429 and pass it on; never retry aggressively.
  if (!upstream.ok) return new Response(null, { status: upstream.status, headers: { 'cache-control': 'no-store' } });
  const res = new Response(upstream.body, { headers: { 'content-type': upstream.headers.get('content-type') ?? 'image/png', 'cache-control': 'public, max-age=604800' } });
  if (cache) ctx.waitUntil(cache.put(cacheKey, res.clone()));
  return res;
}

const tileOk = (z: number, x: number, y: number) => Number.isInteger(z) && z >= 0 && z <= 19 && x >= 0 && y >= 0 && x < 2 ** z && y < 2 ** z;

/**
 * OpenRailwayMap raster tiles. Their policy requires apps to be public without registration,
 * so this is off unless ORM_ENABLED=true (e.g. after the operators approve).
 */
export async function railTile(env: Env, ctx: { waitUntil(p: Promise<unknown>): void }, style: string, z: number, x: number, y: number): Promise<Response> {
  if (env.ORM_ENABLED !== 'true') return new Response('OpenRailwayMap overlay disabled', { status: 403 });
  if (!ORM_STYLES.has(style) || !tileOk(z, x, y)) return new Response('Bad tile', { status: 400 });
  const base = (env.ORM_TILE_URL ?? 'https://tiles.openrailwaymap.org').replace(/\/$/, '');
  return proxyTile(env, ctx, `orm/${style}/${z}/${x}/${y}`, `${base}/${style}/${z}/${x}/${y}.png`);
}

/** ÖPNVKarte (MeMoMaps) raster tiles, free with attribution; cached at the edge to keep load light. */
export async function transportTile(env: Env, ctx: { waitUntil(p: Promise<unknown>): void }, z: number, x: number, y: number): Promise<Response> {
  if (!tileOk(z, x, y) || z > 18) return new Response('Bad tile', { status: 400 });
  const base = (env.OPNV_TILE_URL ?? 'https://tile.memomaps.de/tilegen').replace(/\/$/, '');
  return proxyTile(env, ctx, `opnv/${z}/${x}/${y}`, `${base}/${z}/${x}/${y}.png`);
}

export function features(env: Env) {
  return { orm: env.ORM_ENABLED === 'true', nominatim: env.NOMINATIM_ENABLED !== 'false', railProfiles: RAIL_PROFILES };
}

function safeMessage(body: string): string {
  try { const j = JSON.parse(body); return String(j.message ?? j.error ?? j.status_message ?? '').slice(0, 200); } catch { return body.slice(0, 200); }
}

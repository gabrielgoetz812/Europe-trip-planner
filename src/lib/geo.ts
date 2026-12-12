import { Geodesic } from 'geographiclib-geodesic';
import type { LineString, LngLat } from './types';

/**
 * Distances use Karney's algorithm on the WGS84 ellipsoid (GeographicLib), accurate to
 * well under a millimetre. This is "an equivalent" of turf.length but without the up-to-0.5%
 * error of turf's spherical haversine formula.
 */
const WGS84 = Geodesic.WGS84;

export function pointDistanceM(a: LngLat, b: LngLat): number {
  if (a[0] === b[0] && a[1] === b[1]) return 0;
  return WGS84.Inverse(a[1], a[0], b[1], b[0], Geodesic.DISTANCE).s12 ?? 0;
}

/** Geodesic length of a LineString in metres: sum of ellipsoidal geodesic segment lengths. */
export function lineLengthM(line: LineString): number {
  if (!line || line.coordinates.length < 2) return 0;
  let sum = 0;
  const c = line.coordinates;
  for (let i = 1; i < c.length; i++) sum += pointDistanceM(c[i - 1], c[i]);
  return sum;
}

/** Straight-line (great-circle) distance between the first and last vertex. */
export function straightLineM(line: LineString): number {
  const c = line.coordinates;
  if (c.length < 2) return 0;
  return pointDistanceM(c[0], c[c.length - 1]);
}

/** Relative difference between geometry length and a routing engine's summary distance. */
export function engineDiscrepancy(distanceM: number, engineM: number | null | undefined): number | null {
  if (engineM == null || !isFinite(engineM) || engineM <= 0) return null;
  return Math.abs(distanceM - engineM) / engineM;
}

export const ENGINE_DIFF_THRESHOLD = 0.02;
export const RATIO_REVIEW_THRESHOLD = 2.0;

export interface DistanceCheck {
  distance_m: number;
  straight_m: number;
  ratio: number | null;
  engineDiff: number | null;
  flags: string[];
}

export function checkLeg(line: LineString, engineM?: number | null): DistanceCheck {
  const distance_m = lineLengthM(line);
  const straight_m = straightLineM(line);
  const ratio = straight_m > 0 ? distance_m / straight_m : null;
  const engineDiff = engineDiscrepancy(distance_m, engineM);
  const flags: string[] = [];
  if (engineDiff != null && engineDiff > ENGINE_DIFF_THRESHOLD)
    flags.push(`Engine distance differs by ${(engineDiff * 100).toFixed(1)}%`);
  if (ratio != null && ratio > RATIO_REVIEW_THRESHOLD)
    flags.push(`Route is ${ratio.toFixed(2)}× the straight line; review`);
  if (ratio != null && ratio < 0.999) flags.push('Route shorter than straight line (geometry error)');
  return { distance_m, straight_m, ratio, engineDiff, flags };
}

/**
 * True when a timetable geometry has any straight segment longer than maxSegM (default 10 km).
 * Shaped rail/coach geometry from Transitous has segments of a few km at most; a long straight
 * segment means stop-to-stop (or partly unshaped) geometry that should be re-routed.
 */
export function hasLongStraightSegment(line: LineString, maxSegM = 10_000): boolean {
  const c = line.coordinates;
  for (let i = 1; i < c.length; i++) if (pointDistanceM(c[i - 1], c[i]) > maxSegM) return true;
  return false;
}

/** Decode a Google-style encoded polyline with the given precision (MOTIS uses 6 in v5). */
export function decodePolyline(str: string, precision = 6): LngLat[] {
  const factor = Math.pow(10, precision);
  const out: LngLat[] = [];
  let index = 0, lat = 0, lng = 0;
  while (index < str.length) {
    for (const which of [0, 1]) {
      let result = 0, shift = 0, b: number;
      do {
        b = str.charCodeAt(index++) - 63;
        result |= (b & 0x1f) << shift;
        shift += 5;
      } while (b >= 0x20);
      const delta = result & 1 ? ~(result >> 1) : result >> 1;
      if (which === 0) lat += delta; else lng += delta;
    }
    out.push([lng / factor, lat / factor]);
  }
  return out;
}

export function encodePolyline(coords: LngLat[], precision = 6): string {
  const factor = Math.pow(10, precision);
  let out = '', pLat = 0, pLng = 0;
  const enc = (v: number) => {
    v = v < 0 ? ~(v << 1) : v << 1;
    let s = '';
    while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; }
    return s + String.fromCharCode(v + 63);
  };
  for (const [lng, lat] of coords) {
    const iLat = Math.round(lat * factor), iLng = Math.round(lng * factor);
    out += enc(iLat - pLat) + enc(iLng - pLng);
    pLat = iLat; pLng = iLng;
  }
  return out;
}

export const KM_PER_MILE = 1.609344;
export function formatDistance(m: number, units: 'km' | 'mi'): string {
  const km = m / 1000;
  const v = units === 'km' ? km : km / KM_PER_MILE;
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)} ${units}`;
}

/** Points along the ellipsoidal geodesic from a to b, every ~stepM metres (for drawing flights). */
export function geodesicDensify(a: LngLat, b: LngLat, stepM = 20000): LngLat[] {
  const line = WGS84.InverseLine(a[1], a[0], b[1], b[0]);
  const total = line.s13 ?? 0;
  const n = Math.max(1, Math.ceil(total / stepM));
  const out: LngLat[] = [];
  for (let i = 0; i <= n; i++) {
    const p = line.Position((total * i) / n, Geodesic.STANDARD | Geodesic.LONG_UNROLL);
    out.push([p.lon2!, p.lat2!]);
  }
  return out;
}

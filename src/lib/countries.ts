import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import type { LngLat, LineString } from './types';

interface CountryFeature {
  type: 'Feature';
  properties: { iso: string; name: string };
  geometry: { type: 'Polygon' | 'MultiPolygon'; coordinates: any };
  bbox?: [number, number, number, number];
}
export interface CountryIndex { features: CountryFeature[]; }

function bboxOf(coords: any, b = [Infinity, Infinity, -Infinity, -Infinity]): number[] {
  if (typeof coords[0] === 'number') {
    b[0] = Math.min(b[0], coords[0]); b[1] = Math.min(b[1], coords[1]);
    b[2] = Math.max(b[2], coords[0]); b[3] = Math.max(b[3], coords[1]);
  } else for (const c of coords) bboxOf(c, b);
  return b;
}

export function buildCountryIndex(fc: { features: CountryFeature[] }): CountryIndex {
  const features = fc.features.map((f) => ({ ...f, bbox: bboxOf(f.geometry.coordinates) as [number, number, number, number] }));
  // Small countries first so enclaves (VA, SM) win over their surrounding country.
  features.sort((a, b) => (a.bbox[2] - a.bbox[0]) * (a.bbox[3] - a.bbox[1]) - (b.bbox[2] - b.bbox[0]) * (b.bbox[3] - b.bbox[1]));
  return { features };
}

/** Country containing p. Coastal points that fall just outside the generalised outline snap to the nearest country within maxSnapKm. */
export function countryAt(index: CountryIndex, p: LngLat, maxSnapKm = 15): { iso: string; name: string } | null {
  for (const f of index.features) {
    const b = f.bbox!;
    if (p[0] < b[0] || p[0] > b[2] || p[1] < b[1] || p[1] > b[3]) continue;
    if (booleanPointInPolygon(p, f as any)) return f.properties;
  }
  if (maxSnapKm <= 0) return null;
  const pad = maxSnapKm / 80; // degrees, generous
  let best: { d: number; props: { iso: string; name: string } } | null = null;
  for (const f of index.features) {
    const b = f.bbox!;
    if (p[0] < b[0] - pad * 1.6 || p[0] > b[2] + pad * 1.6 || p[1] < b[1] - pad || p[1] > b[3] + pad) continue;
    const d = distToFeatureKm(p, f.geometry);
    if (d <= maxSnapKm && (!best || d < best.d)) best = { d, props: f.properties };
  }
  return best?.props ?? null;
}

function distToFeatureKm(p: LngLat, g: CountryFeature['geometry']): number {
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  const kx = 111.32 * Math.cos((p[1] * Math.PI) / 180), ky = 110.57;
  let min = Infinity;
  for (const poly of polys) for (const ring of poly) for (let i = 1; i < ring.length; i++) {
    const ax = (ring[i - 1][0] - p[0]) * kx, ay = (ring[i - 1][1] - p[1]) * ky;
    const bx = (ring[i][0] - p[0]) * kx, by = (ring[i][1] - p[1]) * ky;
    const dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    min = Math.min(min, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return min;
}

/** Countries crossed by a line, in order, sampled every ~stepM metres. */
export function countriesAlong(index: CountryIndex, line: LineString, stepM = 5000): string[] {
  const out: string[] = [];
  const push = (iso: string | undefined) => { if (iso && out[out.length - 1] !== iso) out.push(iso); };
  const c = line.coordinates;
  for (let i = 0; i < c.length; i++) {
    push(countryAt(index, c[i], 2)?.iso);
    if (i + 1 < c.length) {
      const [x1, y1] = c[i], [x2, y2] = c[i + 1];
      const approxM = Math.hypot((x2 - x1) * 111320 * Math.cos((y1 * Math.PI) / 180), (y2 - y1) * 110540);
      const n = Math.floor(approxM / stepM);
      for (let k = 1; k <= n; k++) {
        const t = k / (n + 1);
        push(countryAt(index, [x1 + (x2 - x1) * t, y1 + (y2 - y1) * t], 2)?.iso);
      }
    }
  }
  return out;
}

/**
 * Split a leg's geodesic length by country. Returns metres per ISO code.
 * Each segment is sampled; length is assigned to the country at each sample's midpoint.
 */
export function lengthByCountry(index: CountryIndex, line: LineString, segLen: (a: LngLat, b: LngLat) => number, stepM = 2000): Record<string, number> {
  const out: Record<string, number> = {};
  const c = line.coordinates;
  for (let i = 0; i + 1 < c.length; i++) {
    const a = c[i], b = c[i + 1];
    const total = segLen(a, b);
    const n = Math.max(1, Math.ceil(total / stepM));
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n;
      const mid: LngLat = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      const iso = countryAt(index, mid, 2)?.iso ?? 'sea';
      out[iso] = (out[iso] ?? 0) + total / n;
    }
  }
  return out;
}

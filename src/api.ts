import type { Leg, Marker, Stay, Trip, TripBundle, LngLat, LineString } from './lib/types';

export class ApiError extends Error {
  constructor(public status: number, message: string, public body: any) { super(message); }
}

async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: body !== undefined ? { 'content-type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError(0, 'Network error (offline?)', null);
  }
  // Cloudflare Access redirects to its login page when the session expires.
  if (res.redirected && new URL(res.url).hostname.endsWith('cloudflareaccess.com')) {
    location.reload();
    throw new ApiError(401, 'Signed out', null);
  }
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) throw new ApiError(res.status, data?.error ?? `HTTP ${res.status}`, data);
  return data as T;
}

type Coll = 'legs' | 'markers' | 'stays';

export const api = {
  me: () => req<{ email: string }>('GET', '/api/me'),
  trips: () => req<Trip[]>('GET', '/api/trips'),
  createTrip: (t: Partial<Trip>) => req<Trip>('POST', '/api/trips', t),
  updateTrip: (t: Partial<Trip> & { id: string; version: number }) => req<Trip>('PUT', `/api/trips/${t.id}`, t),
  bundle: (tripId: string) => req<TripBundle>('GET', `/api/trips/${tripId}`),
  create: <T>(tripId: string, coll: Coll, body: Partial<T>) => req<T>('POST', `/api/trips/${tripId}/${coll}`, body),
  update: <T>(coll: Coll, id: string, body: Partial<T> & { version: number }) => req<T>('PUT', `/api/${coll}/${id}`, body),
  remove: <T>(coll: Coll, id: string) => req<T>('DELETE', `/api/${coll}/${id}`),
  restore: <T>(coll: Coll, id: string) => req<T>('POST', `/api/${coll}/${id}/restore`),
  setSetting: (tripId: string, key: string, value: string | null) => req('PUT', `/api/trips/${tripId}/settings/${encodeURIComponent(key)}`, { value }),
  reorder: (tripId: string, ids: string[]) => req('PUT', `/api/trips/${tripId}/leg-order`, { ids }),
  changes: (tripId: string) => req<any[]>('GET', `/api/trips/${tripId}/changes`),
  revert: (changeId: number) => req('POST', `/api/changes/${changeId}/revert`),

  railRoute: (points: LngLat[], profile = 'all_tracks') => req<RouteResult>('POST', '/api/route/rail', { points, profile }),
  railMatch: (points: LngLat[], profile = 'all_tracks') => req<RouteResult>('POST', '/api/route/rail-match', { points, profile }),
  roadRoute: (points: LngLat[], costing: 'auto' | 'bus' | 'pedestrian', ferry = false) => req<RouteResult>('POST', '/api/route/road', { points, costing, ferry }),
  plan: (params: Record<string, string>) => req<any>('GET', `/api/transit/plan?${new URLSearchParams(params)}`),
  geocode: (q: string) => req<any>('GET', `/api/geocode?q=${encodeURIComponent(q)}`),
};

export interface RouteResult {
  geometry: LineString;
  distance_m: number;
  engine_distance_m: number;
  engine: 'openrailrouting' | 'valhalla';
  note?: string;
  cached: boolean;
}

export type { Leg, Marker, Stay };

import type { Env } from './env';
import { userAgent, HttpError } from './env';

const now = () => Date.now();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function sha256(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Minimum spacing between requests to each upstream, in ms. */
export const MIN_INTERVAL: Record<string, number> = {
  valhalla: 1000,        // FOSSGIS: max 1 request/second
  openrailrouting: 1000, // public demo instance: be gentle
  transitous: 1000,
  'transitous-geocode': 500,
  photon: 500,
  nominatim: 1000,       // Nominatim policy: max 1 request/second
};

/** Daily soft caps. Transitous treats >~720 /plan requests per 24 h as high load; stay well below. */
export const DAILY_CAP: Record<string, number> = { transitous: 500 };

/**
 * Reserve the next request slot for a service. D1 serialises writes, so this acts as a
 * global FIFO queue across Worker isolates: each caller gets a slot MIN_INTERVAL after the last.
 */
async function waitForSlot(env: Env, service: string) {
  const interval = MIN_INTERVAL[service] ?? 1000;
  const t = now();
  const row = await env.DB.prepare(
    `INSERT INTO rate_limits (service, next_at) VALUES (?1, ?2 + ?3)
     ON CONFLICT(service) DO UPDATE SET next_at = MAX(next_at, ?2) + ?3
     RETURNING next_at`,
  ).bind(service, t, interval).first<{ next_at: number }>();
  const startAt = (row?.next_at ?? t + interval) - interval;
  const wait = startAt - now();
  if (wait > 20000) throw new HttpError(429, `${service} queue is full; try again shortly`);
  if (wait > 0) await sleep(wait);
}

async function countDaily(env: Env, service: string) {
  const cap = DAILY_CAP[service];
  if (!cap) return;
  const day = new Date().toISOString().slice(0, 10);
  const row = await env.DB.prepare(
    `INSERT INTO usage_counters (service, day, count) VALUES (?1, ?2, 1)
     ON CONFLICT(service, day) DO UPDATE SET count = count + 1 RETURNING count`,
  ).bind(service, day).first<{ count: number }>();
  if ((row?.count ?? 0) > cap) throw new HttpError(429, `Daily limit for ${service} reached (${cap}); try again tomorrow`);
}

export interface CachedResult { status: number; body: string; cached: boolean; }

/**
 * Fetch an upstream with caching (D1, keyed by a hash of service + request) and rate limiting.
 * Only successful responses are cached.
 */
export async function cachedFetch(env: Env, service: string, url: string, init: RequestInit = {}, ttlSeconds = 60 * 60 * 24 * 30): Promise<CachedResult> {
  const key = await sha256(`${service}\n${init.method ?? 'GET'}\n${url}\n${typeof init.body === 'string' ? init.body : ''}`);
  const hit = await env.DB.prepare(`SELECT status, body, expires_at FROM api_cache WHERE key = ?`).bind(key).first<{ status: number; body: string; expires_at: string | null }>();
  if (hit && (!hit.expires_at || hit.expires_at > new Date().toISOString())) return { status: hit.status, body: hit.body, cached: true };

  await countDaily(env, service);
  await waitForSlot(env, service);
  let res: Response;
  try {
    res = await fetch(url, { ...init, headers: { 'user-agent': userAgent(env), accept: 'application/json', ...(init.headers ?? {}) } });
  } catch (e) {
    console.error(`${service} fetch failed:`, (e as Error).message);
    throw new HttpError(502, `${service} is unreachable (${(e as Error).message})`);
  }
  const body = await res.text();
  if (res.ok) {
    const expires = new Date(Date.now() + ttlSeconds * 1000).toISOString();
    try {
      await env.DB.prepare(`INSERT OR REPLACE INTO api_cache (key, service, body, status, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)`)
        .bind(key, service, body, res.status, new Date().toISOString(), expires).run();
    } catch { /* body too large for a D1 row; serve uncached */ }
  }
  return { status: res.status, body, cached: false };
}

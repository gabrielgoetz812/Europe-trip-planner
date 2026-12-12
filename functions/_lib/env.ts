export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  APP_NAME: string;
  APP_VERSION: string;
  CONTACT?: string;               // contact email/URL for upstream User-Agent strings
  ACCESS_TEAM_DOMAIN?: string;    // e.g. myteam.cloudflareaccess.com
  ACCESS_AUD_PROD?: string;       // AUD tag of the production Access app (<project>.pages.dev)
  ACCESS_AUD_PREVIEW?: string;    // AUD tag of the preview Access app (*.<project>.pages.dev)
  ACCESS_AUD?: string;            // legacy: comma-separated AUD tags
  ALLOWED_EMAILS?: string;        // optional comma-separated allowlist checked after the JWT
  DEV_USER_EMAIL?: string;        // local dev only: bypass Access when the request is from localhost
  OPENRAILROUTING_URL?: string;   // default https://routing.openrailrouting.org
  VALHALLA_URL?: string;          // default https://valhalla1.openstreetmap.de
  TRANSITOUS_URL?: string;        // default https://api.transitous.org
  TRANSITOUS_PLAN_PATH?: string;  // default /api/v6/plan (MOTIS v2.11.4, verified 2026-12-12)
  PHOTON_URL?: string;            // default https://photon.komoot.io
  ORM_ENABLED?: string;           // "true" only if OpenRailwayMap operators approve use by this private app
  ORM_TILE_URL?: string;          // default https://tiles.openrailwaymap.org
  NOMINATIM_ENABLED?: string;     // "false" switches Nominatim off without a code change (policy requirement)
  NOMINATIM_URL?: string;         // default https://nominatim.openstreetmap.org
  OPNV_TILE_URL?: string;         // default https://tile.memomaps.de/tilegen
}

export type Ctx = EventContext<Env, string, { email: string }>;

export function userAgent(env: Env): string {
  return `${env.APP_NAME}/${env.APP_VERSION} (+${env.CONTACT ?? 'contact-not-set'})`;
}

export const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });

export class HttpError extends Error {
  constructor(public status: number, message: string, public body?: unknown) { super(message); }
}

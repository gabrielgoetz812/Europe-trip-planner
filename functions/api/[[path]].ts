import { json, HttpError, type Env } from '../_lib/env';
import * as data from '../_lib/data';
import * as routing from '../_lib/routing';

type Handler = (p: Record<string, string>, ctx: EventContext<Env, string, { email: string }>) => Promise<Response>;
const routes: [string, RegExp, Handler][] = [];
const route = (method: string, pattern: string, h: Handler) =>
  routes.push([method, new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), h]);
const body = async (ctx: EventContext<Env, string, any>) => {
  try { return await ctx.request.json<any>(); } catch { throw new HttpError(400, 'Invalid JSON body'); }
};
const ENT = new Set(['legs', 'markers', 'stays']);
const entity = (e: string) => { if (!ENT.has(e)) throw new HttpError(404, 'Unknown collection'); return e as 'legs' | 'markers' | 'stays'; };

route('GET', '/api/me', async (_p, ctx) => json({ email: ctx.data.email, features: routing.features(ctx.env) }));

// ---- Trips ----
route('GET', '/api/trips', async (_p, ctx) =>
  json((await ctx.env.DB.prepare(`SELECT * FROM trips WHERE deleted_at IS NULL ORDER BY created_at`).all()).results));
route('POST', '/api/trips', async (_p, ctx) => json(await data.createRow(ctx.env, 'trips', null, await body(ctx), ctx.data.email), 201));
route('GET', '/api/trips/:id', async (p, ctx) => json(await data.getBundle(ctx.env, p.id)));
route('PUT', '/api/trips/:id', async (p, ctx) => json(await data.updateRow(ctx.env, 'trips', p.id, await body(ctx), ctx.data.email)));
route('PUT', '/api/trips/:id/settings/:key', async (p, ctx) => {
  const b = await body(ctx);
  await data.setSetting(ctx.env, p.id, decodeURIComponent(p.key), b.value == null ? null : String(b.value), ctx.data.email);
  return json({ ok: true });
});
route('PUT', '/api/trips/:id/leg-order', async (p, ctx) => {
  const b = await body(ctx);
  if (!Array.isArray(b.ids)) throw new HttpError(400, 'ids required');
  await data.reorderLegs(ctx.env, p.id, b.ids, ctx.data.email);
  return json({ ok: true });
});
route('GET', '/api/trips/:id/changes', async (p, ctx) => json(await data.listChanges(ctx.env, p.id)));
route('POST', '/api/changes/:cid/revert', async (p, ctx) => json(await data.revertChange(ctx.env, Number(p.cid), ctx.data.email)));

// ---- Legs / markers / stays ----
route('POST', '/api/trips/:id/:entity', async (p, ctx) => json(await data.createRow(ctx.env, entity(p.entity), p.id, await body(ctx), ctx.data.email), 201));
route('PUT', '/api/:entity/:id', async (p, ctx) => json(await data.updateRow(ctx.env, entity(p.entity), p.id, await body(ctx), ctx.data.email)));
route('DELETE', '/api/:entity/:id', async (p, ctx) => json(await data.setDeleted(ctx.env, entity(p.entity), p.id, true, ctx.data.email)));
route('POST', '/api/:entity/:id/restore', async (p, ctx) => json(await data.setDeleted(ctx.env, entity(p.entity), p.id, false, ctx.data.email)));

// ---- Routing proxies ----
route('POST', '/api/route/rail', async (_p, ctx) => { const b = await body(ctx); return json(await routing.railRoute(ctx.env, b.points, b.profile)); });
route('POST', '/api/route/rail-match', async (_p, ctx) => { const b = await body(ctx); return json(await routing.railMatch(ctx.env, b.points, b.profile, b.accuracy)); });
route('POST', '/api/route/road', async (_p, ctx) => { const b = await body(ctx); return json(await routing.roadRoute(ctx.env, b.points, b.costing, !!b.ferry)); });
route('GET', '/api/transit/plan', async (_p, ctx) => {
  const r = await routing.transitPlan(ctx.env, new URL(ctx.request.url).searchParams);
  return new Response(r.body, { status: r.status >= 400 ? 502 : 200, headers: { 'content-type': 'application/json', 'x-cache': r.cached ? 'hit' : 'miss' } });
});
route('GET', '/api/geocode', async (_p, ctx) => {
  const u = new URL(ctx.request.url);
  const r = await routing.geocode(ctx.env, u.searchParams.get('q') ?? '', u.searchParams.get('lang') ?? 'en');
  return new Response(r.body, { headers: { 'content-type': 'application/json', 'x-geocoder': r.source, ...(r.note ? { 'x-geocoder-note': r.note.slice(0, 200) } : {}) } });
});
route('GET', '/api/geocode/nominatim', async (_p, ctx) => {
  const r = await routing.nominatim(ctx.env, new URL(ctx.request.url).searchParams.get('q') ?? '');
  return new Response(r.body, { headers: { 'content-type': 'application/json', 'x-geocoder': r.source, ...(r.note ? { 'x-geocoder-note': r.note.slice(0, 200) } : {}) } });
});
route('GET', '/api/tiles/orm/:style/:z/:x/:y', async (p, ctx) =>
  routing.railTile(ctx.env, ctx, p.style, +p.z, +p.x, +p.y.replace(/\.png$/, '')));
route('GET', '/api/tiles/transport/:z/:x/:y', async (p, ctx) =>
  routing.transportTile(ctx.env, ctx, +p.z, +p.x, +p.y.replace(/\.png$/, '')));

export const onRequest: PagesFunction<Env, string, { email: string }> = async (ctx) => {
  const url = new URL(ctx.request.url);
  for (const [method, re, h] of routes) {
    if (method !== ctx.request.method) continue;
    const m = url.pathname.match(re);
    if (m) return h(m.groups ?? {}, ctx);
  }
  return json({ error: 'Not found' }, 404);
};

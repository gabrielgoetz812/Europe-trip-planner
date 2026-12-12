import type { Env } from './env';
import { HttpError } from './env';
import { lineLengthM } from '../../src/lib/geo';

type Entity = 'trips' | 'legs' | 'markers' | 'stays';

const COLUMNS: Record<Entity, string[]> = {
  trips: ['name', 'start_date', 'end_date'],
  legs: ['seq', 'mode', 'from_name', 'from_lat', 'from_lng', 'to_name', 'to_lat', 'to_lng', 'depart_at', 'arrive_at',
    'timezone_from', 'timezone_to', 'geometry', 'original_geometry', 'engine_distance_m', 'method', 'source', 'operator',
    'service_name', 'booking_ref', 'cost_amount', 'cost_currency', 'notes', 'color'],
  markers: ['lat', 'lng', 'name', 'category', 'icon', 'color', 'notes', 'date_from', 'date_to', 'link'],
  stays: ['marker_id', 'check_in', 'check_out', 'country_code', 'notes'],
};
const JSON_COLS = new Set(['geometry', 'original_geometry']);
export const ENTITIES = Object.keys(COLUMNS) as Entity[];

const nowIso = () => new Date().toISOString();

export function decodeRow(row: any) {
  if (!row) return row;
  for (const c of JSON_COLS) if (typeof row[c] === 'string') row[c] = JSON.parse(row[c]);
  return row;
}

function encodeValue(col: string, v: unknown) {
  if (v === undefined) return null;
  if (JSON_COLS.has(col)) return v == null ? null : JSON.stringify(v);
  return v as any;
}

function validateGeometry(g: any) {
  if (!g || g.type !== 'LineString' || !Array.isArray(g.coordinates) || g.coordinates.length < 2)
    throw new HttpError(400, 'geometry must be a LineString with at least 2 points');
  for (const c of g.coordinates)
    if (!Array.isArray(c) || c.length < 2 || !isFinite(c[0]) || !isFinite(c[1]) || Math.abs(c[0]) > 180 || Math.abs(c[1]) > 90)
      throw new HttpError(400, 'geometry has an invalid coordinate');
}

async function log(env: Env, tripId: string, entity: string, id: string, action: string, before: unknown, after: unknown, by: string) {
  await env.DB.prepare(`INSERT INTO change_log (trip_id, entity, entity_id, action, before_json, after_json, at, by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(tripId, entity, id, action, before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null, nowIso(), by).run();
}

export async function getRow(env: Env, entity: Entity, id: string) {
  return decodeRow(await env.DB.prepare(`SELECT * FROM ${entity} WHERE id = ?`).bind(id).first());
}

export async function createRow(env: Env, entity: Entity, tripId: string | null, body: any, by: string) {
  const id = typeof body.id === 'string' && /^[\w-]{8,64}$/.test(body.id) ? body.id : crypto.randomUUID();
  const t = nowIso();
  const cols = COLUMNS[entity].filter((c) => body[c] !== undefined);
  const values: any[] = cols.map((c) => encodeValue(c, body[c]));
  const extra: Record<string, any> = { id, created_at: t, updated_at: t, updated_by: by, version: 1 };
  if (entity !== 'trips') extra.trip_id = tripId;
  if (entity === 'legs') {
    validateGeometry(body.geometry);
    extra.distance_m = lineLengthM(body.geometry); // always computed from geometry, never trusted from the client
    if (body.seq === undefined) {
      const r = await env.DB.prepare(`SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM legs WHERE trip_id = ? AND deleted_at IS NULL`).bind(tripId).first<{ n: number }>();
      cols.push('seq'); values.push(r?.n ?? 1);
    }
  }
  const allCols = [...cols, ...Object.keys(extra)];
  const allVals = [...values, ...Object.values(extra)];
  await env.DB.prepare(`INSERT INTO ${entity} (${allCols.join(', ')}) VALUES (${allCols.map(() => '?').join(', ')})`).bind(...allVals).run();
  const row = await getRow(env, entity, id);
  await log(env, entity === 'trips' ? id : tripId!, entity, id, 'create', null, row, by);
  return row;
}

/** Update with optimistic concurrency: the client must send the version it edited. Stale → 409 with the current row. */
export async function updateRow(env: Env, entity: Entity, id: string, body: any, by: string) {
  const before = await getRow(env, entity, id);
  if (!before) throw new HttpError(404, 'Not found');
  if (typeof body.version !== 'number') throw new HttpError(400, 'version is required');
  if (body.version !== before.version) throw new HttpError(409, 'This item was changed by someone else', { current: before });
  const cols = COLUMNS[entity].filter((c) => body[c] !== undefined);
  const sets = cols.map((c) => `${c} = ?`);
  const vals: any[] = cols.map((c) => encodeValue(c, body[c]));
  if (entity === 'legs' && body.geometry !== undefined) {
    validateGeometry(body.geometry);
    sets.push('distance_m = ?'); vals.push(lineLengthM(body.geometry));
  }
  sets.push('updated_at = ?', 'updated_by = ?', 'version = version + 1');
  vals.push(nowIso(), by);
  const res = await env.DB.prepare(`UPDATE ${entity} SET ${sets.join(', ')} WHERE id = ? AND version = ?`).bind(...vals, id, body.version).run();
  if (!res.meta.changes) throw new HttpError(409, 'This item was changed by someone else', { current: await getRow(env, entity, id) });
  const after = await getRow(env, entity, id);
  await log(env, entity === 'trips' ? id : before.trip_id, entity, id, 'update', before, after, by);
  return after;
}

export async function setDeleted(env: Env, entity: Entity, id: string, deleted: boolean, by: string) {
  const before = await getRow(env, entity, id);
  if (!before) throw new HttpError(404, 'Not found');
  await env.DB.prepare(`UPDATE ${entity} SET deleted_at = ?, updated_at = ?, updated_by = ?, version = version + 1 WHERE id = ?`)
    .bind(deleted ? nowIso() : null, nowIso(), by, id).run();
  const after = await getRow(env, entity, id);
  await log(env, entity === 'trips' ? id : before.trip_id, entity, id, deleted ? 'delete' : 'restore', before, after, by);
  return after;
}

export async function getBundle(env: Env, tripId: string) {
  const trip = await getRow(env, 'trips', tripId);
  if (!trip || trip.deleted_at) throw new HttpError(404, 'Trip not found');
  const [legs, markers, stays, settings] = await env.DB.batch([
    env.DB.prepare(`SELECT * FROM legs WHERE trip_id = ? AND deleted_at IS NULL ORDER BY seq`).bind(tripId),
    env.DB.prepare(`SELECT * FROM markers WHERE trip_id = ? AND deleted_at IS NULL`).bind(tripId),
    env.DB.prepare(`SELECT * FROM stays WHERE trip_id = ? AND deleted_at IS NULL`).bind(tripId),
    env.DB.prepare(`SELECT key, value FROM settings WHERE trip_id = ?`).bind(tripId),
  ]);
  return {
    trip,
    legs: (legs.results as any[]).map(decodeRow),
    markers: markers.results,
    stays: stays.results,
    settings: Object.fromEntries((settings.results as any[]).map((r) => [r.key, r.value])),
  };
}

export async function reorderLegs(env: Env, tripId: string, ids: string[], by: string) {
  const t = nowIso();
  await env.DB.batch(ids.map((id, i) =>
    env.DB.prepare(`UPDATE legs SET seq = ?, updated_at = ?, updated_by = ?, version = version + 1 WHERE id = ? AND trip_id = ?`).bind(i + 1, t, by, id, tripId)));
  await log(env, tripId, 'legs', '*', 'reorder', null, ids, by);
}

export async function setSetting(env: Env, tripId: string, key: string, value: string | null, by: string) {
  const before = await env.DB.prepare(`SELECT value FROM settings WHERE trip_id = ? AND key = ?`).bind(tripId, key).first();
  await env.DB.prepare(`INSERT INTO settings (trip_id, key, value, updated_at, updated_by) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(trip_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
    .bind(tripId, key, value, nowIso(), by).run();
  await log(env, tripId, 'settings', key, 'update', before, { value }, by);
}

export async function listChanges(env: Env, tripId: string, limit = 100) {
  const r = await env.DB.prepare(`SELECT id, entity, entity_id, action, at, by, before_json, after_json FROM change_log WHERE trip_id = ? ORDER BY id DESC LIMIT ?`).bind(tripId, limit).all();
  return r.results;
}

/** Restore an entity to the "before" state of a change-log entry. */
export async function revertChange(env: Env, changeId: number, by: string) {
  const c = await env.DB.prepare(`SELECT * FROM change_log WHERE id = ?`).bind(changeId).first<any>();
  if (!c) throw new HttpError(404, 'Change not found');
  const entity = c.entity as Entity;
  if (!ENTITIES.includes(entity)) throw new HttpError(400, 'This change cannot be reverted');
  const current = await getRow(env, entity, c.entity_id);
  if (c.action === 'create') return setDeleted(env, entity, c.entity_id, true, by);
  const before = c.before_json ? JSON.parse(c.before_json) : null;
  if (!before || !current) throw new HttpError(400, 'Nothing to restore');
  const body = { ...before, version: current.version };
  const row = await updateRow(env, entity, c.entity_id, body, by);
  if (Boolean(before.deleted_at) !== Boolean(row.deleted_at)) return setDeleted(env, entity, c.entity_id, Boolean(before.deleted_at), by);
  return row;
}

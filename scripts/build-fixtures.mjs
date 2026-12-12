// Captures real routed legs into tests/fixtures/routed-legs.json for the fixture tests.
// Needs network access to the routing services. Run rarely: the public servers are shared.
//   CONTACT=you@example.com node scripts/build-fixtures.mjs
// Add `published_km` to a fixture by hand after checking the operator's published distance.
import { writeFileSync, readFileSync, existsSync } from 'node:fs';

const UA = `europe-trip-planner-fixtures/0.1 (+${process.env.CONTACT ?? 'contact-not-set'})`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LEGS = [
  { name: 'Munich Hbf → Augsburg Hbf (rail)', mode: 'train', points: [[11.5584, 48.1402], [10.8858, 48.3654]] },
  { name: 'Paris Gare de Lyon → Lyon Part-Dieu (rail)', mode: 'train', points: [[2.3733, 48.8443], [4.8596, 45.7606]] },
  { name: 'Madrid Atocha → Barcelona Sants (rail)', mode: 'train', points: [[-3.6908, 40.4066], [2.1406, 41.3792]] },
  { name: 'Lisboa Oriente → Porto Campanhã (rail)', mode: 'train', points: [[-9.0993, 38.7678], [-8.5856, 41.1489]] },
  { name: 'Berlin ZOB → Praha Florenc (coach, road)', mode: 'bus', points: [[13.2795, 52.5072], [14.4400, 50.0900]] },
  { name: 'Dublin → Galway (coach, road)', mode: 'bus', points: [[-6.2603, 53.3498], [-9.0568, 53.2707]] },
];

function decode(str, precision = 6) {
  const f = 10 ** precision, out = [];
  let i = 0, lat = 0, lng = 0;
  while (i < str.length) {
    for (const k of [0, 1]) {
      let r = 0, s = 0, b;
      do { b = str.charCodeAt(i++) - 63; r |= (b & 0x1f) << s; s += 5; } while (b >= 0x20);
      const d = r & 1 ? ~(r >> 1) : r >> 1;
      if (k === 0) lat += d; else lng += d;
    }
    out.push([lng / f, lat / f]);
  }
  return out;
}

const path = 'tests/fixtures/routed-legs.json';
const existing = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : [];
const out = [];
for (const leg of LEGS) {
  const prev = existing.find((e) => e.name === leg.name);
  try {
    let geometry, engine_distance_m, engine;
    if (leg.mode === 'train') {
      const qs = new URLSearchParams({ profile: 'all_tracks', points_encoded: 'false', instructions: 'false' });
      leg.points.forEach(([x, y]) => qs.append('point', `${y},${x}`));
      const j = await (await fetch(`https://routing.openrailrouting.org/route?${qs}`, { headers: { 'user-agent': UA } })).json();
      geometry = j.paths[0].points; engine_distance_m = j.paths[0].distance; engine = 'openrailrouting';
    } else {
      const body = { locations: leg.points.map(([lon, lat]) => ({ lat, lon })), costing: 'bus', directions_type: 'none' };
      const j = await (await fetch('https://valhalla1.openstreetmap.de/route', { method: 'POST', headers: { 'user-agent': UA, 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
      geometry = { type: 'LineString', coordinates: decode(j.trip.legs[0].shape) }; engine_distance_m = j.trip.summary.length * 1000; engine = 'valhalla';
    }
    out.push({ name: leg.name, mode: leg.mode, engine, engine_distance_m, published_km: prev?.published_km ?? null, captured: new Date().toISOString().slice(0, 10), geometry });
    console.log(`ok   ${leg.name}: ${(engine_distance_m / 1000).toFixed(1)} km`);
  } catch (e) {
    console.log(`fail ${leg.name}: ${e.message}`);
    if (prev) out.push(prev);
  }
  await sleep(1500); // stay under 1 request/second
}
writeFileSync(path, JSON.stringify(out));
console.log(`wrote ${out.length} fixtures to ${path}`);

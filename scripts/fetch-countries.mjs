// Downloads Natural Earth 1:50m admin-0 countries (public domain) and writes a
// trimmed Europe-area file to public/data/countries.geojson (ISO_A2 + name only,
// coordinates rounded to 4 decimals ≈ 11 m).
import { writeFileSync } from 'node:fs';
const URL = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson';
const res = await fetch(URL);
if (!res.ok) throw new Error(`HTTP ${res.status}`);
const src = await res.json();
// Bounding box covering Europe, Iceland, Turkey, Morocco and Cyprus.
const BBOX = [-32, 27, 45, 72];
const round = (c) => (typeof c[0] === 'number' ? [Math.round(c[0] * 1e4) / 1e4, Math.round(c[1] * 1e4) / 1e4] : c.map(round));
const inBox = (c) => (typeof c[0] === 'number' ? c[0] >= BBOX[0] && c[0] <= BBOX[2] && c[1] >= BBOX[1] && c[1] <= BBOX[3] : c.some(inBox));
const features = [];
for (const f of src.features) {
  if (!inBox(f.geometry.coordinates)) continue;
  const p = f.properties;
  // ISO_A2 is "-99" for France and Norway in Natural Earth; ISO_A2_EH fixes that.
  let iso = p.ISO_A2_EH && p.ISO_A2_EH !== '-99' ? p.ISO_A2_EH : p.ISO_A2;
  if (iso === '-99') iso = p.ADM0_A3 === 'KOS' ? 'XK' : p.ADM0_A3;
  let geom = f.geometry;
  // Drop far-away overseas polygons (e.g. French Guiana) so lookups stay European.
  if (geom.type === 'MultiPolygon') {
    const polys = geom.coordinates.filter((poly) => inBox(poly));
    geom = { type: 'MultiPolygon', coordinates: polys };
  }
  features.push({ type: 'Feature', properties: { iso, name: p.NAME_EN || p.NAME }, geometry: { type: geom.type, coordinates: round(geom.coordinates) } });
}
// Gibraltar is missing from the 1:50m set; take it from 1:10m (its days count toward Schengen since 2026-07-15).
const URL10 = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_0_countries.geojson';
const src10 = await (await fetch(URL10)).json();
// Microstates are too coarse at 1:50m, so use their 1:10m outlines (5 decimals ≈ 1 m).
const SMALL = new Set(['GI', 'VA', 'MC', 'SM', 'LI', 'AD', 'MT', 'LU']);
const round5 = (c) => (typeof c[0] === 'number' ? [Math.round(c[0] * 1e5) / 1e5, Math.round(c[1] * 1e5) / 1e5] : c.map(round5));
for (const f of src10.features) {
  const iso = f.properties.ISO_A2_EH ?? f.properties.ISO_A2;
  if (!SMALL.has(iso)) continue;
  const i = features.findIndex((x) => x.properties.iso === iso);
  const feat = { type: 'Feature', properties: { iso, name: f.properties.NAME_EN || f.properties.NAME }, geometry: { type: f.geometry.type, coordinates: round5(f.geometry.coordinates) } };
  if (i >= 0) features[i] = feat; else features.push(feat);
}
writeFileSync('public/data/countries.geojson', JSON.stringify({ type: 'FeatureCollection', source: 'Natural Earth 1:50m admin-0 countries (public domain), ' + URL, features }));
console.log(`wrote ${features.length} countries`);

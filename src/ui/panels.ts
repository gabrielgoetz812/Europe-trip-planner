import { h, toast, fmtDateTime, fmtDate, fmtDuration, who, ago, modal } from './dom';
import { store } from '../store';
import { api } from '../api';
import { MODES, isEstimate, type Leg, type Mode } from '../lib/types';
import { checkLeg, formatDistance, pointDistanceM } from '../lib/geo';
import { lengthByCountry, type CountryIndex } from '../lib/countries';
import { computeSchengen } from '../lib/schengen';
import { buildTimeline } from '../lib/timeline';
import { SCHENGEN_CONFIG, SCHENGEN_DISCLAIMER, ETIAS_URL, UK_NOTE, isSchengen } from '../lib/schengen-config';
import { toGPX, toGeoJSON, toCSV, toICS, importGeoJSON, importGPX, modeLabel } from '../lib/export';
import { editLeg, editMarker, methodBadge, modeBadge, legDetailFields, readLegDetails } from './editors';
import { estimateFlightMinutes, fmtMinutes } from '../lib/flight';
import { getMap, fitTo, OVERLAYS, isOverlayOn, setOverlay, setBasemap, setBorderEmphasis, CATEGORY_ICONS, type OverlayKey } from '../map';
import { BASEMAPS } from '../mapstyle';
import { routeForMode } from '../legs';
import type { LineString } from '../lib/types';

let countries: CountryIndex | null = null;
export const setCountryIndex = (c: CountryIndex) => (countries = c);
export let features = { orm: false, nominatim: true, railProfiles: ['all_tracks'] as string[] };
export const setFeatures = (f: typeof features) => (features = f);

const dist = (m: number) => formatDistance(m, store.units);
const countryName = (iso: string) => {
  if (iso === 'sea') return 'At sea / outside borders';
  try { return new Intl.DisplayNames(undefined, { type: 'region' }).of(iso) ?? iso; } catch { return iso; }
};

// Cache per-leg country splits; recompute only when the geometry changes.
const splitCache = new Map<string, { key: string; parts: Record<string, number> }>();
function legCountries(l: Leg): Record<string, number> {
  if (!countries) return {};
  const key = `${l.version}:${l.geometry.coordinates.length}`;
  const c = splitCache.get(l.id);
  if (c?.key === key) return c.parts;
  const parts = lengthByCountry(countries, l.geometry, pointDistanceM);
  splitCache.set(l.id, { key, parts });
  return parts;
}

// ---------------- Itinerary ----------------
export function itinerary(): HTMLElement {
  const legs = store.legs;
  const trip = store.trip;
  const byMode: Partial<Record<Mode, number>> = {};
  const byCountry: Record<string, number> = {};
  let total = 0, estimates = 0;
  for (const l of legs) {
    byMode[l.mode] = (byMode[l.mode] ?? 0) + l.distance_m;
    total += l.distance_m;
    if (isEstimate(l.method)) estimates += l.distance_m;
    // Flights overfly countries; they are left out of the per-country split.
    if (l.mode !== 'flight') for (const [iso, m] of Object.entries(legCountries(l))) byCountry[iso] = (byCountry[iso] ?? 0) + m;
  }
  const move = async (l: Leg, dir: -1 | 1) => {
    const ids = legs.map((x) => x.id);
    const i = ids.indexOf(l.id), j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    await api.reorder(trip!.id, ids);
    await store.refresh();
  };
  return h('div', { class: 'panel' },
    trip ? h('div', { class: 'trip-head' },
      h('h2', null, trip.name),
      h('div', { class: 'muted small' }, trip.start_date ? `${fmtDate(trip.start_date)} – ${fmtDate(trip.end_date)}` : 'No dates set', ' · ',
        h('button', { class: 'link', onclick: editTrip }, 'Edit trip'))) : null,
    legs.length === 0 ? h('p', { class: 'empty' }, 'No legs yet. Use “Draw leg” on the map, or search trains and buses.') : null,
    h('ol', { class: 'legs' }, legs.map((l, i) => {
      const c = checkLeg(l.geometry, l.engine_distance_m);
      const sel = store.selected?.kind === 'leg' && store.selected.id === l.id;
      return h('li', { class: 'leg' + (sel ? ' selected' : ''), onclick: () => { store.select({ kind: 'leg', id: l.id }); fitTo(l.geometry.coordinates); } },
        h('div', { class: 'leg-top' }, modeBadge(l.mode), h('span', { class: 'leg-title' }, `${l.from_name || 'Start'} → ${l.to_name || 'End'}`)),
        l.depart_at ? h('div', { class: 'small' }, fmtDateTime(l.depart_at, l.timezone_from), l.arrive_at ? ` → ${fmtDateTime(l.arrive_at, l.timezone_to)}` : '', l.arrive_at ? ` (${fmtDuration(l.depart_at, l.arrive_at)})` : '') : null,
        h('div', { class: 'small' }, h('strong', null, dist(l.distance_m)), ' ', methodBadge(l.method),
          l.operator || l.service_name ? h('span', { class: 'muted' }, ` · ${[l.operator, l.service_name].filter(Boolean).join(' ')}`) : null),
        l.mode === 'flight' ? h('div', { class: 'small muted' }, `✈ Est. direct flight ${fmtMinutes(estimateFlightMinutes(c.straight_m))}`,
          l.cost_amount != null ? ` · ${l.cost_amount} ${l.cost_currency ?? ''}` : '', l.booking_ref ? ` · Ref ${l.booking_ref}` : '') : null,
        c.flags.map((f) => h('div', { class: 'warn small' }, '⚠ ', f)),
        l.notes ? h('div', { class: 'notes small' }, l.notes) : null,
        h('div', { class: 'leg-actions' },
          h('button', { class: 'icon', title: 'Move up', 'aria-label': 'Move up', disabled: i === 0, onclick: (e: Event) => { e.stopPropagation(); move(l, -1); } }, '↑'),
          h('button', { class: 'icon', title: 'Move down', 'aria-label': 'Move down', disabled: i === legs.length - 1, onclick: (e: Event) => { e.stopPropagation(); move(l, 1); } }, '↓'),
          h('button', { class: 'link', onclick: (e: Event) => { e.stopPropagation(); editLeg(l); } }, 'Edit'),
          h('span', { class: 'muted small' }, `${who(l.updated_by)}, ${ago(l.updated_at)}`)));
    })),
    legs.length ? h('div', { class: 'totals' },
      h('h3', null, 'Totals'),
      h('table', null,
        h('tr', null, h('th', null, 'Overall'), h('td', null, dist(total))),
        estimates ? h('tr', { class: 'muted' }, h('th', null, 'of which estimates'), h('td', null, dist(estimates))) : null),
      h('h4', null, 'By mode'),
      h('table', null, MODES.filter((m) => byMode[m]).map((m) => h('tr', null, h('th', null, modeLabel(m)), h('td', null, dist(byMode[m]!))))),
      h('h4', null, 'By country (surface legs)'),
      countries ? h('table', null, Object.entries(byCountry).sort((a, b) => b[1] - a[1]).map(([iso, m]) =>
        h('tr', null, h('th', null, countryName(iso), isSchengen(iso) ? h('span', { class: 'tag' }, 'Schengen') : null), h('td', null, dist(m))))) : h('p', { class: 'muted' }, 'Loading borders…'),
    ) : null,
    h('details', { class: 'changes', ontoggle: (e: Event) => { if ((e.target as HTMLDetailsElement).open) loadChanges(e.target as HTMLElement); } },
      h('summary', null, 'Change history and undo'), h('div', { class: 'change-list' }, 'Loading…')),
  );
}

async function editTrip() {
  const t = store.trip!;
  const form = h('div', { class: 'form' },
    h('label', { class: 'field' }, h('span', null, 'Name'), h('input', { name: 'name', value: t.name })),
    h('div', { class: 'row' },
      h('label', { class: 'field' }, h('span', null, 'Start'), h('input', { type: 'date', name: 'start_date', value: t.start_date ?? '' })),
      h('label', { class: 'field' }, h('span', null, 'End'), h('input', { type: 'date', name: 'end_date', value: t.end_date ?? '' }))));
  if ((await modal('Trip', form, [{ label: 'Save', value: 'save', primary: true }, { label: 'Cancel', value: 'cancel' }])) !== 'save') return;
  const v = (n: string) => (form.querySelector(`[name=${n}]`) as HTMLInputElement).value || null;
  try { await api.updateTrip({ id: t.id, version: t.version, name: v('name') ?? t.name, start_date: v('start_date'), end_date: v('end_date') }); }
  catch (e) { toast((e as Error).message, undefined, true); }
  await store.refresh();
}

async function loadChanges(root: HTMLElement) {
  const list = root.querySelector('.change-list')!;
  try {
    const rows = await api.changes(store.trip!.id);
    list.replaceChildren(...rows.map((r) => {
      const after = r.after_json ? JSON.parse(r.after_json) : null, before = r.before_json ? JSON.parse(r.before_json) : null;
      const label = (after ?? before)?.name ?? ((after ?? before)?.from_name ? `${(after ?? before).from_name} → ${(after ?? before).to_name}` : r.entity_id);
      return h('div', { class: 'change small' },
        h('span', null, `${ago(r.at)} · ${who(r.by)} ${r.action}d ${r.entity.replace(/s$/, '')} `, h('em', null, String(label ?? ''))),
        ['legs', 'markers', 'stays', 'trips'].includes(r.entity) && r.action !== 'reorder' ? h('button', { class: 'link', onclick: async () => {
          try { await api.revert(r.id); await store.refresh(); toast('Reverted.'); } catch (e) { toast((e as Error).message, undefined, true); }
        } }, 'Revert') : null);
    }));
    if (!rows.length) list.textContent = 'No changes yet.';
  } catch (e) { list.textContent = (e as Error).message; }
}

// ---------------- Markers ----------------
let markerFilter = '';
export function markersPanel(): HTMLElement {
  const ms = store.markers.filter((m) => !markerFilter || m.category === markerFilter).sort((a, b) => (a.date_from ?? '9').localeCompare(b.date_from ?? '9') || a.name.localeCompare(b.name));
  return h('div', { class: 'panel' },
    h('div', { class: 'chips' }, ['', 'stay', 'sight', 'food', 'station', 'other'].map((c) =>
      h('button', { class: 'chip' + (markerFilter === c ? ' on' : ''), onclick: () => { markerFilter = c; store.emit(); } }, c ? `${CATEGORY_ICONS[c]} ${c}` : 'All'))),
    ms.length === 0 ? h('p', { class: 'empty' }, 'No markers. Use “Add marker” on the map.') : null,
    h('ul', { class: 'markers' }, ms.map((m) => {
      const stays = store.stays.filter((s) => s.marker_id === m.id);
      return h('li', { class: store.selected?.id === m.id ? 'selected' : '', onclick: () => { store.select({ kind: 'marker', id: m.id }); getMap().flyTo({ center: [m.lng, m.lat], zoom: Math.max(getMap().getZoom(), 11) }); } },
        h('span', { class: 'marker-icon', style: { '--c': m.color ?? '#333' } as any }, m.icon || CATEGORY_ICONS[m.category]),
        h('div', null, h('div', null, h('strong', null, m.name)),
          m.date_from ? h('div', { class: 'small' }, fmtDate(m.date_from), m.date_to ? ` – ${fmtDate(m.date_to)}` : '') : null,
          stays.map((s) => h('div', { class: 'small' }, `🛏 ${fmtDate(s.check_in)} → ${fmtDate(s.check_out)}`)),
          m.notes ? h('div', { class: 'small notes' }, m.notes) : null,
          m.link ? h('a', { href: m.link, target: '_blank', rel: 'noopener', class: 'small', onclick: (e: Event) => e.stopPropagation() }, 'Link') : null),
        h('button', { class: 'link', onclick: (e: Event) => { e.stopPropagation(); editMarker(m); } }, 'Edit'));
    })));
}

// ---------------- Layers ----------------
export function layersPanel(): HTMLElement {
  const cur = (localStorage.getItem('etp:basemap') as keyof typeof BASEMAPS) || 'liberty';
  return h('div', { class: 'panel' },
    h('h3', null, 'Basemap'),
    h('div', { class: 'chips' }, (Object.keys(BASEMAPS) as (keyof typeof BASEMAPS)[]).map((b) =>
      h('button', { class: 'chip' + (cur === b ? ' on' : ''), onclick: async () => { await setBasemap(b); store.emit(); } }, b === 'liberty' ? 'Detailed' : 'Calm'))),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: localStorage.getItem('etp:borders') !== 'off', onchange: (e: Event) => {
      const on = (e.target as HTMLInputElement).checked; localStorage.setItem('etp:borders', on ? 'on' : 'off'); setBorderEmphasis(on);
    } }), ' Emphasise country borders'),
    h('h3', null, 'Overlays'),
    // OpenRailwayMap layers appear only if the server enables them (ORM_ENABLED=true), e.g. after the operators approve.
    (Object.keys(OVERLAYS) as OverlayKey[]).filter((k) => !((OVERLAYS[k] as any).needs === 'orm' && !features.orm)).map((k) =>
      h('label', { class: 'check' },
        h('input', { type: 'checkbox', checked: isOverlayOn(k), onchange: (e: Event) => setOverlay(k, (e.target as HTMLInputElement).checked) }),
        ' ', OVERLAYS[k].label)),
    h('h3', null, 'Units'),
    h('div', { class: 'chips' }, (['km', 'mi'] as const).map((u) => h('button', { class: 'chip' + (store.units === u ? ' on' : ''), onclick: () => store.setUnits(u) }, u === 'km' ? 'Kilometres' : 'Miles'))),
    h('h3', null, 'Leg colours'),
    h('div', { class: 'legend' }, MODES.map((m) => h('div', null, modeBadge(m))), h('div', { class: 'small muted' }, 'Dashed = estimate (hand-drawn or straight line)')),
  );
}

// ---------------- Schengen ----------------
export function schengenPanel(): HTMLElement {
  const settings = store.bundle?.settings ?? {};
  const passport = settings.passport ?? 'US';
  const prior = (settings.schengen_prior ?? '').split(/[\s,]+/).filter(Boolean);
  const body = h('div', { class: 'panel schengen' },
    h('label', { class: 'field' }, h('span', null, 'Passport'),
      h('select', { onchange: (e: Event) => store.setSetting('passport', (e.target as HTMLSelectElement).value) },
        [['US', 'United States'], ['EU', 'EU / EEA / Swiss (rule does not apply)'], ['OTHER', 'Other visa-exempt']].map(([v, l]) => h('option', { value: v, selected: v === passport }, l)))),
    h('details', null, h('summary', null, 'Schengen days before this trip'),
      h('p', { class: 'small muted' }, 'Dates (YYYY-MM-DD) already spent in Schengen in the 180 days before the trip, separated by spaces. Ranges as 2027-01-03..2027-01-10.'),
      h('textarea', { rows: 2, value: settings.schengen_prior ?? '', onchange: (e: Event) => store.setSetting('schengen_prior', (e.target as HTMLTextAreaElement).value.trim() || null) })),
  );
  if (passport === 'EU') { body.append(h('p', null, 'The 90/180 rule does not apply to EU/EEA/Swiss citizens.')); return body; }
  if (!countries) { body.append(h('p', { class: 'muted' }, 'Loading borders…')); return body; }
  const expand = (s: string) => {
    const [a, b] = s.split('..');
    if (!b) return [a];
    const out: string[] = []; for (let d = Date.parse(a); d <= Date.parse(b); d += 86400000) out.push(new Date(d).toISOString().slice(0, 10)); return out;
  };
  const timeline = buildTimeline(countries, store.legs, store.stays, store.markers);
  const res = computeSchengen(timeline, prior.flatMap(expand));
  if (!timeline.length) { body.append(h('p', { class: 'empty' }, 'Add dated legs or stays to see the count.')); }
  else {
    const last = res.days[res.days.length - 1];
    body.append(
      h('div', { class: 'stat-row' },
        h('div', { class: 'stat' }, h('div', { class: 'big' }, String(res.maxUsed)), h('div', { class: 'small' }, 'most days used in any 180-day window')),
        h('div', { class: 'stat' }, h('div', { class: 'big' }, String(Math.max(0, last.remaining))), h('div', { class: 'small' }, `days left on ${fmtDate(last.date)}`))),
      res.overstayOn ? h('div', { class: 'alert' }, `⚠ Over 90 days from ${fmtDate(res.overstayOn)}. Change the plan before booking.`) :
        res.limitReachedOn ? h('div', { class: 'warn' }, `Limit of 90 reached on ${fmtDate(res.limitReachedOn)}; no further Schengen days allowed until days drop out of the window.`) :
          h('div', { class: 'ok' }, 'Within the 90/180 limit for the whole plan.'),
      h('table', { class: 'days' }, h('tr', null, h('th', null, 'Dates'), h('th', null, 'Where'), h('th', null, 'Used'), h('th', null, 'Left')),
        compress(res.days).map((r) => h('tr', { class: r.schengen ? 'sch' : '' },
          h('td', null, r.from === r.to ? fmtDate(r.from) : `${fmtDate(r.from)} – ${fmtDate(r.to)}`),
          h('td', null, r.countries.map(countryName).join(', ') || '—', r.countries.some((c) => SCHENGEN_CONFIG.deFacto.includes(c)) ? h('div', { class: 'warn small' }, 'Counted as Schengen; rule for this microstate not verified') : null),
          h('td', null, String(r.used)), h('td', { class: r.left < 0 ? 'neg' : '' }, String(r.left))))));
  }
  body.append(
    h('p', { class: 'small' }, `A day partly in a Schengen country counts as a full day (entry and exit days included). Ireland and the UK do not count. Gibraltar counts from 15 July 2026. Cyprus is not yet a full member. Monaco, San Marino, Vatican City and Andorra are counted as Schengen days here (not verified). Member list last verified ${SCHENGEN_CONFIG.lastVerified}.`),
    h('p', { class: 'small' }, 'ETIAS is not operating yet and has no confirmed start date: ', h('a', { href: ETIAS_URL, target: '_blank', rel: 'noopener' }, 'official ETIAS site'), '. The Entry/Exit System (EES) records non-EU entries and exits.'),
    h('p', { class: 'small' }, UK_NOTE.text, ' ', h('a', { href: UK_NOTE.url, target: '_blank', rel: 'noopener' }, 'gov.uk/eta')),
    h('p', { class: 'disclaimer' }, SCHENGEN_DISCLAIMER),
  );
  return body;
}

function compress(days: { date: string; countries: string[]; schengen: boolean; usedInWindow: number; remaining: number }[]) {
  const out: { from: string; to: string; countries: string[]; schengen: boolean; used: number; left: number }[] = [];
  for (const d of days) {
    const prev = out[out.length - 1];
    if (prev && prev.countries.join() === d.countries.join() && prev.schengen === d.schengen && d.countries.length === 1) {
      prev.to = d.date; prev.used = d.usedInWindow; prev.left = d.remaining;
    } else out.push({ from: d.date, to: d.date, countries: d.countries, schengen: d.schengen, used: d.usedInWindow, left: d.remaining });
  }
  return out;
}

// ---------------- Export / import ----------------
function download(name: string, text: string, type: string) {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
export function exportPanel(): HTMLElement {
  const b = store.bundle;
  const slug = (b?.trip.name ?? 'trip').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const datedLegs = store.legs.filter((l) => l.depart_at).length;
  return h('div', { class: 'panel' },
    h('p', { class: 'small' }, 'Files are generated in your browser. GPX works with offline map apps (Organic Maps, OsmAnd, Gaia GPS).'),
    h('div', { class: 'btn-col' },
      h('button', { onclick: () => download(`${slug}.gpx`, toGPX(b!.trip, store.legs, store.markers), 'application/gpx+xml') }, 'GPX: one track per leg + marker waypoints'),
      h('button', { onclick: () => download(`${slug}.geojson`, JSON.stringify(toGeoJSON(b!.trip, store.legs, store.markers, store.stays), null, 1), 'application/geo+json') }, 'GeoJSON: everything'),
      h('button', { onclick: () => download(`${slug}.csv`, toCSV(store.legs), 'text/csv') }, 'CSV: itinerary table'),
      h('button', { disabled: !datedLegs && !store.stays.length, onclick: () => download(`${slug}.ics`, toICS(b!.trip, store.legs, store.stays, store.markers), 'text/calendar') }, `ICS calendar: ${datedLegs} dated legs, ${store.stays.length} stays`)),
    h('h3', null, 'Import'),
    h('p', { class: 'small' }, 'GeoJSON or GPX. Lines become hand-drawn legs; points become markers. For Google My Maps, export KML and convert it to GeoJSON first (e.g. with geojson.io).'),
    h('input', { type: 'file', accept: '.geojson,.json,.gpx,application/geo+json,application/gpx+xml', onchange: (e: Event) => importFile((e.target as HTMLInputElement).files?.[0]) }),
  );
}
async function importFile(file?: File) {
  if (!file) return;
  const text = await file.text();
  let res;
  try { res = /\.gpx$/i.test(file.name) || text.trimStart().startsWith('<') ? importGPX(text) : importGeoJSON(JSON.parse(text)); }
  catch (e) { return toast(`Could not read file: ${(e as Error).message}`, undefined, true); }
  const ok = await modal('Import', h('p', null, `Add ${res.legs.length} legs and ${res.markers.length} markers to this trip?`), [{ label: 'Import', value: 'ok', primary: true }, { label: 'Cancel', value: 'no' }]);
  if (ok !== 'ok') return;
  for (const m of res.markers) await store.create<any>('markers', { name: m.name, lat: m.lat, lng: m.lng, notes: m.notes ?? null, category: (['stay', 'sight', 'food', 'station'].includes(m.category ?? '') ? m.category : 'other') as any });
  for (const l of res.legs) {
    const c = l.geometry.coordinates;
    await store.create<any>('legs', { mode: l.mode, from_name: l.from_name, to_name: l.to_name, from_lng: c[0][0], from_lat: c[0][1], to_lng: c[c.length - 1][0], to_lat: c[c.length - 1][1],
      geometry: l.geometry, method: l.method, source: 'manual', notes: l.notes ?? null } as any);
  }
  toast(`Imported ${res.legs.length} legs and ${res.markers.length} markers.`);
}

// ---------------- Credits ----------------
export function creditsPanel(): HTMLElement {
  const li = (name: string, href: string, rest: string) => h('li', null, h('a', { href, target: '_blank', rel: 'noopener' }, name), ' ', rest);
  return h('div', { class: 'panel credits' },
    h('ul', null,
      li('OpenStreetMap contributors', 'https://www.openstreetmap.org/copyright', '— map data (ODbL), used by every service below.'),
      li('OpenFreeMap', 'https://openfreemap.org/', '— basemap tiles and styles, with '), 
      li('OpenMapTiles', 'https://openmaptiles.org/', '— vector tile schema (© OpenMapTiles).'),
      li('MapLibre GL JS', 'https://maplibre.org/', '— map rendering.'),
      li('Natural Earth', 'https://www.naturalearthdata.com/', '— country outlines for country lookups (public domain).'),
      li('Transitous', 'https://transitous.org/', '— timetabled connections. '),
      h('li', null, h('a', { href: 'https://transitous.org/sources', target: '_blank', rel: 'noopener' }, 'Transitous data sources'), ' — timetable data from many operators and feeds. ',
        h('a', { href: 'https://transitous.org/', target: '_blank', rel: 'noopener' }, 'Support Transitous')),
      li('OpenRailRouting (Geofabrik)', 'https://routing.openrailrouting.org/', '— routing along railway tracks.'),
      li('Valhalla on FOSSGIS servers', 'https://valhalla1.openstreetmap.de/', '— road, bus, ferry and walking routes.'),
      li('Photon (komoot)', 'https://photon.komoot.io/', '— place search.'),
      features.nominatim ? h('li', null, h('a', { href: 'https://nominatim.openstreetmap.org/', target: '_blank', rel: 'noopener' }, 'Nominatim'), ' — explicit place search. ',
        h('a', { href: 'https://operations.osmfoundation.org/policies/nominatim/', target: '_blank', rel: 'noopener' }, 'Usage policy')) : null,
      li('ÖPNVKarte / MeMoMaps', 'https://memomaps.de/', '— public transport overlay: Map memomaps.de CC-BY-SA, map data OpenStreetMap ODbL.'),
      features.orm ? li('OpenRailwayMap', 'https://www.openrailwaymap.org/', '— railway overlay (CC-BY-SA).') : null,
      li('GeographicLib', 'https://geographiclib.sourceforge.io/', '— ellipsoidal distance calculation.'),
    ),
    h('p', { class: 'small muted' }, 'Planning aid only. Distances, timetables and entry rules should be confirmed with operators and official sources.'));
}

// ---------------- Draw-leg finish dialog ----------------
export async function finishDrawnLeg(mode: Mode, points: [number, number][], names: { from: string; to: string }) {
  const routable = mode !== 'flight';
  const form = h('div', { class: 'form' },
    h('div', { class: 'row' },
      h('label', { class: 'field' }, h('span', null, 'From'), h('input', { name: 'from', value: names.from })),
      h('label', { class: 'field' }, h('span', null, 'To'), h('input', { name: 'to', value: names.to }))),
    legDetailFields({}, mode, mode === 'flight' ? pointDistanceM(points[0], points[points.length - 1]) : undefined),
    routable ? h('p', { class: 'small' }, mode === 'train' ? 'Route along railway tracks through your points (OpenRailRouting), or keep the line as drawn.' :
      mode === 'ferry' ? 'Ferries are usually best kept as drawn; routing uses road ferries only.' : 'Route along roads through your points (Valhalla), or keep the line as drawn.') :
      h('p', { class: 'small' }, 'Flights are saved as the great-circle line between the first and last point.'));
  const r = await modal(`New ${modeLabel(mode).toLowerCase()} leg`, form, [
    ...(routable ? [{ label: mode === 'train' ? 'Route on rail' : 'Route on road', value: 'route', primary: mode !== 'ferry' }] : []),
    { label: routable ? 'Keep as drawn' : 'Save', value: 'drawn', primary: !routable || mode === 'ferry' },
    { label: 'Cancel', value: 'cancel' }]);
  if (!r || r === 'cancel') return;
  toast(r === 'route' ? 'Routing…' : 'Saving…');
  const pts = mode === 'flight' ? [points[0], points[points.length - 1]] : points;
  const d = await routeForMode(mode, pts, r as 'route' | 'drawn');
  if (d.warning) toast(d.warning, undefined, true);
  const c = d.geometry.coordinates;
  const v = (n: string) => (form.querySelector(`[name=${n}]`) as HTMLInputElement).value.trim();
  const leg = await store.create<Leg>('legs', {
    mode, from_name: v('from'), to_name: v('to'), from_lng: c[0][0], from_lat: c[0][1], to_lng: c[c.length - 1][0], to_lat: c[c.length - 1][1],
    geometry: d.geometry as LineString, original_geometry: d.original_geometry ?? null, method: d.method, source: d.source, engine_distance_m: d.engine_distance_m ?? null,
    ...readLegDetails(form),
  });
  store.select({ kind: 'leg', id: leg.id });
  const chk = checkLeg(leg.geometry, leg.engine_distance_m);
  if (chk.flags.length) toast(chk.flags.join('; '), undefined, true);
}

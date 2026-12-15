import * as maplibregl from 'maplibre-gl';
import type { Map as MLMap, GeoJSONSource } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
// MapLibre v6 ships its worker as a separate ES module; let Vite bundle it and tell MapLibre where it is.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
maplibregl.setWorkerUrl(workerUrl);
import { loadStyle, type BASEMAPS } from './mapstyle';
import { store } from './store';
import { isEstimate, type LngLat, type Mode } from './lib/types';
import { formatDistance, lineLengthM } from './lib/geo';

export const MODE_COLORS: Record<Mode, string> = {
  train: '#c0392b', bus: '#1f6fd1', ferry: '#0e8a7a', walk: '#7d3c98', drive: '#d35400', flight: '#4d4d4d',
};
export const CATEGORY_ICONS: Record<string, string> = { stay: '🛏️', sight: '📷', food: '🍴', station: '🚉', other: '📍' };

const ORM_ATTR = 'Rail: <a href="https://www.openrailwaymap.org/" target="_blank" rel="noopener">OpenRailwayMap</a> (CC-BY-SA)';
export const OVERLAYS = {
  // Rail lines drawn from the basemap's own vector tiles (OpenMapTiles "transportation" layer, class rail).
  railLines: { label: 'Railway lines (from basemap)', kind: 'vector' as const },
  // OpenRailwayMap: its policy requires public apps without registration, so it's off unless the server enables it.
  rail: { label: 'OpenRailwayMap: infrastructure', kind: 'raster' as const, tiles: ['/api/tiles/orm/standard/{z}/{x}/{y}.png'], attribution: ORM_ATTR, needs: 'orm' },
  maxspeed: { label: 'OpenRailwayMap: max speed', kind: 'raster' as const, tiles: ['/api/tiles/orm/maxspeed/{z}/{x}/{y}.png'], attribution: ORM_ATTR, needs: 'orm' },
  electrification: { label: 'OpenRailwayMap: electrification', kind: 'raster' as const, tiles: ['/api/tiles/orm/electrification/{z}/{x}/{y}.png'], attribution: ORM_ATTR, needs: 'orm' },
  transport: { label: 'Public transport routes (ÖPNVKarte)', kind: 'raster' as const, tiles: ['/api/tiles/transport/{z}/{x}/{y}.png'], attribution: 'Map <a href="https://memomaps.de/" target="_blank" rel="noopener">memomaps.de</a> CC-BY-SA, map data OpenStreetMap ODbL' },
} as const;
export type OverlayKey = keyof typeof OVERLAYS;

let map: MLMap;
const htmlMarkers = new Map<string, maplibregl.Marker>();
export const getMap = () => map;
let overlayAllowed: (k: OverlayKey) => boolean = () => true;
export const setOverlayAllowed = (fn: (k: OverlayKey) => boolean) => (overlayAllowed = fn);

export async function initMap(container: HTMLElement, basemap: keyof typeof BASEMAPS = 'liberty') {
  const style = await loadStyle(basemap);
  map = new maplibregl.Map({
    container, style, center: [8, 48], zoom: 4, attributionControl: false, hash: true,
  });
  (window as any).__etpMap = map; // for browser tests and console debugging
  map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: '<a href="#" data-open-credits>Credits</a>' }), 'bottom-right');
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
  map.addControl(new maplibregl.ScaleControl({ unit: store.units === 'km' ? 'metric' : 'imperial' }), 'bottom-left');
  map.addControl(new maplibregl.GeolocateControl({ trackUserLocation: false }), 'top-right');
  await new Promise<void>((r) => map.once('load', () => r()));
  addAppLayers();
  // Re-add our layers after a basemap switch.
  map.on('style.load', () => { if (!map.getSource('legs')) { addAppLayers(); renderData(); restoreOverlays(overlayAllowed); } });
  return map;
}

export async function setBasemap(name: keyof typeof BASEMAPS) {
  map.setStyle(await loadStyle(name));
  localStorage.setItem('etp:basemap', name);
}

function addAppLayers() {
  map.addSource('legs', { type: 'geojson', data: empty() });
  map.addSource('draft', { type: 'geojson', data: empty() });
  map.addLayer({ id: 'legs-casing', type: 'line', source: 'legs', layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#fff', 'line-width': ['case', ['get', 'selected'], 9, 6], 'line-opacity': 0.85 } });
  map.addLayer({ id: 'legs-solid', type: 'line', source: 'legs', filter: ['!', ['get', 'estimate']], layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': ['get', 'color'], 'line-width': ['case', ['get', 'selected'], 6, 3.5] } });
  map.addLayer({ id: 'legs-dashed', type: 'line', source: 'legs', filter: ['get', 'estimate'], layout: { 'line-join': 'round' },
    paint: { 'line-color': ['get', 'color'], 'line-width': ['case', ['get', 'selected'], 6, 3.5], 'line-dasharray': [2, 1.5] } });
  map.addLayer({ id: 'legs-hit', type: 'line', source: 'legs', paint: { 'line-color': '#000', 'line-opacity': 0, 'line-width': 18 } });
  map.addLayer({ id: 'draft-line', type: 'line', source: 'draft', filter: ['==', ['geometry-type'], 'LineString'],
    paint: { 'line-color': '#111', 'line-width': 3, 'line-dasharray': [1, 1] } });
  map.addLayer({ id: 'draft-pts', type: 'circle', source: 'draft', filter: ['==', ['geometry-type'], 'Point'],
    paint: { 'circle-radius': 6, 'circle-color': '#fff', 'circle-stroke-color': '#111', 'circle-stroke-width': 2 } });
  map.on('click', 'legs-hit', (e) => {
    if (drawing || picking) return;
    const id = e.features?.[0]?.properties?.id;
    if (id) store.select({ kind: 'leg', id });
  });
  map.on('mouseenter', 'legs-hit', () => { if (!drawing) map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', 'legs-hit', () => { if (!drawing) map.getCanvas().style.cursor = ''; });
}

const empty = () => ({ type: 'FeatureCollection' as const, features: [] as any[] });

export function renderData() {
  if (!map?.getSource('legs')) return;
  const sel = store.selected;
  (map.getSource('legs') as GeoJSONSource).setData({
    type: 'FeatureCollection',
    features: store.legs.map((l) => ({
      type: 'Feature', geometry: l.geometry,
      properties: { id: l.id, color: l.color || MODE_COLORS[l.mode], estimate: isEstimate(l.method), selected: sel?.kind === 'leg' && sel.id === l.id },
    })),
  });
  const seen = new Set<string>();
  for (const m of store.markers) {
    seen.add(m.id);
    let mk = htmlMarkers.get(m.id);
    // The root element belongs to MapLibre, which writes its inline transform every frame: no CSS
    // transform, transition or animation may touch it. All visuals live in the inner .pin element.
    const el = mk?.getElement() ?? document.createElement('div');
    // classList, not className: MapLibre adds its own classes (maplibregl-marker, position:absolute)
    // to this element, and overwriting them drops the pin out of absolute positioning.
    el.classList.add('map-marker');
    el.classList.toggle('selected', sel?.kind === 'marker' && sel.id === m.id);
    el.style.setProperty('--c', m.color || '#333');
    el.replaceChildren(pinGraphic(m.icon || CATEGORY_ICONS[m.category] || '📍'));
    el.title = m.name;
    el.setAttribute('role', 'button');
    el.setAttribute('tabindex', '0');
    el.setAttribute('aria-label', m.name);
    if (!mk) {
      el.addEventListener('click', (ev) => {
        if (drawing) return;
        ev.stopPropagation();
        const cur = store.markers.find((x) => x.id === m.id);
        if (picking && cur) return picking({ point: [cur.lng, cur.lat], markerName: cur.name });
        store.select({ kind: 'marker', id: m.id });
      });
      el.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); el.click(); } });
      // The pin's tip is the bottom-centre of the element, so anchor 'bottom' needs no offset.
      mk = new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([m.lng, m.lat]).addTo(map);
      htmlMarkers.set(m.id, mk);
    } else mk.setLngLat([m.lng, m.lat]);
  }
  for (const [id, mk] of htmlMarkers) if (!seen.has(id)) { mk.remove(); htmlMarkers.delete(id); }
}

/** Teardrop pin, 32x42, tip exactly at the bottom centre, with the icon in the round head. */
function pinGraphic(icon: string): HTMLElement {
  const pin = document.createElement('div');
  pin.className = 'pin';
  pin.innerHTML = '<svg viewBox="0 0 32 42" width="32" height="42" aria-hidden="true">'
    + '<path d="M16 41C16 41 2 25.5 2 16A14 14 0 0 1 30 16C30 25.5 16 41 16 41Z" fill="var(--c)" stroke="#fff" stroke-width="2"/></svg>';
  const span = document.createElement('span');
  span.textContent = icon;
  pin.append(span);
  return pin;
}

// ---------- Overlays ----------
const activeOverlays = new Set<OverlayKey>(JSON.parse(localStorage.getItem('etp:overlays') ?? '[]'));
export const isOverlayOn = (k: OverlayKey) => activeOverlays.has(k);
export function setOverlay(k: OverlayKey, on: boolean) {
  const id = `overlay-${k}`;
  const o = OVERLAYS[k];
  if (on) {
    if (o.kind === 'vector') {
      const src = Object.entries(map.getStyle().sources).find(([, v]) => (v as any).type === 'vector')?.[0];
      if (src && !map.getLayer(id)) {
        map.addLayer({ id: id + '-casing', type: 'line', source: src, 'source-layer': 'transportation', minzoom: 4,
          filter: ['all', ['==', ['get', 'class'], 'rail'], ['!=', ['get', 'service'], 'yard'], ['!=', ['get', 'service'], 'siding']],
          paint: { 'line-color': '#fff', 'line-width': ['interpolate', ['linear'], ['zoom'], 4, 2, 10, 5] } }, 'legs-casing');
        map.addLayer({ id, type: 'line', source: src, 'source-layer': 'transportation', minzoom: 4,
          filter: ['all', ['==', ['get', 'class'], 'rail'], ['!=', ['get', 'service'], 'yard'], ['!=', ['get', 'service'], 'siding']],
          paint: { 'line-color': ['match', ['get', 'subclass'], 'rail', '#6b2d5c', 'narrow_gauge', '#8e5b80', '#a58aa0'],
            'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.8, 10, 2.5] } }, 'legs-casing');
      }
    } else {
      if (!map.getSource(id)) {
        map.addSource(id, { type: 'raster', tiles: [...o.tiles], tileSize: 256, maxzoom: 18, attribution: o.attribution });
        // Hide the layer and tell the user if the tile server refuses or fails.
        let errors = 0;
        const onErr = (e: any) => {
          if (e.sourceId !== id || ++errors !== 5) return;
          setOverlay(k, false);
          overlayErrorHandler?.(k);
          map.off('error', onErr);
        };
        map.on('error', onErr);
      }
      if (!map.getLayer(id)) map.addLayer({ id, type: 'raster', source: id, paint: { 'raster-opacity': 0.85 } }, 'legs-casing');
    }
    activeOverlays.add(k);
  } else {
    for (const l of [id, id + '-casing']) if (map.getLayer(l)) map.removeLayer(l);
    if (map.getSource(id)) map.removeSource(id);
    activeOverlays.delete(k);
  }
  localStorage.setItem('etp:overlays', JSON.stringify([...activeOverlays]));
}
let overlayErrorHandler: ((k: OverlayKey) => void) | null = null;
export const onOverlayError = (fn: (k: OverlayKey) => void) => (overlayErrorHandler = fn);
function restoreOverlays(allowed: (k: OverlayKey) => boolean = () => true) { for (const k of [...activeOverlays]) if (OVERLAYS[k] && allowed(k)) setOverlay(k, true); else activeOverlays.delete(k); }
export { restoreOverlays };

export function setBorderEmphasis(on: boolean) {
  for (const l of map.getStyle().layers) if (l.id.endsWith('_casing') && (l as any)['source-layer'] === 'boundary') map.setLayoutProperty(l.id, 'visibility', on ? 'visible' : 'none');
}

// ---------- Drawing (tap-to-add-point with an explicit Done button) ----------
let drawing: null | { points: LngLat[]; onChange: (pts: LngLat[]) => void } = null;
export const isDrawing = () => !!drawing;

function onDrawClick(e: maplibregl.MapMouseEvent) {
  if (!drawing) return;
  drawing.points.push([e.lngLat.lng, e.lngLat.lat]);
  updateDraft();
}
function updateDraft() {
  const pts = drawing?.points ?? [];
  (map.getSource('draft') as GeoJSONSource).setData({
    type: 'FeatureCollection',
    features: [
      ...(pts.length > 1 ? [{ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: pts } }] : []),
      ...pts.map((p) => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'Point' as const, coordinates: p } })),
    ],
  });
  drawing?.onChange(pts);
}

export function startDrawing(onChange: (pts: LngLat[]) => void) {
  stopDrawing();
  drawing = { points: [], onChange };
  map.getCanvas().style.cursor = 'crosshair';
  map.doubleClickZoom.disable();
  map.on('click', onDrawClick);
  updateDraft();
}
export function undoPoint() { drawing?.points.pop(); updateDraft(); }
export function stopDrawing(): LngLat[] {
  const pts = drawing?.points ?? [];
  drawing = null;
  if (map) {
    map.off('click', onDrawClick);
    map.getCanvas().style.cursor = '';
    map.doubleClickZoom.enable();
    (map.getSource('draft') as GeoJSONSource | undefined)?.setData(empty());
  }
  return pts;
}
export function showDraftLine(coords: LngLat[]) {
  (map.getSource('draft') as GeoJSONSource).setData({ type: 'FeatureCollection', features: coords.length > 1 ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } }] : [] });
}

export const measureText = (pts: LngLat[]) => formatDistance(lineLengthM({ type: 'LineString', coordinates: pts }), store.units);

export function pickPoint(): Promise<LngLat> {
  return pickPlace().then((p) => p.point);
}

/** Wait for a map tap. Tapping one of your markers picks that marker's exact position and name. Esc cancels (rejects). */
let picking: ((p: { point: LngLat; markerName?: string }) => void) | null = null;
export function pickPlace(): Promise<{ point: LngLat; markerName?: string }> {
  return new Promise((resolve, reject) => {
    map.getCanvas().style.cursor = 'crosshair';
    const done = (p: { point: LngLat; markerName?: string } | null) => {
      picking = null; map.off('click', onClick); document.removeEventListener('keydown', onKey); map.getCanvas().style.cursor = '';
      p ? resolve(p) : reject(new Error('cancelled'));
    };
    const onClick = (e: maplibregl.MapMouseEvent) => done({ point: [e.lngLat.lng, e.lngLat.lat] });
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') done(null); };
    picking = done;
    map.on('click', onClick);
    document.addEventListener('keydown', onKey);
  });
}

export function fitTo(coords: LngLat[]) {
  if (!coords.length) return;
  const b = new maplibregl.LngLatBounds(coords[0], coords[0]);
  coords.forEach((c) => b.extend(c));
  map.fitBounds(b, { padding: 60, maxZoom: 13, duration: 600 });
}

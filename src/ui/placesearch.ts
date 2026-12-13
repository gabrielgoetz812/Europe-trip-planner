import * as maplibregl from 'maplibre-gl';
import { h, toast } from './dom';
import { api } from '../api';
import { getMap } from '../map';
import { editMarker } from './editors';
import { features } from './panels';

interface Place { name: string; detail: string; lat: number; lng: number; extent?: [number, number, number, number]; kind?: string; }

const parse = (fc: any): Place[] => (fc?.features ?? []).map((f: any) => {
  const p = f.properties ?? {};
  const name = p.name ?? p.display_name?.split(',')[0] ?? 'Place';
  const detail = [p.street && p.housenumber ? `${p.street} ${p.housenumber}` : p.street, p.city && p.city !== name ? p.city : null, p.state, p.country].filter(Boolean).join(', ') || p.display_name || '';
  return { name, detail, lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], extent: p.extent ?? (Array.isArray(f.bbox) ? [f.bbox[0], f.bbox[3], f.bbox[2], f.bbox[1]] : undefined), kind: p.osm_value ?? p.type };
});

const categoryFor = (kind?: string) =>
  /hotel|hostel|guest_house|apartment|motel|camp/.test(kind ?? '') ? 'stay'
  : /restaurant|cafe|bar|pub|fast_food|bakery/.test(kind ?? '') ? 'food'
  : /station|halt|stop|terminal|aerodrome|airport|ferry/.test(kind ?? '') ? 'station'
  : /museum|attraction|castle|monument|viewpoint|church|cathedral|park|gallery|zoo/.test(kind ?? '') ? 'sight' : 'other';

let pin: maplibregl.Marker | null = null;

/** Search box over the map: Photon suggestions as you type (debounced), Enter/🔎 runs Nominatim if enabled. */
export function mountPlaceSearch(root: HTMLElement) {
  const input = h('input', { type: 'search', placeholder: 'Search places, stations, hotels…', autocomplete: 'off', 'aria-label': 'Search places' });
  const list = h('ul', { class: 'suggest', hidden: true, role: 'listbox' });
  let timer: number | undefined, seq = 0;

  const show = (items: Place[], empty = '') => {
    list.replaceChildren(...items.map((p) => h('li', { tabindex: 0, role: 'option', onclick: () => choose(p), onkeydown: (e: KeyboardEvent) => e.key === 'Enter' && choose(p) },
      h('strong', null, p.name), p.detail ? h('div', { class: 'small muted' }, p.detail) : null)));
    if (!items.length && empty) list.replaceChildren(h('li', { class: 'muted small' }, empty));
    list.hidden = !items.length && !empty;
  };

  const choose = (p: Place) => {
    list.hidden = true;
    input.value = p.name;
    const map = getMap();
    if (p.extent) map.fitBounds([[p.extent[0], p.extent[3]], [p.extent[2], p.extent[1]]], { padding: 60, maxZoom: 15, duration: 700 });
    else map.flyTo({ center: [p.lng, p.lat], zoom: Math.max(map.getZoom(), 13), duration: 700 });
    pin?.remove();
    const popup = new maplibregl.Popup({ offset: 18, closeButton: true, maxWidth: '260px' }).setDOMContent(
      h('div', { class: 'place-popup' }, h('strong', null, p.name), p.detail ? h('div', { class: 'small muted' }, p.detail) : null,
        h('button', { class: 'primary', onclick: async () => { pin?.remove(); pin = null; await editMarker({ lat: p.lat, lng: p.lng, name: p.name, category: categoryFor(p.kind) as any }); } }, 'Add as marker')));
    pin = new maplibregl.Marker({ color: '#ffbf00' }).setLngLat([p.lng, p.lat]).setPopup(popup).addTo(map);
    pin.togglePopup();
  };

  // typeahead=true: a failed suggestion lookup is not an error; it points to Enter (the explicit search).
  const runPhoton = async (q: string, typeahead = false) => {
    const my = ++seq;
    try { const r = parse(await api.geocode(q)); if (my === seq) show(r, typeahead ? 'No suggestions. Press Enter to search.' : 'No matches'); }
    catch (e) {
      console.warn('place suggestions failed:', (e as Error).message);
      if (my === seq) show([], typeahead ? 'Suggestions unavailable. Press Enter to search.' : `Search failed: ${(e as Error).message}`);
    }
  };
  const runNominatim = async (q: string) => {
    const my = ++seq;
    try {
      const res = await fetch(`/api/geocode/nominatim?q=${encodeURIComponent(q)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`);
      if (my === seq) show(parse(data), 'No matches');
    } catch (e) { if (my === seq) show([], `Search failed: ${(e as Error).message}`); }
  };

  // Photon typeahead: 300 ms debounce, at least 3 characters (cached by the Worker).
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 3) { show([]); return; }
    timer = window.setTimeout(() => runPhoton(q, true), 300);
  });
  // Enter = explicit search: Nominatim when enabled (never on keystrokes, per its policy), else Photon.
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); clearTimeout(timer); const q = input.value.trim(); if (q.length >= 2) (features.nominatim ? runNominatim : runPhoton)(q); }
    if (e.key === 'Escape') { list.hidden = true; }
    if (e.key === 'ArrowDown') { (list.querySelector('li[tabindex]') as HTMLElement | null)?.focus(); e.preventDefault(); }
  });
  document.addEventListener('click', (e) => { if (!root.contains(e.target as Node)) list.hidden = true; });

  root.replaceChildren(h('div', { class: 'place-row' }, input,
    h('button', { class: 'icon', title: 'Search', 'aria-label': 'Search', onclick: () => {
      clearTimeout(timer); const q = input.value.trim(); if (q.length >= 2) (features.nominatim ? runNominatim : runPhoton)(q);
    } }, '🔎')), list);
}

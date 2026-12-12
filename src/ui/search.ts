import { h, toast, fmtDateTime, fmtDuration } from './dom';
import { api } from '../api';
import { store } from '../store';
import { pickPoint, showDraftLine, fitTo } from '../map';
import { draftFromMotis, motisGeometry, motisMode } from '../legs';
import { formatDistance, lineLengthM } from '../lib/geo';
import { modeLabel } from '../lib/export';
import { features } from './panels';
import type { Leg, LngLat } from '../lib/types';

interface Place { name: string; lat: number; lng: number; }

// State survives tab switches (the panel is re-rendered on every store change).
const state: { from: Place | null; to: Place | null; time: string; arriveBy: boolean; modes: string; results: any[] | null; busy: boolean; error: string } = {
  from: null, to: null, time: '', arriveBy: false, modes: 'all', results: null, busy: false, error: '',
};

const MODE_SETS: Record<string, string> = {
  all: '',
  rail: 'HIGHSPEED_RAIL,LONG_DISTANCE,NIGHT_RAIL,REGIONAL_FAST_RAIL,REGIONAL_RAIL,RAIL,SUBURBAN,SUBWAY,TRAM,METRO',
  // transitModes filters every leg, including local access, so BUS must be included with COACH (verified 2026-12-12).
  coach: 'COACH,BUS',
};

function placeInput(which: 'from' | 'to', rerender: () => void): HTMLElement {
  const input = h('input', { type: 'search', placeholder: which === 'from' ? 'From (city or station)' : 'To', value: state[which]?.name ?? '', autocomplete: 'off', 'aria-label': which });
  const list = h('ul', { class: 'suggest', hidden: true });
  let timer: number | undefined, seq = 0;
  const show = (items: Place[]) => {
    list.replaceChildren(...items.map((p) => h('li', { tabindex: 0, onclick: () => choose(p), onkeydown: (e: KeyboardEvent) => e.key === 'Enter' && choose(p) }, p.name)));
    list.hidden = !items.length;
  };
  const choose = (p: Place) => { state[which] = p; input.value = p.name; list.hidden = true; state.results = null; rerender(); };
  const parse = (fc: any): Place[] => (fc.features ?? []).map((f: any) => {
    const p = f.properties ?? {};
    const name = [p.name ?? p.display_name, p.city && p.city !== p.name ? p.city : null, p.country].filter(Boolean).join(', ');
    return { name, lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] };
  });
  // Photon typeahead: debounced 400 ms, at least 3 characters, cached by the Worker.
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 3) { show([]); return; }
    timer = window.setTimeout(async () => {
      const my = ++seq;
      try { const r = parse(await api.geocode(q)); if (my === seq) show(r); } catch { /* ignore typeahead errors */ }
    }, 400);
  });
  return h('div', { class: 'place' },
    h('div', { class: 'place-row' }, input,
      h('button', { class: 'icon', title: 'Pick on map', 'aria-label': `Pick ${which} on map`, onclick: async () => {
        toast('Tap the map to choose the place.');
        const p: LngLat = await pickPoint();
        choose({ name: `${p[1].toFixed(4)}, ${p[0].toFixed(4)}`, lng: p[0], lat: p[1] });
      } }, '📍'),
      features.nominatim ? h('button', { class: 'icon', title: 'Search with Nominatim', 'aria-label': 'Search with Nominatim', onclick: async () => {
        const q = input.value.trim(); if (q.length < 2) return;
        try { show(parse(await fetch(`/api/geocode/nominatim?q=${encodeURIComponent(q)}`).then((r) => r.json()))); } catch { toast('Nominatim search failed', undefined, true); }
      } }, '🔎') : null),
    list);
}

export function searchPanel(rerender: () => void): HTMLElement {
  if (!state.time) {
    const d = new Date(Date.now() + 86400000); d.setHours(9, 0, 0, 0);
    state.time = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  }
  const run = async () => {
    if (!state.from || !state.to) return toast('Choose both places first.');
    state.busy = true; state.error = ''; state.results = null; rerender();
    try {
      const params: Record<string, string> = {
        fromPlace: `${state.from.lat},${state.from.lng}`, toPlace: `${state.to.lat},${state.to.lng}`,
        time: new Date(state.time).toISOString(), arriveBy: String(state.arriveBy), numItineraries: '6',
      };
      if (MODE_SETS[state.modes]) params.transitModes = MODE_SETS[state.modes];
      const r = await api.plan(params);
      state.results = r.itineraries ?? [];
    } catch (e) { state.error = (e as Error).message; }
    state.busy = false; rerender();
  };
  return h('div', { class: 'panel search' },
    placeInput('from', rerender), placeInput('to', rerender),
    h('div', { class: 'row' },
      h('select', { 'aria-label': 'Depart or arrive', onchange: (e: Event) => (state.arriveBy = (e.target as HTMLSelectElement).value === 'arrive') },
        h('option', { value: 'depart', selected: !state.arriveBy }, 'Depart at'), h('option', { value: 'arrive', selected: state.arriveBy }, 'Arrive by')),
      h('input', { type: 'datetime-local', value: state.time, onchange: (e: Event) => (state.time = (e.target as HTMLInputElement).value) })),
    h('div', { class: 'chips' }, [['all', 'All'], ['rail', 'Trains'], ['coach', 'Coaches & buses']].map(([k, l]) =>
      h('button', { class: 'chip' + (state.modes === k ? ' on' : ''), onclick: () => { state.modes = k; rerender(); } }, l))),
    h('button', { class: 'primary wide', disabled: state.busy, onclick: run }, state.busy ? 'Searching…' : 'Search'),
    state.error ? h('div', { class: 'alert' }, state.error) : null,
    state.results && !state.results.length ? h('p', { class: 'empty' }, 'No connections found. Ferries are not in the timetable data; draw ferry legs by hand.') : null,
    state.results ? h('ol', { class: 'itins' }, state.results.map((it) => itinerary(it))) : null,
    h('p', { class: 'small muted' }, 'Timetables from ', h('a', { href: 'https://transitous.org/sources', target: '_blank', rel: 'noopener' }, 'Transitous and its sources'),
      '. Check results against the operator before booking (for example, Caledonian Sleeper results looked wrong in testing).'));
}

function itinerary(it: any): HTMLElement {
  const transit = (it.legs ?? []).filter((l: any) => !['WALK', 'BIKE', 'CAR'].includes(l.mode));
  const preview = () => {
    const coords = (it.legs ?? []).flatMap((l: any) => motisGeometry(l).coordinates);
    showDraftLine(coords); fitTo(coords);
  };
  return h('li', { class: 'itin', onclick: preview },
    h('div', null, h('strong', null, fmtDateTime(it.startTime, it.legs?.[0]?.from?.tz)), ' → ', h('strong', null, fmtDateTime(it.endTime, it.legs?.at(-1)?.to?.tz)),
      ' ', h('span', { class: 'muted' }, `${fmtDuration(it.startTime, it.endTime)}, ${it.transfers ?? Math.max(0, transit.length - 1)} changes`)),
    h('ul', { class: 'itin-legs' }, transit.map((l: any) => h('li', { class: 'small' },
      h('span', { class: 'badge mode-' + motisMode(l.mode) }, modeLabel(motisMode(l.mode))), ' ',
      `${l.displayName ?? l.routeShortName ?? ''} ${l.agencyName ? '(' + l.agencyName + ')' : ''}: ${l.from.name} ${fmtDateTime(l.startTime, l.from.tz)} → ${l.to.name} ${fmtDateTime(l.endTime, l.to.tz)}`,
      ' · ', formatDistance(lineLengthM(motisGeometry(l)), store.units)))),
    h('button', { class: 'primary', onclick: async (e: Event) => { e.stopPropagation(); await saveItinerary(transit); } }, `Save ${transit.length} leg${transit.length === 1 ? '' : 's'}`));
}

async function saveItinerary(transit: any[]) {
  toast('Saving… long straight sections are re-routed along the track or road.');
  for (const l of transit) {
    const d = await draftFromMotis(l);
    if (d.warning) toast(d.warning, undefined, true);
    await store.create<Leg>('legs', {
      ...d.fields, mode: d.mode, geometry: d.geometry, original_geometry: d.original_geometry ?? null,
      method: d.method, source: 'transitous', engine_distance_m: d.engine_distance_m ?? null,
    });
  }
  showDraftLine([]);
  toast(`Saved ${transit.length} leg${transit.length === 1 ? '' : 's'} to the itinerary.`);
}

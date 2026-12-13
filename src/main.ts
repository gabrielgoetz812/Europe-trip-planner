import './style.css';
import { store } from './store';
import { initMap, renderData, getMap, startDrawing, stopDrawing, undoPoint, measureText, setBorderEmphasis, restoreOverlays, onOverlayError, OVERLAYS, setOverlayAllowed, pickPoint } from './map';
import { itinerary, markersPanel, layersPanel, schengenPanel, exportPanel, creditsPanel, finishDrawnLeg, setCountryIndex, setFeatures, features } from './ui/panels';
import { searchPanel } from './ui/search';
import { calendarPanel } from './ui/calendar';
import { mountPlaceSearch } from './ui/placesearch';
import { editLeg, editMarker, resolveConflict, nearestMarkerName } from './ui/editors';
import { toast, h, ago, who, modal } from './ui/dom';
import { snapLeg } from './legs';
import { buildCountryIndex } from './lib/countries';
import { api } from './api';
import type { Mode, Leg } from './lib/types';

const $ = <T extends HTMLElement>(s: string) => document.querySelector(s) as T;
let tab = localStorage.getItem('etp:tab') ?? 'itinerary';

const PANELS: Record<string, () => HTMLElement> = {
  itinerary, markers: markersPanel, layers: layersPanel, schengen: schengenPanel, export: exportPanel, credits: creditsPanel,
  search: () => searchPanel(() => renderPanel(true)),
  calendar: () => calendarPanel(() => renderPanel(true)),
};

function renderPanel(force = false) {
  // Don't rebuild the search form on background syncs; it would drop typing and suggestions.
  if (tab === 'search' && !force && $('#panel').childElementCount) return;
  if (document.body.dataset.tab !== tab) { document.body.dataset.tab = tab; getMap()?.resize(); }
  const scroll = $('#panel').scrollTop;
  $('#panel').replaceChildren(PANELS[tab]());
  $('#panel').scrollTop = scroll;
  document.querySelectorAll<HTMLButtonElement>('#tabs [data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
}

function renderStatus() {
  const t = store.trip;
  const latest = [...store.legs, ...store.markers].sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0];
  $('#status').replaceChildren(h('span', null,
    store.offline ? h('span', { class: 'offline' }, 'Offline: showing the last synced copy. ') : null,
    store.me ? h('span', null, `Signed in as ${store.me}. `) : null,
    latest ? h('span', { class: 'muted' }, `Last change: ${who(latest.updated_by)}, ${ago(latest.updated_at)}.`) : null,
    t ? null : h('span', null, 'Loading…')));
  const sel = store.selected;
  $('[data-tool=snap]').classList.toggle('ready', sel?.kind === 'leg');
}

function setTab(t: string) {
  tab = t; localStorage.setItem('etp:tab', t);
  if (sheet() === 'peek') setSheet('half');
  renderPanel(true);
}

// ---------- Bottom sheet (phone) ----------
const sheet = () => $('#sidebar').dataset.sheet as 'peek' | 'half' | 'full';
const setSheet = (s: 'peek' | 'half' | 'full') => ($('#sidebar').dataset.sheet = s);
function initSheet() {
  const handle = $('#sheet-handle');
  let startY = 0, startH = 0, moved = false;
  handle.addEventListener('click', () => { if (!moved) setSheet(sheet() === 'peek' ? 'half' : sheet() === 'half' ? 'full' : 'peek'); });
  handle.addEventListener('pointerdown', (e) => { startY = e.clientY; startH = $('#sidebar').getBoundingClientRect().height; moved = false; handle.setPointerCapture(e.pointerId); });
  handle.addEventListener('pointermove', (e) => { if (handle.hasPointerCapture(e.pointerId) && Math.abs(e.clientY - startY) > 8) moved = true; });
  handle.addEventListener('pointerup', (e) => {
    if (!moved) return;
    const hgt = startH - (e.clientY - startY), vh = window.innerHeight;
    setSheet(hgt < vh * 0.25 ? 'peek' : hgt < vh * 0.7 ? 'half' : 'full');
  });
  $('#collapse').addEventListener('click', () => { document.body.classList.add('collapsed'); $('#expand').hidden = false; getMap()?.resize(); });
  $('#expand').addEventListener('click', () => { document.body.classList.remove('collapsed'); $('#expand').hidden = true; getMap()?.resize(); });
}

// ---------- Toolbar ----------
type Tool = 'leg' | 'measure' | null;
let activeTool: Tool = null;
function endTool() {
  activeTool = null;
  stopDrawing();
  $('#drawbar').hidden = true;
  document.querySelectorAll('#toolbar button').forEach((b) => b.classList.remove('on'));
}
function beginDraw(tool: 'leg' | 'measure') {
  endTool();
  activeTool = tool;
  $(`[data-tool=${tool}]`).classList.add('on');
  $('#drawbar').hidden = false;
  ($('#draw-done') as HTMLButtonElement).hidden = tool === 'measure';
  if (window.innerWidth < 900) setSheet('peek');
  const mode = ($('#draw-mode') as HTMLSelectElement).value;
  startDrawing((pts) => {
    $('#drawbar-text').textContent = pts.length < 2
      ? (tool === 'leg' ? `Tap the map to add points for a ${mode} leg (${pts.length} so far)` : 'Tap points to measure')
      : `${pts.length} points · ${measureText(pts)}`;
    ($('#draw-done') as HTMLButtonElement).disabled = pts.length < 2;
  });
}
function initToolbar() {
  $('#toolbar').addEventListener('click', async (e) => {
    const b = (e.target as HTMLElement).closest('button[data-tool]') as HTMLButtonElement | null;
    if (!b) return;
    const t = b.dataset.tool;
    if (t === 'leg' || t === 'measure') return activeTool === t ? endTool() : beginDraw(t);
    endTool();
    if (t === 'marker') {
      toast('Tap the map where the marker goes.');
      if (window.innerWidth < 900) setSheet('peek');
      const p = await pickPoint();
      await editMarker({ lat: p[1], lng: p[0] });
    }
    if (t === 'snap') {
      // Snap works on the selected leg; with none selected, the next leg tapped is snapped.
      let leg = store.legs.find((l) => l.id === store.selected?.id);
      if (!leg) {
        if (!store.legs.length) return toast('Draw a leg first, then snap it to rail or road.');
        b.classList.add('on');
        toast('Tap the leg to snap (on the map or in the itinerary).');
        if (window.innerWidth < 900) setSheet('peek');
        const id = await new Promise<string | null>((resolve) => {
          const off = store.subscribe(() => { if (store.selected?.kind === 'leg') { off(); resolve(store.selected.id); } });
          document.addEventListener('keydown', function esc(e) { if (e.key === 'Escape') { document.removeEventListener('keydown', esc); off(); resolve(null); } });
        });
        b.classList.remove('on');
        leg = store.legs.find((l) => l.id === id);
        if (!leg) return;
      }
      await snapWithChoice(leg);
    }
  });
  $('#draw-undo').addEventListener('click', () => undoPoint());
  $('#draw-cancel').addEventListener('click', () => endTool());
  $('#draw-done').addEventListener('click', async () => {
    const mode = ($('#draw-mode') as HTMLSelectElement).value as Mode;
    const pts = stopDrawing();
    endTool();
    if (pts.length < 2) return;
    await finishDrawnLeg(mode, pts, { from: nearestMarkerName(pts[0]), to: nearestMarkerName(pts[pts.length - 1]) });
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && activeTool) endTool(); });
}

async function snapWithChoice(leg: Leg) {
  if (leg.mode === 'flight') return toast('Flights are drawn as great-circle lines and are not snapped.');
  const choice = await modal(`Snap ${leg.from_name || 'Start'} → ${leg.to_name || 'End'}`,
    h('p', null, 'Follow the railway (OpenRailRouting) or the road network (Valhalla) through this leg’s points. The current line is kept and can be restored from Edit.'),
    [{ label: 'Snap to rail', value: 'rail', primary: leg.mode === 'train' }, { label: 'Snap to road', value: 'road', primary: leg.mode !== 'train' }, { label: 'Cancel', value: 'cancel' }]);
  if (choice !== 'rail' && choice !== 'road') return;
  toast(`Snapping to ${choice}…`);
  try { const { note } = await snapLeg(leg, choice); toast(note ? `Snapped to ${choice}. ${note}.` : `Snapped to ${choice}.`); }
  catch (err) { toast(`Snap failed: ${(err as Error).message.replace(/\.$/, '')}. Kept the existing line.`, undefined, true); }
}

async function main() {
  store.onToast = (t) => toast(t.text, t.action, t.error);
  store.onConflict = resolveConflict;
  document.querySelectorAll<HTMLButtonElement>('#tabs [data-tab]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab!)));
  document.addEventListener('click', (e) => { if ((e.target as HTMLElement).closest('[data-open-credits]')) { e.preventDefault(); setTab('credits'); } });
  if (window.innerWidth < 900) setSheet('half');
  initSheet();
  initToolbar();
  renderPanel(true);

  const mapReady = initMap($('#map'), (localStorage.getItem('etp:basemap') as any) || 'liberty').then(() => {
    if (localStorage.getItem('etp:borders') === 'off') setBorderEmphasis(false);
    renderData();
  }).catch((e) => toast(`Map failed to load: ${e.message}`, undefined, true));

  fetch('/data/countries.geojson').then((r) => r.json()).then((fc) => { setCountryIndex(buildCountryIndex(fc)); renderPanel(); })
    .catch(() => toast('Could not load country borders; per-country totals and Schengen are unavailable.', undefined, true));

  let lastSel: string | null = null;
  store.subscribe(() => {
    renderData(); renderPanel(); renderStatus();
    // Open the editor when a leg or marker is selected on the map.
    const sel = store.selected;
    const key = sel ? `${sel.kind}:${sel.id}` : null;
    if (key && key !== lastSel) {
      if (sel!.kind === 'leg' && tab !== 'itinerary') setTab('itinerary');
      if (sel!.kind === 'marker') { const m = store.markers.find((x) => x.id === sel!.id); if (m) editMarker(m); }
    }
    lastSel = key;
  });

  try { await store.init(); }
  catch (e) { toast(`Could not reach the server: ${(e as Error).message}`, undefined, true); }
  try {
    const me = await api.me();
    if ((me as any).features) setFeatures((me as any).features);
  } catch { /* offline */ }
  await mapReady;
  if (getMap()) mountPlaceSearch($('#placesearch'));
  setOverlayAllowed((k) => !((OVERLAYS[k] as any).needs === 'orm' && !features.orm));
  if (getMap()) restoreOverlays((k) => !((OVERLAYS[k] as any).needs === 'orm' && !features.orm));
  onOverlayError((k) => toast(`${OVERLAYS[k].label} is not loading right now, so it was switched off.`, undefined, true));
  renderPanel(true); renderStatus();
  store.startSync();

  // Double-click a leg in the list opens its editor.
  $('#panel').addEventListener('dblclick', (e) => {
    const li = (e.target as HTMLElement).closest('li.leg');
    if (!li) return;
    const leg = store.legs.find((l) => l.id === store.selected?.id) as Leg | undefined;
    if (leg) editLeg(leg);
  });

  if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register('/sw.js').catch(() => {});
}

main();

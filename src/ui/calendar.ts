import { h, fmtDate } from './dom';
import { store } from '../store';
import { collectEvents, eventsOnDay, findOverlaps, uncoveredNights, dayIn, type CalEvent } from '../lib/calendar';
import { MODE_COLORS, CATEGORY_ICONS } from '../map';
import { editLeg, editMarker } from './editors';

const state: { month: string | null; view: 'month' | 'list' } = { month: null, view: window.innerWidth < 600 ? 'list' : 'month' };

const time = (iso: string, tz?: string | null) => {
  try { return new Date(iso).toLocaleTimeString(undefined, { timeZone: tz ?? undefined, hour: '2-digit', minute: '2-digit' }); }
  catch { return new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }); }
};

function open(e: CalEvent) {
  if (e.kind === 'leg') { const l = store.legs.find((x) => x.id === e.refId); if (l) editLeg(l); }
  else { const m = store.markers.find((x) => x.id === e.refId); if (m) editMarker(m); }
}

function chip(e: CalEvent, day: string, conflict: Set<string>) {
  const color = e.kind === 'leg' ? MODE_COLORS[e.mode!] : e.kind === 'stay' ? '#3a2f5b' : '#777';
  const label = e.kind === 'leg'
    ? `${dayIn(e.start, e.tz) === day ? time(e.start, e.tz) : '…'} ${e.title}`
    : `${e.kind === 'stay' ? '🛏' : CATEGORY_ICONS[e.category ?? 'other']} ${e.title}${e.kind === 'stay' && e.end === day ? ' (check-out)' : e.kind === 'stay' && e.start === day ? ' (check-in)' : ''}`;
  return h('button', { class: 'cal-chip' + (conflict.has(e.id) ? ' conflict' : ''), style: { '--c': color } as any, title: e.title, onclick: () => open(e) }, label);
}

export function calendarPanel(rerender: () => void): HTMLElement {
  const events = collectEvents(store.legs, store.stays, store.markers);
  const overlaps = findOverlaps(events);
  const conflict = new Set(overlaps.flatMap((o) => [o.a.id, o.b?.id].filter(Boolean) as string[]));
  const gaps = uncoveredNights(events);
  const days = events.flatMap((e) => [e.allDay ? e.start : dayIn(e.start, e.tz), e.allDay ? e.end : dayIn(e.end, e.tzEnd ?? e.tz)]).sort();
  const first = days[0] ?? store.trip?.start_date ?? new Date().toISOString().slice(0, 10);
  const last = days[days.length - 1] ?? first;
  if (!state.month) state.month = first.slice(0, 7);

  const summary = h('div', { class: 'cal-summary' },
    !events.length ? h('p', { class: 'empty' }, 'Nothing dated yet. Add times to legs, check-in/out dates to stays, or dates to markers.') : null,
    overlaps.length ? h('div', { class: 'alert' }, `⚠ ${overlaps.length} overlap${overlaps.length === 1 ? '' : 's'}`,
      h('ul', null, overlaps.map((o) => h('li', { class: 'small' },
        o.b ? `${o.a.title} and ${o.b.title}: ${o.detail}` : `${o.a.title}: ${o.detail}`,
        ` (from ${fmtDate(o.on)})`, ' ',
        h('button', { class: 'link', onclick: () => { state.month = o.on.slice(0, 7); state.view = 'month'; rerender(); } }, 'show'))))) :
      events.length ? h('div', { class: 'ok' }, 'No overlapping travel or stays.') : null,
    gaps.length ? h('div', { class: 'warn small' }, `No accommodation for ${gaps.length} night${gaps.length === 1 ? '' : 's'}: ${gaps.map(fmtDate).join(', ')}`) : null);

  const toolbar = h('div', { class: 'cal-toolbar' },
    h('div', { class: 'chips' }, (['month', 'list'] as const).map((v) =>
      h('button', { class: 'chip' + (state.view === v ? ' on' : ''), onclick: () => { state.view = v; rerender(); } }, v === 'month' ? 'Month' : 'List'))),
    state.view === 'month' ? h('div', { class: 'cal-nav' },
      h('button', { class: 'icon', 'aria-label': 'Previous month', onclick: () => { state.month = shift(state.month!, -1); rerender(); } }, '‹'),
      h('strong', null, new Date(state.month + '-01T12:00:00Z').toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' })),
      h('button', { class: 'icon', 'aria-label': 'Next month', onclick: () => { state.month = shift(state.month!, 1); rerender(); } }, '›')) : null);

  return h('div', { class: 'panel calendar' }, summary, toolbar,
    state.view === 'month' ? monthGrid(events, conflict) : listView(events, conflict, first, last));
}

const shift = (ym: string, n: number) => {
  const d = new Date(ym + '-01T12:00:00Z'); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7);
};

function monthGrid(events: CalEvent[], conflict: Set<string>) {
  const start = new Date(state.month + '-01T12:00:00Z');
  const lead = (start.getUTCDay() + 6) % 7; // Monday first
  const gridStart = new Date(start.getTime() - lead * 86400000);
  const today = new Date().toISOString().slice(0, 10);
  const cells: HTMLElement[] = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(gridStart.getTime() + i * 86400000).toISOString().slice(0, 10);
    if (i >= 35 && d.slice(0, 7) !== state.month) break;
    const evs = eventsOnDay(events, d);
    cells.push(h('div', { class: 'cal-day' + (d.slice(0, 7) !== state.month ? ' other' : '') + (d === today ? ' today' : '') + (evs.some((e) => conflict.has(e.id)) ? ' has-conflict' : '') },
      h('div', { class: 'cal-date' }, String(Number(d.slice(8)))), evs.map((e) => chip(e, d, conflict))));
  }
  return h('div', { class: 'cal-grid' }, ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((w) => h('div', { class: 'cal-head' }, w)), cells);
}

function listView(events: CalEvent[], conflict: Set<string>, first: string, last: string) {
  const out: HTMLElement[] = [];
  for (let t = Date.parse(first + 'T00:00:00Z'); t <= Date.parse(last + 'T00:00:00Z'); t += 86400000) {
    const d = new Date(t).toISOString().slice(0, 10);
    const evs = eventsOnDay(events, d);
    out.push(h('div', { class: 'cal-row' + (evs.some((e) => conflict.has(e.id)) ? ' has-conflict' : '') },
      h('div', { class: 'cal-row-date' }, new Date(d + 'T12:00:00Z').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })),
      h('div', { class: 'cal-row-items' }, evs.length ? evs.map((e) => chip(e, d, conflict)) : h('span', { class: 'muted small' }, '—'))));
  }
  return h('div', { class: 'cal-list' }, out);
}

import { h, modal, toast, fmtDate, who, ago } from './dom';
import { isValidZone, isoToZonedInput, zonedInputToISO, zoneOptions } from '../lib/tz';
import { store } from '../store';
import { MODES, MARKER_CATEGORIES, isEstimate, type Leg, type Marker, type Stay, type Mode, type LngLat } from '../lib/types';
import { checkLeg, formatDistance, pointDistanceM } from '../lib/geo';
import { snapLeg, moveLegEndpoint } from '../legs';
import { pickPlace } from '../map';
import { CATEGORY_ICONS, MODE_COLORS } from '../map';
import { modeLabel } from '../lib/export';
import { estimateFlightMinutes, fmtMinutes } from '../lib/flight';

export const METHOD_LABELS: Record<string, string> = {
  rail_routed: 'Routed on rail', road_routed: 'Routed on road', ferry_routed: 'Routed (ferry)',
  timetable_shape: 'Timetable shape', hand_drawn: 'Hand-drawn (estimate)', straight_line: 'Straight line (estimate)',
};
export const methodBadge = (m: string) => h('span', { class: 'badge method ' + (isEstimate(m as any) ? 'estimate' : ''), title: METHOD_LABELS[m] }, METHOD_LABELS[m] ?? m);
export const modeBadge = (m: Mode) => h('span', { class: 'badge mode', style: { background: MODE_COLORS[m] } }, modeLabel(m));

const field = (label: string, input: HTMLElement) => h('label', { class: 'field' }, h('span', null, label), input);
const val = (form: HTMLElement, name: string) => (form.querySelector(`[name="${name}"]`) as HTMLInputElement).value.trim();
const nul = (s: string) => (s === '' ? null : s);

export function nearestMarkerName(p: LngLat, maxM = 3000): string {
  let best = { d: Infinity, name: '' };
  for (const m of store.markers) {
    const d = pointDistanceM(p, [m.lng, m.lat]);
    if (d < best.d) best = { d, name: m.name };
  }
  return best.d <= maxM ? best.name : '';
}

/**
 * The detail fields shared by the new-leg dialog and the leg editor: times, operator / flight
 * number, booking, cost and notes. For flights, an estimated direct flight time is shown and
 * fills the arrival time when only the departure is set.
 */
export function legDetailFields(leg: Partial<Leg>, mode: Mode, flightDistanceM?: number): HTMLElement {
  const est = mode === 'flight' && flightDistanceM ? estimateFlightMinutes(flightDistanceM) : null;
  const tzFrom = h('input', { name: 'timezone_from', list: 'tz-list', value: leg.timezone_from ?? '', placeholder: 'e.g. America/Denver', autocomplete: 'off' });
  const tzTo = h('input', { name: 'timezone_to', list: 'tz-list', value: leg.timezone_to ?? '', placeholder: 'e.g. Europe/Madrid', autocomplete: 'off' });
  for (const i of [tzFrom, tzTo]) i.addEventListener('change', () => i.setCustomValidity(!i.value.trim() || isValidZone(i.value.trim()) ? '' : 'Unknown time zone. Pick one from the list, e.g. America/Denver.'));
  // Times are wall-clock times at the place, in the zone next to them (your device's zone if blank).
  const dep = h('input', { type: 'datetime-local', name: 'depart_at', value: isoToZonedInput(leg.depart_at ?? null, leg.timezone_from) });
  const arr = h('input', { type: 'datetime-local', name: 'arrive_at', value: isoToZonedInput(leg.arrive_at ?? null, leg.timezone_to) });
  const fillArrival = () => {
    if (!est || !dep.value) return;
    const depIso = zonedInputToISO(dep.value, zoneOrNull(tzFrom.value));
    if (!depIso) return;
    arr.value = isoToZonedInput(new Date(Date.parse(depIso) + est * 60000).toISOString(), zoneOrNull(tzTo.value));
  };
  dep.addEventListener('change', () => { if (est && !arr.value) fillArrival(); });
  const isFlight = mode === 'flight';
  return h('div', { class: 'details' },
    h('datalist', { id: 'tz-list' }, zoneOptions().map((o) => h('option', { value: o.value, label: o.label }))),
    est ? h('div', { class: 'flight-est' },
      `Estimated direct flight time: ${fmtMinutes(est)} gate to gate`,
      h('button', { type: 'button', class: 'link', onclick: fillArrival }, 'Set arrival from departure'),
      h('div', { class: 'muted small' }, 'Rough guide: 40 min taxi/climb/descent plus great-circle distance at 800 km/h. Check the airline timetable.')) : null,
    h('div', { class: 'row' },
      field('Depart (local time there)', dep),
      field('Departure time zone', tzFrom)),
    h('div', { class: 'row' },
      field('Arrive (local time there)', arr),
      field('Arrival time zone', tzTo)),
    h('div', { class: 'muted small', style: { margin: '-4px 0 8px' } }, `Type a city or region to filter the time zones (e.g. Denver, New_York, Madrid). Blank uses this device's zone (${Intl.DateTimeFormat().resolvedOptions().timeZone}).`),
    h('div', { class: 'row' },
      field(isFlight ? 'Airline' : 'Operator', h('input', { name: 'operator', value: leg.operator ?? '' })),
      field(isFlight ? 'Flight number' : 'Service', h('input', { name: 'service_name', value: leg.service_name ?? '', placeholder: isFlight ? 'e.g. IB 3177' : '' }))),
    h('div', { class: 'row' },
      field('Booking ref', h('input', { name: 'booking_ref', value: leg.booking_ref ?? '' })),
      field('Cost', h('input', { name: 'cost_amount', type: 'number', step: '0.01', min: '0', value: leg.cost_amount ?? '' })),
      field('Currency', h('input', { name: 'cost_currency', value: leg.cost_currency ?? 'EUR', maxlength: 3, size: 4 }))),
    field(isFlight ? 'Notes (terminal, baggage, seats…)' : 'Notes', h('textarea', { name: 'notes', rows: 3 }, leg.notes ?? '')));
}

/** A valid IANA zone name, or null (blank or unknown: the device's zone is used). */
const zoneOrNull = (v: string) => { const t = v.trim(); return t && isValidZone(t) ? t : null; };

export function readLegDetails(form: HTMLElement): Partial<Leg> {
  const cost = val(form, 'cost_amount');
  return {
    depart_at: zonedInputToISO(val(form, 'depart_at'), zoneOrNull(val(form, 'timezone_from'))),
    arrive_at: zonedInputToISO(val(form, 'arrive_at'), zoneOrNull(val(form, 'timezone_to'))),
    timezone_from: zoneOrNull(val(form, 'timezone_from')), timezone_to: zoneOrNull(val(form, 'timezone_to')),
    operator: nul(val(form, 'operator')), service_name: nul(val(form, 'service_name')), booking_ref: nul(val(form, 'booking_ref')),
    cost_amount: cost === '' ? null : Number(cost), cost_currency: nul(val(form, 'cost_currency').toUpperCase()), notes: nul(val(form, 'notes')),
  };
}

export async function editLeg(leg: Leg) {
  const c = checkLeg(leg.geometry, leg.engine_distance_m);
  const form = h('div', { class: 'form' },
    h('div', { class: 'leg-facts' },
      modeBadge(leg.mode), ' ', methodBadge(leg.method),
      h('div', null, h('strong', null, formatDistance(leg.distance_m, store.units)), ' along the line',
        c.straight_m ? ` · straight line ${formatDistance(c.straight_m, store.units)} (×${c.ratio!.toFixed(2)})` : ''),
      leg.engine_distance_m ? h('div', { class: 'muted' }, `Engine reported ${formatDistance(leg.engine_distance_m, store.units)} (source: ${leg.source})`) : null,
      c.flags.map((f) => h('div', { class: 'warn' }, '⚠ ', f)),
      h('div', { class: 'muted small' }, `Last changed by ${who(leg.updated_by)} ${ago(leg.updated_at)}`)),
    field('Mode', h('select', { name: 'mode' }, MODES.map((m) => h('option', { value: m, selected: m === leg.mode }, modeLabel(m))))),
    h('div', { class: 'row' }, field('From', h('input', { name: 'from_name', value: leg.from_name })), field('To', h('input', { name: 'to_name', value: leg.to_name }))),
    legDetailFields(leg, leg.mode, leg.mode === 'flight' ? c.straight_m : undefined),
    field('Color (blank = mode color)', h('input', { name: 'color', type: 'color', value: leg.color ?? MODE_COLORS[leg.mode] })),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'reset_color' }), ' Use the mode color'),
  );
  const buttons = [
    { label: 'Save', value: 'save', primary: true },
    { label: 'Move start', value: 'move-start' },
    { label: 'Move end', value: 'move-end' },
    { label: 'Snap to rail', value: 'rail' },
    { label: 'Snap to road', value: 'road' },
    ...(leg.original_geometry ? [{ label: 'Restore original line', value: 'orig' }] : []),
    { label: 'Delete', value: 'delete', danger: true },
    { label: 'Close', value: 'cancel' },
  ];
  const r = await modal(`${leg.seq}. ${leg.from_name || 'Start'} → ${leg.to_name || 'End'}`, form, buttons);
  if (!r || r === 'cancel') return;
  if (r === 'delete') return store.remove('legs', leg.id, `leg ${leg.from_name} → ${leg.to_name}`);
  if (r === 'move-start' || r === 'move-end') return moveEndpoint(leg, r === 'move-start' ? 'start' : 'end');
  if (r === 'rail' || r === 'road') {
    toast(`Snapping to ${r}…`);
    try { const { note } = await snapLeg(leg, r); toast(note ? `Snapped to ${r}. ${note}.` : `Snapped to ${r}.`); } catch (e) { toast(`Snap failed: ${(e as Error).message.replace(/\.$/, '')}. Kept the existing line.`, undefined, true); }
    return;
  }
  if (r === 'orig') {
    await store.update<Leg>('legs', leg.id, { geometry: leg.original_geometry!, original_geometry: leg.geometry, method: leg.source === 'transitous' ? 'timetable_shape' : 'hand_drawn', engine_distance_m: null }, leg.version);
    return;
  }
  const resetColor = (form.querySelector('[name=reset_color]') as HTMLInputElement).checked;
  const color = val(form, 'color');
  await store.update<Leg>('legs', leg.id, {
    mode: val(form, 'mode') as Mode, from_name: val(form, 'from_name'), to_name: val(form, 'to_name'),
    ...readLegDetails(form),
    color: resetColor || color.toLowerCase() === MODE_COLORS[leg.mode] ? null : color,
  }, leg.version);
}

export async function editMarker(m: Partial<Marker> & { lat: number; lng: number }) {
  const isNew = !m.id;
  const stays = isNew ? [] : store.stays.filter((s) => s.marker_id === m.id);
  const form = h('div', { class: 'form' },
    field('Name', h('input', { name: 'name', value: m.name ?? '', required: true, autofocus: true })),
    h('div', { class: 'row' },
      field('Category', h('select', { name: 'category' }, MARKER_CATEGORIES.map((c) => h('option', { value: c, selected: c === (m.category ?? 'other') }, `${CATEGORY_ICONS[c]} ${c}`)))),
      field('Icon (emoji, optional)', h('input', { name: 'icon', value: m.icon ?? '', maxlength: 4, size: 4 })),
      field('Color', h('input', { name: 'color', type: 'color', value: m.color ?? '#333333' }))),
    h('div', { class: 'row' },
      field('From date', h('input', { type: 'date', name: 'date_from', value: m.date_from ?? '' })),
      field('To date', h('input', { type: 'date', name: 'date_to', value: m.date_to ?? '' }))),
    field('Link', h('input', { name: 'link', type: 'url', value: m.link ?? '', placeholder: 'https://' })),
    field('Notes', h('textarea', { name: 'notes', rows: 3 }, m.notes ?? '')),
    h('p', { class: 'muted small' }, `${m.lat.toFixed(5)}, ${m.lng.toFixed(5)}`),
    !isNew ? h('div', { class: 'stays' },
      h('h3', null, 'Stays here'),
      stays.length ? stays.map((s) => h('div', { class: 'stay-row' }, `${fmtDate(s.check_in)} → ${fmtDate(s.check_out)}`, s.notes ? ` · ${s.notes}` : '',
        ' ', h('button', { type: 'button', class: 'link', onclick: () => store.remove('stays', s.id, 'stay') }, 'remove'))) : h('p', { class: 'muted small' }, 'None. Stays drive the Schengen counter and calendar export.'),
      h('div', { class: 'row' },
        field('Check-in', h('input', { type: 'date', name: 'check_in' })),
        field('Check-out', h('input', { type: 'date', name: 'check_out' }))),
    ) : null,
  );
  const r = await modal(isNew ? 'New marker' : `Edit ${m.name}`, form, [
    { label: 'Save', value: 'save', primary: true },
    ...(!isNew ? [{ label: 'Delete', value: 'delete', danger: true }] : []),
    { label: 'Cancel', value: 'cancel' },
  ]);
  if (!r || r === 'cancel') return;
  if (r === 'delete') return store.remove('markers', m.id!, `marker ${m.name}`);
  const body: Partial<Marker> = {
    name: val(form, 'name') || 'Untitled', category: val(form, 'category') as Marker['category'], icon: nul(val(form, 'icon')), color: val(form, 'color'),
    date_from: nul(val(form, 'date_from')), date_to: nul(val(form, 'date_to')), link: nul(val(form, 'link')), notes: nul(val(form, 'notes')),
  };
  if (body.link && !/^https?:\/\//i.test(body.link)) body.link = 'https://' + body.link;
  let saved: Marker | null;
  if (isNew) saved = await store.create<Marker>('markers', { ...body, lat: m.lat, lng: m.lng });
  else saved = await store.update<Marker>('markers', m.id!, body, m.version!);
  if (saved && !isNew) {
    const ci = val(form, 'check_in'), co = val(form, 'check_out');
    if (ci && co) {
      if (co < ci) toast('Check-out is before check-in; stay not added.', undefined, true);
      else await store.create<Stay>('stays', { marker_id: saved.id, check_in: ci, check_out: co });
    }
  }
}

/** Ask which copy to keep when someone else changed the same item. */
export async function resolveConflict(kind: string, mine: any, theirs: any): Promise<'mine' | 'theirs'> {
  const keys = Object.keys(mine).filter((k) => !['version', 'geometry', 'original_geometry'].includes(k) && JSON.stringify(mine[k]) !== JSON.stringify(theirs[k]));
  const table = h('table', { class: 'conflict' },
    h('tr', null, h('th', null, 'Field'), h('th', null, 'Yours'), h('th', null, `Theirs (${who(theirs.updated_by)}, ${ago(theirs.updated_at)})`)),
    keys.map((k) => h('tr', null, h('td', null, k), h('td', null, String(mine[k] ?? '')), h('td', null, String(theirs[k] ?? '')))));
  const r = await modal(`This ${kind.replace(/s$/, '')} was changed by someone else`, h('div', null, table), [
    { label: 'Keep mine', value: 'mine', primary: true }, { label: 'Keep theirs', value: 'theirs' }]);
  return r === 'mine' ? 'mine' : 'theirs';
}

/** Pick a new start or end on the map (tapping a marker uses it exactly), confirm the name, then update the leg. */
async function moveEndpoint(leg: Leg, which: 'start' | 'end') {
  if (window.innerWidth < 900) document.getElementById('sidebar')!.dataset.sheet = 'peek';
  toast(`Tap the new ${which} point on the map, or tap one of your markers. Esc cancels.`);
  let picked: { point: LngLat; markerName?: string };
  try { picked = await pickPlace(); } catch { return; }
  const suggested = picked.markerName ?? (nearestMarkerName(picked.point, 1500) || (which === 'start' ? leg.from_name : leg.to_name));
  const nameInput = h('input', { name: 'name', value: suggested });
  const ok = await modal(`New ${which} for ${leg.from_name || 'Start'} → ${leg.to_name || 'End'}`, h('div', { class: 'form' },
    field(`${which === 'start' ? 'From' : 'To'} name`, nameInput),
    h('p', { class: 'small muted' }, leg.method === 'hand_drawn' || leg.method === 'straight_line' || leg.mode === 'flight'
      ? 'The line’s end point moves; the rest of the line stays.'
      : 'The leg is re-routed from the new point, keeping its current path where it can. The old line can be restored from Edit.')),
    [{ label: 'Update leg', value: 'ok', primary: true }, { label: 'Cancel', value: 'cancel' }]);
  if (ok !== 'ok') return;
  toast('Updating leg…');
  const fresh = store.legs.find((l) => l.id === leg.id) ?? leg;
  const { saved, warning } = await moveLegEndpoint(fresh, which, picked.point, nameInput.value.trim());
  if (warning) toast(warning, undefined, true);
  else if (saved) toast(`Moved the ${which}. Now ${formatDistance(saved.distance_m, store.units)}.`);
}

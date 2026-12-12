import { api, ApiError } from './api';
import type { Leg, Marker, Stay, Trip, TripBundle } from './lib/types';

type Listener = () => void;
const OFFLINE_KEY = 'etp:lastBundle';

export interface Toast { text: string; action?: { label: string; run: () => void }; error?: boolean }

class Store {
  bundle: TripBundle | null = null;
  me = '';
  offline = false;
  lastSync: Date | null = null;
  units: 'km' | 'mi' = (localStorage.getItem('etp:units') as 'km' | 'mi') || 'km';
  selected: { kind: 'leg' | 'marker'; id: string } | null = null;
  private listeners = new Set<Listener>();
  onToast: (t: Toast) => void = () => {};
  onConflict: (kind: string, mine: any, theirs: any) => Promise<'mine' | 'theirs'> = async () => 'theirs';

  subscribe(fn: Listener) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit() { this.listeners.forEach((f) => f()); }

  setUnits(u: 'km' | 'mi') { this.units = u; localStorage.setItem('etp:units', u); this.emit(); }
  select(sel: Store['selected']) { this.selected = sel; this.emit(); }

  get trip(): Trip | null { return this.bundle?.trip ?? null; }
  get legs(): Leg[] { return (this.bundle?.legs ?? []).slice().sort((a, b) => a.seq - b.seq); }
  get markers(): Marker[] { return this.bundle?.markers ?? []; }
  get stays(): Stay[] { return this.bundle?.stays ?? []; }

  async init() {
    const cached = localStorage.getItem(OFFLINE_KEY);
    if (cached) { try { this.bundle = JSON.parse(cached); this.emit(); } catch { /* ignore */ } }
    try {
      this.me = (await api.me()).email;
      let trips = await api.trips();
      if (!trips.length) trips = [await api.createTrip({ name: 'Europe trip' })];
      const wanted = localStorage.getItem('etp:tripId');
      const trip = trips.find((t) => t.id === wanted) ?? trips[0];
      localStorage.setItem('etp:tripId', trip.id);
      await this.refresh(trip.id);
    } catch (e) {
      this.offline = true;
      this.emit();
      if (!this.bundle) throw e;
    }
  }

  async refresh(tripId = this.trip?.id) {
    if (!tripId) return;
    try {
      const b = await api.bundle(tripId);
      this.bundle = b;
      this.offline = false;
      this.lastSync = new Date();
      localStorage.setItem(OFFLINE_KEY, JSON.stringify(b));
    } catch (e) {
      this.offline = e instanceof ApiError && e.status === 0;
    }
    this.emit();
  }

  /** Start the sync loop: refetch on window focus and every 30 s while the tab is visible. */
  startSync() {
    window.addEventListener('focus', () => this.refresh());
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') this.refresh(); });
    setInterval(() => { if (document.visibilityState === 'visible') this.refresh(); }, 30_000);
  }

  private replace<T extends { id: string }>(coll: 'legs' | 'markers' | 'stays', row: T) {
    if (!this.bundle) return;
    const list = this.bundle[coll] as unknown as T[];
    const i = list.findIndex((x) => x.id === row.id);
    if ((row as any).deleted_at) { if (i >= 0) list.splice(i, 1); }
    else if (i >= 0) list[i] = row; else list.push(row);
    localStorage.setItem(OFFLINE_KEY, JSON.stringify(this.bundle));
    this.emit();
  }

  async create<T extends { id: string }>(coll: 'legs' | 'markers' | 'stays', body: Partial<T>): Promise<T> {
    const row = await api.create<T>(this.trip!.id, coll, body);
    this.replace(coll, row);
    return row;
  }

  /** Save with version check. On 409, ask the user: keep mine (overwrite) or keep theirs. */
  async update<T extends { id: string; version: number }>(coll: 'legs' | 'markers' | 'stays', id: string, patch: Partial<T>, version: number): Promise<T | null> {
    try {
      const row = await api.update<T>(coll, id, { ...patch, version });
      this.replace(coll, row);
      return row;
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && e.body?.current) {
        const theirs = e.body.current;
        const choice = await this.onConflict(coll, patch, theirs);
        if (choice === 'mine') return this.update(coll, id, patch, theirs.version);
        this.replace(coll, theirs);
        return theirs;
      }
      this.onToast({ text: `Save failed: ${(e as Error).message}`, error: true });
      return null;
    }
  }

  async remove(coll: 'legs' | 'markers' | 'stays', id: string, label: string) {
    const row = await api.remove<any>(coll, id);
    this.replace(coll, row);
    if (this.selected?.id === id) this.selected = null;
    this.onToast({ text: `Deleted ${label}`, action: { label: 'Undo', run: async () => this.replace(coll, await api.restore<any>(coll, id)) } });
  }

  async setSetting(key: string, value: string | null) {
    if (!this.bundle) return;
    await api.setSetting(this.trip!.id, key, value);
    if (value == null) delete this.bundle.settings[key]; else this.bundle.settings[key] = value;
    this.emit();
  }
}

export const store = new Store();

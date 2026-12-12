export type Mode = 'train' | 'bus' | 'ferry' | 'walk' | 'drive' | 'flight';
export const MODES: Mode[] = ['train', 'bus', 'ferry', 'walk', 'drive', 'flight'];

export type Method =
  | 'rail_routed'
  | 'road_routed'
  | 'ferry_routed'
  | 'timetable_shape'
  | 'hand_drawn'
  | 'straight_line';

export type Source = 'openrailrouting' | 'valhalla' | 'transitous' | 'manual';

export type LngLat = [number, number];

export interface LineString {
  type: 'LineString';
  coordinates: LngLat[];
}

export interface Trip {
  id: string;
  name: string;
  start_date: string | null;
  end_date: string | null;
  created_at: string;
  updated_at: string;
  updated_by: string | null;
  version: number;
}

export interface Leg {
  id: string;
  trip_id: string;
  seq: number;
  mode: Mode;
  from_name: string;
  from_lat: number;
  from_lng: number;
  to_name: string;
  to_lat: number;
  to_lng: number;
  depart_at: string | null;
  arrive_at: string | null;
  timezone_from: string | null;
  timezone_to: string | null;
  geometry: LineString;
  original_geometry: LineString | null;
  distance_m: number;
  engine_distance_m: number | null;
  method: Method;
  source: Source;
  operator: string | null;
  service_name: string | null;
  booking_ref: string | null;
  cost_amount: number | null;
  cost_currency: string | null;
  notes: string | null;
  color: string | null;
  created_at: string;
  updated_at: string;
  updated_by: string | null;
  deleted_at: string | null;
  version: number;
}

export type MarkerCategory = 'stay' | 'sight' | 'food' | 'station' | 'other';
export const MARKER_CATEGORIES: MarkerCategory[] = ['stay', 'sight', 'food', 'station', 'other'];

export interface Marker {
  id: string;
  trip_id: string;
  lat: number;
  lng: number;
  name: string;
  category: MarkerCategory;
  icon: string | null;
  color: string | null;
  notes: string | null;
  date_from: string | null;
  date_to: string | null;
  link: string | null;
  created_at: string;
  updated_at: string;
  updated_by: string | null;
  deleted_at: string | null;
  version: number;
}

export interface Stay {
  id: string;
  trip_id: string;
  marker_id: string;
  check_in: string;
  check_out: string;
  country_code: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  updated_by: string | null;
  deleted_at: string | null;
  version: number;
}

export interface TripBundle {
  trip: Trip;
  legs: Leg[];
  markers: Marker[];
  stays: Stay[];
  settings: Record<string, string>;
}

export const ESTIMATE_METHODS: Method[] = ['hand_drawn', 'straight_line'];
export const isEstimate = (m: Method) => ESTIMATE_METHODS.includes(m);

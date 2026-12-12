import { pointDistanceM } from './geo';
import type { LngLat } from './types';

/**
 * Rough gate-to-gate (block) time for a direct flight: a fixed 40 min for taxi, climb and
 * descent plus the great-circle distance at an average 800 km/h, rounded to 5 minutes.
 * This is a planning heuristic, not a schedule: real block times vary by airline, route,
 * winds and airport congestion. Check the airline's timetable before relying on it.
 */
export const FLIGHT_OVERHEAD_MIN = 40;
export const FLIGHT_AVG_KMH = 800;

export function estimateFlightMinutes(distanceM: number): number {
  const raw = FLIGHT_OVERHEAD_MIN + (distanceM / 1000 / FLIGHT_AVG_KMH) * 60;
  return Math.round(raw / 5) * 5;
}

export function estimateFlightMinutesBetween(a: LngLat, b: LngLat): number {
  return estimateFlightMinutes(pointDistanceM(a, b));
}

export const fmtMinutes = (m: number) => `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;

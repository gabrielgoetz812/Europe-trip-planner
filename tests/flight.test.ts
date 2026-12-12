import { describe, it, expect } from 'vitest';
import { estimateFlightMinutes, estimateFlightMinutesBetween, fmtMinutes } from '../src/lib/flight';

describe('flight time estimate', () => {
  it('adds a 40-minute overhead to distance at 800 km/h, rounded to 5 minutes', () => {
    expect(estimateFlightMinutes(0)).toBe(40);
    expect(estimateFlightMinutes(800_000)).toBe(100);
    expect(estimateFlightMinutes(1_200_000)).toBe(130);
  });
  it('London Heathrow → Madrid Barajas is roughly 2 h', () => {
    const m = estimateFlightMinutesBetween([-0.4543, 51.47], [-3.5676, 40.4983]);
    expect(m).toBeGreaterThanOrEqual(120);
    expect(m).toBeLessThanOrEqual(140);
    expect(fmtMinutes(m)).toMatch(/^2h \d\dm$/);
  });
});

import { describe, it, expect } from 'vitest';
import { zonedInputToISO, isoToZonedInput, zoneOffsetMin, isValidZone, zoneOptions } from '../src/lib/tz';

describe('time zones', () => {
  it('reads wall-clock time in the given zone', () => {
    expect(zonedInputToISO('2027-06-01T10:00', 'Europe/Madrid')).toBe('2027-06-01T08:00:00.000Z'); // CEST +2
    expect(zonedInputToISO('2027-01-15T10:00', 'America/Denver')).toBe('2027-01-15T17:00:00.000Z'); // MST -7
    expect(zonedInputToISO('2027-07-15T18:30', 'America/New_York')).toBe('2027-07-15T22:30:00.000Z'); // EDT -4
    expect(zonedInputToISO('2027-01-15T10:00', 'Europe/London')).toBe('2027-01-15T10:00:00.000Z');
  });
  it('round-trips, including across a DST change', () => {
    for (const [v, tz] of [['2027-03-28T03:30', 'Europe/Madrid'], ['2027-11-07T01:30', 'America/Denver'], ['2027-05-02T23:59', 'Europe/Lisbon']] as const) {
      expect(isoToZonedInput(zonedInputToISO(v, tz), tz)).toBe(v);
    }
  });
  it('reports offsets and validates names', () => {
    expect(zoneOffsetMin('America/Denver', Date.UTC(2027, 0, 1))).toBe(-420);
    expect(isValidZone('America/Denver')).toBe(true);
    expect(isValidZone('Mars/Olympus')).toBe(false);
  });
  it('lists US zones', () => {
    const v = zoneOptions().map((o) => o.value);
    expect(v).toContain('America/Denver');
    expect(v).toContain('America/New_York');
    expect(v.indexOf('Europe/London')).toBeLessThan(v.indexOf('America/Denver'));
  });
});

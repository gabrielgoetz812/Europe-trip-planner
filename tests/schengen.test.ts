import { describe, it, expect } from 'vitest';
import { computeSchengen, rangeDays, fillTimeline } from '../src/lib/schengen';
import { isSchengen } from '../src/lib/schengen-config';

const stay = (from: string, to: string, c: string) => rangeDays(from, to).map((date) => ({ date, countries: [c] }));

describe('Schengen 90/180', () => {
  it('Ireland and the UK do not count', () => {
    expect(isSchengen('IE')).toBe(false);
    expect(isSchengen('GB')).toBe(false);
    expect(isSchengen('FR')).toBe(true);
    expect(isSchengen('AX')).toBe(true);
    expect(isSchengen('GI', '2026-07-14')).toBe(false);
    expect(isSchengen('GI', '2026-07-15')).toBe(true);
    expect(isSchengen('CY')).toBe(false);
  });
  it('counts entry and exit days as full days', () => {
    const r = computeSchengen([...stay('2027-05-01', '2027-05-10', 'FR')]);
    expect(r.days.at(-1)!.usedInWindow).toBe(10);
  });
  it('a day split between the UK and France counts', () => {
    const r = computeSchengen([{ date: '2027-05-01', countries: ['GB', 'FR'] }]);
    expect(r.days[0].schengen).toBe(true);
  });
  it('90 consecutive days reaches the limit on day 90; day 91 is an overstay', () => {
    const r = computeSchengen(stay('2027-01-01', '2027-04-01', 'DE')); // 91 days
    expect(r.limitReachedOn).toBe('2027-03-31');
    expect(r.overstayOn).toBe('2027-04-01');
  });
  it('days older than 180 days drop out of the window', () => {
    const r = computeSchengen([...stay('2027-01-01', '2027-03-31', 'IT'), ...stay('2027-06-30', '2027-06-30', 'IT')]);
    // window for 2027-06-30 covers 2027-01-02..2027-06-30, so 2027-01-01 is excluded
    expect(r.days.at(-1)!.usedInWindow).toBe(89 + 1);
    expect(r.overstayOn).toBeNull();
  });
  it('time outside Schengen does not reset the count', () => {
    const r = computeSchengen([...stay('2027-01-01', '2027-02-14', 'ES'), ...stay('2027-02-15', '2027-03-01', 'GB'), ...stay('2027-03-02', '2027-04-20', 'PT')]);
    expect(r.maxUsed).toBe(45 + 50);
    expect(r.overstayOn).toBe('2027-04-16');
  });
  it('fills gaps with the last known location', () => {
    const t = fillTimeline([{ date: '2027-05-01', countries: ['FR'] }, { date: '2027-05-04', countries: ['IT'] }]);
    expect(t.map((d) => d.countries[0])).toEqual(['FR', 'FR', 'FR', 'IT']);
  });
});

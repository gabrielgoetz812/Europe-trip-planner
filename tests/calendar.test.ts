import { describe, it, expect } from 'vitest';
import { findOverlaps, uncoveredNights, eventsOnDay, dayIn, type CalEvent } from '../src/lib/calendar';

const leg = (id: string, start: string, end: string): CalEvent => ({ kind: 'leg', id, refId: id, title: id, start, end, allDay: false, tz: 'UTC' });
const stay = (id: string, start: string, end: string): CalEvent => ({ kind: 'stay', id, refId: id, title: id, start, end, allDay: true, category: 'stay' });

describe('calendar overlaps', () => {
  it('flags overlapping legs but not back-to-back ones', () => {
    const o = findOverlaps([leg('a', '2027-05-01T08:00Z', '2027-05-01T10:00Z'), leg('b', '2027-05-01T09:30Z', '2027-05-01T11:00Z'), leg('c', '2027-05-01T11:00Z', '2027-05-01T12:00Z')]);
    expect(o).toHaveLength(1);
    expect([o[0].a.id, o[0].b!.id]).toEqual(['a', 'b']);
  });
  it('same-day checkout and check-in is fine; a shared night is not', () => {
    expect(findOverlaps([stay('x', '2027-05-01', '2027-05-04'), stay('y', '2027-05-04', '2027-05-06')])).toHaveLength(0);
    const o = findOverlaps([stay('x', '2027-05-01', '2027-05-05'), stay('y', '2027-05-04', '2027-05-06')]);
    expect(o[0].kind).toBe('stays');
    expect(o[0].on).toBe('2027-05-04');
  });
  it('flags a leg that arrives before it departs', () => {
    expect(findOverlaps([leg('a', '2027-05-01T10:00Z', '2027-05-01T08:00Z')])[0].kind).toBe('bad-times');
  });
  it('lists nights with no accommodation', () => {
    expect(uncoveredNights([stay('x', '2027-05-01', '2027-05-03'), stay('y', '2027-05-05', '2027-05-06')])).toEqual(['2027-05-03', '2027-05-04']);
  });
  it('places an overnight leg on both days in its own zone', () => {
    const e = [leg('n', '2027-05-01T20:00Z', '2027-05-02T07:00Z')];
    expect(eventsOnDay(e, '2027-05-01')).toHaveLength(1);
    expect(eventsOnDay(e, '2027-05-02')).toHaveLength(1);
    expect(dayIn('2027-05-01T23:30:00Z', 'Europe/Madrid')).toBe('2027-05-02');
  });
});

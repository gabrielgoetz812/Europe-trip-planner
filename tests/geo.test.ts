import { describe, it, expect } from 'vitest';
import { lineLengthM, pointDistanceM, straightLineM, checkLeg, decodePolyline, encodePolyline, engineDiscrepancy, hasLongStraightSegment } from '../src/lib/geo';
import type { LineString, LngLat } from '../src/lib/types';

const dms = (d: number, m: number, s: number) => Math.sign(d) * (Math.abs(d) + m / 60 + s / 3600);

describe('geodesic distance (WGS84)', () => {
  it('1° of longitude on the equator = a·π/180 = 111319.4908 m', () => {
    expect(pointDistanceM([0, 0], [1, 0])).toBeCloseTo(111319.4908, 3);
  });
  it('1° of latitude from the equator = 110574.3886 m (WGS84 meridian arc)', () => {
    expect(pointDistanceM([0, 0], [0, 1])).toBeCloseTo(110574.3886, 3);
  });
  it("Vincenty's Flinders Peak → Buninyong example = 54972.271 m", () => {
    const a: LngLat = [dms(144, 25, 29.5244), dms(-37, 57, 3.7203)];
    const b: LngLat = [dms(143, 55, 35.3839), dms(-37, 39, 10.1561)];
    expect(pointDistanceM(a, b)).toBeCloseTo(54972.271, 2);
  });
  it('line length is the sum of its segments and independent of subdivision', () => {
    const a: LngLat = [2.3522, 48.8566], b: LngLat = [13.405, 52.52];
    const direct = pointDistanceM(a, b);
    const line: LineString = { type: 'LineString', coordinates: [a, [7.0, 50.9], b] };
    expect(lineLengthM(line)).toBeGreaterThan(direct);
    expect(straightLineM(line)).toBeCloseTo(direct, 6);
    expect(lineLengthM({ type: 'LineString', coordinates: [a] })).toBe(0);
  });
  it('zero-length segments are handled', () => {
    expect(pointDistanceM([5, 5], [5, 5])).toBe(0);
  });
});

describe('leg checks', () => {
  it('flags engine distance differing by more than 2%', () => {
    const line: LineString = { type: 'LineString', coordinates: [[0, 0], [1, 0]] };
    expect(checkLeg(line, 111319).flags).toHaveLength(0);
    expect(checkLeg(line, 100000).flags.join()).toMatch(/Engine distance differs/);
    expect(engineDiscrepancy(102, 100)).toBeCloseTo(0.02);
    expect(engineDiscrepancy(100, null)).toBeNull();
  });
  it('flags routes more than 2× the straight line', () => {
    const line: LineString = { type: 'LineString', coordinates: [[0, 0], [0, 1], [1, 1], [1, 0.0]] };
    expect(checkLeg(line).ratio!).toBeGreaterThan(2);
    expect(checkLeg(line).flags.join()).toMatch(/review/);
  });
});

describe('polyline', () => {
  it('round-trips at precision 6 and 7', () => {
    const pts: LngLat[] = [[-9.1393, 38.7223], [2.1734, 41.3851], [13.405, 52.52]];
    for (const p of [6, 7]) {
      const back = decodePolyline(encodePolyline(pts, p), p);
      back.forEach((c, i) => { expect(c[0]).toBeCloseTo(pts[i][0], 5); expect(c[1]).toBeCloseTo(pts[i][1], 5); });
    }
  });
  it('decodes the reference Google example (precision 5)', () => {
    // https://developers.google.com/maps/documentation/utilities/polylinealgorithm
    expect(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@', 5)).toEqual([[-120.2, 38.5], [-120.95, 40.7], [-126.453, 43.252]]);
  });
});

describe('straight-segment detection', () => {
  it('flags any segment over 10 km (e.g. a 66.7 km sea crossing inside a shaped leg)', () => {
    const shaped: LineString = { type: 'LineString', coordinates: [[0, 0], [0.02, 0], [0.04, 0.01]] };
    expect(hasLongStraightSegment(shaped)).toBe(false);
    const partial: LineString = { type: 'LineString', coordinates: [[0, 0], [0.02, 0], [0.62, 0]] };
    expect(hasLongStraightSegment(partial)).toBe(true);
  });
});

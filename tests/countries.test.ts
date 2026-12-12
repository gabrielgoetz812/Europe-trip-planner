import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildCountryIndex, countryAt, countriesAlong, lengthByCountry } from '../src/lib/countries';
import { pointDistanceM, lineLengthM } from '../src/lib/geo';

const idx = buildCountryIndex(JSON.parse(readFileSync(new URL('../public/data/countries.geojson', import.meta.url), 'utf8')));

describe('country lookup', () => {
  it.each([
    [[2.3522, 48.8566], 'FR'], [[-6.2603, 53.3498], 'IE'], [[-0.1276, 51.5072], 'GB'], [[-9.1393, 38.7223], 'PT'],
    [[12.4534, 41.9029], 'VA'], [[12.4964, 41.9028], 'IT'], [[7.4246, 43.7384], 'MC'], [[-5.3536, 36.1408], 'GI'],
    [[-5.9301, 54.5973], 'GB'], [[10.7522, 59.9139], 'NO'], [[19.9449, 60.0973], 'AX'],
  ] as [[number, number], string][])('%j → %s', (p, iso) => {
    expect(countryAt(idx, p)?.iso).toBe(iso);
  });
  it('lists countries crossed in order', () => {
    // Paris → Munich (straight line crosses FR, DE)
    const c = countriesAlong(idx, { type: 'LineString', coordinates: [[2.35, 48.86], [11.58, 48.14]] });
    expect(c[0]).toBe('FR');
    expect(c.at(-1)).toBe('DE');
  });
  it('splits length by country and sums to the total', () => {
    const line = { type: 'LineString' as const, coordinates: [[2.35, 48.86], [7.0, 48.8], [11.58, 48.14]] as [number, number][] };
    const parts = lengthByCountry(idx, line, pointDistanceM);
    const sum = Object.values(parts).reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(lineLengthM(line), 3);
    expect(parts.FR).toBeGreaterThan(0);
    expect(parts.DE).toBeGreaterThan(0);
  });
});

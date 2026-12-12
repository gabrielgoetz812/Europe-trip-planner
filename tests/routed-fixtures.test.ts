import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { checkLeg, lineLengthM, straightLineM, RATIO_REVIEW_THRESHOLD } from '../src/lib/geo';

/**
 * Routed-leg fixtures are real responses captured with `node scripts/build-fixtures.mjs`
 * (needs network access to the routing services). Each fixture: name, mode, engine,
 * engine_distance_m, published_km (optional operator figure for spot-checks), geometry.
 */
const path = new URL('./fixtures/routed-legs.json', import.meta.url);
const fixtures: any[] = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : [];

describe('routed leg fixtures', () => {
  it.skipIf(fixtures.length > 0)('fixtures not captured yet (run scripts/build-fixtures.mjs)', () => {});
  for (const f of fixtures) {
    describe(f.name, () => {
      const c = checkLeg(f.geometry, f.engine_distance_m);
      it('routed length ≥ straight-line length', () => {
        expect(lineLengthM(f.geometry)).toBeGreaterThanOrEqual(straightLineM(f.geometry));
      });
      it(`ratio is plausible (1.0–${RATIO_REVIEW_THRESHOLD})`, () => {
        expect(c.ratio!).toBeGreaterThanOrEqual(1);
        if (c.ratio! > RATIO_REVIEW_THRESHOLD) console.warn(`${f.name}: ratio ${c.ratio!.toFixed(2)} needs review`);
        expect(c.ratio!).toBeLessThan(3);
      });
      it('geometry length within 2% of engine distance', () => {
        expect(c.engineDiff ?? 0).toBeLessThanOrEqual(0.02);
      });
      if (f.published_km)
        it('within 5% of the operator-published distance', () => {
          expect(Math.abs(c.distance_m / 1000 - f.published_km) / f.published_km).toBeLessThan(0.05);
        });
    });
  }
});

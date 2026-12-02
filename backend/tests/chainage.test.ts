import { describe, expect, it } from 'vitest';
import {
  formatChainage,
  formatLinearRange,
  fromLinearMeters,
  intervalsOverlap,
  mergeIntervals,
  parseChainage,
  subtractIntervals,
  toLinearMeters,
  totalMergedLength,
  totalPackagePhysicalLength,
} from '../src/domain/chainage';

describe('Chainage & Interval Logic', () => {
  it('parses and formats km+m chainage accurately', () => {
    expect(parseChainage('12+300')).toBe(12300);
    expect(parseChainage('0+050')).toBe(50);
    expect(parseChainage('20+000')).toBe(20000);
    expect(formatChainage(12300)).toBe('12+300');
    expect(formatChainage(50)).toBe('0+050');
    expect(() => parseChainage('12+30')).toThrow();
  });

  it('merges overlapping intervals and counts overlaps once', () => {
    const merged = mergeIntervals([
      { start: 1000, end: 2500 },
      { start: 2000, end: 3500 },
      { start: 3500, end: 4000 },
      { start: 5000, end: 5500 },
    ]);
    expect(merged).toEqual([
      { start: 1000, end: 4000 },
      { start: 5000, end: 5500 },
    ]);
    expect(totalMergedLength(merged)).toBe(3500);
  });

  it('subtracts approved stretches to find exact missing gaps', () => {
    const gaps = subtractIntervals(
      { start: 10000, end: 11000 },
      [
        { start: 10000, end: 10500 },
        { start: 10700, end: 11000 },
      ]
    );
    expect(gaps).toEqual([{ start: 10500, end: 10700 }]);
    expect(formatLinearRange(gaps[0].start, gaps[0].end)).toBe('10+500 to 10+700');
  });

  it('treats touching endpoints as non-overlapping', () => {
    expect(intervalsOverlap({ start: 10000, end: 10500 }, { start: 10500, end: 11000 })).toBe(
      false
    );
    expect(intervalsOverlap({ start: 10000, end: 10501 }, { start: 10500, end: 11000 })).toBe(true);
  });

  it('handles Variant C Realignment (14+600 -> 14+450) lengths and dual zones correctly', () => {
    const eq = [{ back_m: 14600, ahead_m: 14450 }];
    // Total physical length of 0+000..20+000 with 150m jump-back is 20150m
    expect(totalPackagePhysicalLength(20000, eq)).toBe(20150);

    // Zone 0: 14+450 to 14+600 -> linear 14450..14600 (150m)
    const z0Start = toLinearMeters(14450, 0, eq, 20000);
    const z0End = toLinearMeters(14600, 0, eq, 20000);
    expect(z0Start).toBe(14450);
    expect(z0End).toBe(14600);

    // Zone 1: 14+450 to 14+600 -> linear 14600..14750 (150m) -> NO overlap with Zone 0!
    const z1Start = toLinearMeters(14450, 1, eq, 20000);
    const z1End = toLinearMeters(14600, 1, eq, 20000);
    expect(z1Start).toBe(14600);
    expect(z1End).toBe(14750);
    expect(intervalsOverlap({ start: z0Start, end: z0End }, { start: z1Start, end: z1End })).toBe(
      false
    );

    // Crossing the jump from 14+400 (Z0) to 14+600 (Z1) = 350m physical length
    const crossStart = toLinearMeters(14400, 0, eq, 20000);
    const crossEnd = toLinearMeters(14600, 1, eq, 20000);
    expect(crossEnd - crossStart).toBe(350);

    // Round-trip back to nominal + zone
    expect(fromLinearMeters(14650, eq, 20000)).toEqual({
      chainage_m: 14500,
      zone: 1,
      formatted: '14+500 (Z1)',
    });
  });
});

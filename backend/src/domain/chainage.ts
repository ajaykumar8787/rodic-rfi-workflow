export interface Interval {
  start: number;
  end: number;
}

export interface RealignmentEquation {
  /** Back chainage in meters where the jump occurs (e.g., 14600 for 14+600). */
  back_m: number;
  /** Ahead chainage in meters after the jump (e.g., 14450 for 14+450). */
  ahead_m: number;
}

/**
 * Parse a chainage string like "12+300" or numeric meters into integer meters.
 */
export function parseChainage(input: string | number): number {
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input < 0 || !Number.isInteger(input)) {
      throw new Error(`Invalid chainage meters: ${input}. Must be a non-negative integer.`);
    }
    return input;
  }

  const trimmed = String(input).trim();
  if (/^\d+$/.test(trimmed)) {
    return Number(trimmed);
  }

  const match = /^(\d+)\+(\d{3})$/.exec(trimmed);
  if (!match) {
    throw new Error(`Invalid chainage format "${input}". Expected km+mmm (e.g., 12+300).`);
  }

  const km = Number(match[1]);
  const m = Number(match[2]);
  return km * 1000 + m;
}

/**
 * Format integer meters to km+mmm string (e.g., 12300 -> "12+300", 50 -> "0+050").
 */
export function formatChainage(meters: number): string {
  const rounded = Math.round(meters);
  if (rounded < 0) {
    throw new Error(`Chainage cannot be negative: ${meters}`);
  }
  const km = Math.floor(rounded / 1000);
  const m = rounded % 1000;
  return `${km}+${String(m).padStart(3, '0')}`;
}

interface ZoneSegment {
  zone: number;
  linearStart: number;
  linearEnd: number;
  nominalStart: number;
  nominalEnd: number;
}

/**
 * Build physical linear segments from realignment equations.
 * For example, with package length 20000 and jump at 14+600 -> 14+450:
 *   Zone 0: linear [0, 14600], nominal [0, 14600]
 *   Zone 1: linear [14600, 20150], nominal [14450, 20000]
 */
export function buildZoneSegments(
  packageLengthM: number,
  equations: RealignmentEquation[]
): ZoneSegment[] {
  if (!equations || equations.length === 0) {
    return [
      {
        zone: 0,
        linearStart: 0,
        linearEnd: packageLengthM,
        nominalStart: 0,
        nominalEnd: packageLengthM,
      },
    ];
  }

  const segments: ZoneSegment[] = [];
  let linearCursor = 0;
  let nominalStart = 0;

  for (let i = 0; i < equations.length; i++) {
    const eq = equations[i];
    const span = eq.back_m - nominalStart;
    if (span < 0) {
      throw new Error(`Invalid realignment equation at index ${i}: back_m (${eq.back_m}) < nominalStart (${nominalStart})`);
    }
    segments.push({
      zone: i,
      linearStart: linearCursor,
      linearEnd: linearCursor + span,
      nominalStart,
      nominalEnd: eq.back_m,
    });
    linearCursor += span;
    nominalStart = eq.ahead_m;
  }

  const finalSpan = packageLengthM - nominalStart;
  if (finalSpan < 0) {
    throw new Error(`Package length (${packageLengthM}) is smaller than final ahead_m (${nominalStart})`);
  }
  segments.push({
    zone: equations.length,
    linearStart: linearCursor,
    linearEnd: linearCursor + finalSpan,
    nominalStart,
    nominalEnd: packageLengthM,
  });

  return segments;
}

/**
 * Convert a nominal chainage + zone index into monotonic physical linear meters.
 */
export function toLinearMeters(
  chainageM: number,
  zone: number,
  equations: RealignmentEquation[] = [],
  packageLengthM = 100000
): number {
  if (!equations || equations.length === 0) {
    return chainageM;
  }
  const segments = buildZoneSegments(packageLengthM, equations);
  const seg = segments.find((s) => s.zone === zone);
  if (!seg) {
    throw new Error(`Invalid realignment zone ${zone} (available: 0..${segments.length - 1})`);
  }
  if (chainageM < seg.nominalStart || chainageM > seg.nominalEnd) {
    throw new Error(
      `Chainage ${formatChainage(chainageM)} is outside Zone ${zone} range (${formatChainage(seg.nominalStart)} to ${formatChainage(seg.nominalEnd)})`
    );
  }
  return seg.linearStart + (chainageM - seg.nominalStart);
}

/**
 * Convert a physical linear meter position back to nominal chainage & zone.
 */
export function fromLinearMeters(
  linearM: number,
  equations: RealignmentEquation[] = [],
  packageLengthM = 100000
): { chainage_m: number; zone: number; formatted: string } {
  if (!equations || equations.length === 0) {
    return {
      chainage_m: linearM,
      zone: 0,
      formatted: formatChainage(linearM),
    };
  }
  const segments = buildZoneSegments(packageLengthM, equations);
  const seg =
    segments.find((s, idx) =>
      idx === segments.length - 1
        ? linearM >= s.linearStart && linearM <= s.linearEnd
        : linearM >= s.linearStart && linearM < s.linearEnd
    ) || segments[segments.length - 1];

  const chainageM = seg.nominalStart + (linearM - seg.linearStart);
  const isAmbiguous = segments.some(
    (other) => other.zone !== seg.zone && chainageM >= other.nominalStart && chainageM <= other.nominalEnd
  );
  const base = formatChainage(chainageM);
  return {
    chainage_m: chainageM,
    zone: seg.zone,
    formatted: isAmbiguous ? `${base} (Z${seg.zone})` : base,
  };
}

export function totalPackagePhysicalLength(
  packageLengthM: number,
  equations: RealignmentEquation[] = []
): number {
  const segments = buildZoneSegments(packageLengthM, equations);
  return segments[segments.length - 1].linearEnd;
}

export function formatLinearRange(
  fromLinear: number,
  toLinear: number,
  equations: RealignmentEquation[] = [],
  packageLengthM = 100000
): string {
  const start = fromLinearMeters(fromLinear, equations, packageLengthM);
  const end = fromLinearMeters(toLinear, equations, packageLengthM);
  return `${start.formatted} to ${end.formatted}`;
}

/**
 * Merge overlapping or adjacent intervals.
 */
export function mergeIntervals(intervals: Interval[]): Interval[] {
  const valid = intervals
    .filter((i) => i.end > i.start)
    .map((i) => ({ start: i.start, end: i.end }))
    .sort((a, b) => a.start - b.start || a.end - b.end);

  if (valid.length === 0) return [];

  const merged: Interval[] = [valid[0]];
  for (let i = 1; i < valid.length; i++) {
    const curr = valid[i];
    const last = merged[merged.length - 1];
    if (curr.start <= last.end) {
      last.end = Math.max(last.end, curr.end);
    } else {
      merged.push(curr);
    }
  }
  return merged;
}

/**
 * Compute total length in meters of a set of intervals, counting overlaps once.
 */
export function totalMergedLength(intervals: Interval[]): number {
  const merged = mergeIntervals(intervals);
  return merged.reduce((sum, iv) => sum + (iv.end - iv.start), 0);
}

/**
 * Subtract a list of subtractor intervals from a single target interval.
 * Returns sorted remaining uncovered intervals.
 */
export function subtractIntervals(target: Interval, subtractors: Interval[]): Interval[] {
  if (target.end <= target.start) return [];
  const mergedSub = mergeIntervals(subtractors);
  const remaining: Interval[] = [];
  let cursor = target.start;

  for (const sub of mergedSub) {
    if (sub.end <= cursor) continue;
    if (sub.start >= target.end) break;
    if (sub.start > cursor) {
      remaining.push({ start: cursor, end: Math.min(sub.start, target.end) });
    }
    cursor = Math.max(cursor, sub.end);
    if (cursor >= target.end) break;
  }

  if (cursor < target.end) {
    remaining.push({ start: cursor, end: target.end });
  }
  return remaining;
}

/**
 * Strictly positive overlap check (touching endpoints [a, b] and [b, c] do NOT overlap).
 */
export function intervalsOverlap(a: Interval, b: Interval): boolean {
  return Math.max(a.start, b.start) < Math.min(a.end, b.end);
}

export function intersectInterval(a: Interval, b: Interval): Interval | null {
  const start = Math.max(a.start, b.start);
  const end = Math.min(a.end, b.end);
  return start < end ? { start, end } : null;
}

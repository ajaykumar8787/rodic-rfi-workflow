import {
  formatLinearRange,
  fromLinearMeters,
  Interval,
  intervalsOverlap,
  mergeIntervals,
  subtractIntervals,
  totalMergedLength,
  totalPackagePhysicalLength,
} from './chainage';
import { getApprovedLinearInterval, LayerRecord, PackageRuleConfig, RfiRecord } from './rfiRules';
import { UNDER_INSPECTION_STATUSES } from './stateMachine';

export interface MonthlyPlanRecord {
  id: number;
  package_id: number;
  layer_id: number;
  month: string; // YYYY-MM
  planned_km: number;
}

export interface LayerProgressSummary {
  layer_id: number;
  code: string;
  name: string;
  layer_order: number;
  km_done: number;
  total_package_km: number;
  percent_done: number;
  planned_to_date_km: number;
  days_behind: number;
  at_risk_km: number;
}

export type StripSegmentStatus = 'approved' | 'under_inspection' | 'rejected' | 'not_started';

export interface StripSegment {
  linear_from_m: number;
  linear_to_m: number;
  from_label: string;
  to_label: string;
  range_label: string;
  length_m: number;
  status: StripSegmentStatus;
  at_risk: boolean;
  revoked: boolean;
  rfi_ids: number[];
  rfi_nos: string[];
}

export interface StripLayerRow {
  layer_id: number;
  code: string;
  name: string;
  layer_order: number;
  km_done: number;
  segments: StripSegment[];
}

export interface PlannedActualPoint {
  month: string;
  planned_incremental_km: number;
  planned_cumulative_km: number;
  actual_cumulative_km: number;
}

export interface LayerPlannedVsActual {
  layer_id: number;
  code: string;
  name: string;
  layer_order: number;
  planned_to_date_km: number;
  actual_to_date_km: number;
  variance_km: number;
  days_behind: number;
  series: PlannedActualPoint[];
}

export interface StalledStretchItem {
  package_id: number;
  package_code: string;
  approved_layer_code: string;
  next_layer_code: string;
  linear_from_m: number;
  linear_to_m: number;
  range_label: string;
  length_m: number;
  approved_at: string;
  days_waiting: number;
}

export interface PendingInspectionItem {
  rfi_id: number;
  rfi_no: string;
  package_code: string;
  layer_code: string;
  range_label: string;
  status: string;
  submitted_at: string;
  hours_waiting: number;
}

/**
 * Compute km done for a single layer, counting overlapping approved stretches once.
 */
export function computeLayerKmDone(layerRfis: RfiRecord[], asOnDate?: Date): number {
  const intervals: Interval[] = [];
  for (const r of layerRfis) {
    const iv = getApprovedLinearInterval(r, asOnDate);
    if (iv) intervals.push(iv);
  }
  return Number((totalMergedLength(intervals) / 1000).toFixed(4));
}

/**
 * Compute at-risk approved km for a single layer (e.g. upper layers flagged when lower layer was revoked).
 */
export function computeLayerAtRiskKm(layerRfis: RfiRecord[], asOnDate?: Date): number {
  const intervals: Interval[] = [];
  for (const r of layerRfis) {
    if (!r.at_risk) continue;
    const iv = getApprovedLinearInterval(r, asOnDate);
    if (iv) intervals.push(iv);
  }
  return Number((totalMergedLength(intervals) / 1000).toFixed(4));
}

function daysInMonth(year: number, monthIndex0: number): number {
  return new Date(Date.UTC(year, monthIndex0 + 1, 0)).getUTCDate();
}

function monthStartTimestamp(ym: string): number {
  const [y, m] = ym.split('-').map(Number);
  return Date.UTC(y, m - 1, 1, 0, 0, 0);
}

function monthEndTimestamp(ym: string): number {
  const [y, m] = ym.split('-').map(Number);
  const dim = daysInMonth(y, m - 1);
  return Date.UTC(y, m - 1, dim, 23, 59, 59, 999);
}

/**
 * Compute planned cumulative km at an arbitrary timestamp using piecewise linear interpolation
 * over monthly plans, plus days behind schedule.
 */
export function computePlannedAndDaysBehind(
  plans: MonthlyPlanRecord[],
  actualKm: number,
  referenceDate: Date
): { plannedToDateKm: number; daysBehind: number; cumulativeMilestones: { month: string; cumKm: number; incKm: number }[] } {
  const sorted = [...plans].sort((a, b) => a.month.localeCompare(b.month));
  if (sorted.length === 0) {
    return { plannedToDateKm: 0, daysBehind: 0, cumulativeMilestones: [] };
  }

  let running = 0;
  const milestones = sorted.map((p) => {
    running = Number((running + Number(p.planned_km)).toFixed(4));
    return { month: p.month, cumKm: running, incKm: Number(p.planned_km) };
  });

  const refMs = referenceDate.getTime();
  const firstStartMs = monthStartTimestamp(milestones[0].month);

  // Build piecewise linear segments: (t0, km0) -> (t1, km1)
  const points: { t: number; km: number }[] = [{ t: firstStartMs, km: 0 }];
  for (const m of milestones) {
    points.push({ t: monthEndTimestamp(m.month), km: m.cumKm });
  }

  const getPlannedAt = (tMs: number): number => {
    if (tMs <= points[0].t) return 0;
    const last = points[points.length - 1];
    if (tMs >= last.t) return last.km;
    for (let i = 1; i < points.length; i++) {
      const p0 = points[i - 1];
      const p1 = points[i];
      if (tMs <= p1.t) {
        const frac = (tMs - p0.t) / Math.max(1, p1.t - p0.t);
        return p0.km + frac * (p1.km - p0.km);
      }
    }
    return last.km;
  };

  const plannedToDateKm = Number(getPlannedAt(refMs).toFixed(4));

  if (actualKm >= plannedToDateKm - 1e-6 || plannedToDateKm <= 0) {
    return { plannedToDateKm, daysBehind: 0, cumulativeMilestones: milestones };
  }

  // Find latest timestamp t <= refMs where planned curve was <= actualKm
  let targetTimeMs = points[0].t;
  for (let i = 1; i < points.length; i++) {
    const p0 = points[i - 1];
    const p1 = points[i];
    if (p0.t > refMs) break;
    const segEndT = Math.min(p1.t, refMs);
    const segEndKm = getPlannedAt(segEndT);
    if (actualKm >= p0.km && actualKm <= segEndKm) {
      if (p1.km === p0.km) {
        targetTimeMs = segEndT;
      } else {
        const frac = (actualKm - p0.km) / (p1.km - p0.km);
        targetTimeMs = p0.t + frac * (p1.t - p0.t);
      }
    } else if (actualKm > segEndKm) {
      targetTimeMs = segEndT;
    }
  }

  const daysBehind = Math.max(0, Math.floor((refMs - targetTimeMs) / (24 * 3600 * 1000)));
  return { plannedToDateKm, daysBehind, cumulativeMilestones: milestones };
}

/**
 * Compute Planned vs Actual cumulative curves for every layer of a package.
 */
export function computePlannedVsActual(
  layers: LayerRecord[],
  rfis: RfiRecord[],
  plans: MonthlyPlanRecord[],
  referenceDate: Date
): LayerPlannedVsActual[] {
  const orderedLayers = [...layers].sort((a, b) => a.layer_order - b.layer_order);

  return orderedLayers.map((layer) => {
    const layerRfis = rfis.filter((r) => r.layer_id === layer.id);
    const layerPlans = plans.filter((p) => p.layer_id === layer.id);
    const actualToDate = computeLayerKmDone(layerRfis, referenceDate);

    const { plannedToDateKm, daysBehind, cumulativeMilestones } = computePlannedAndDaysBehind(
      layerPlans,
      actualToDate,
      referenceDate
    );

    const refMonth = referenceDate.toISOString().slice(0, 7);
    const series: PlannedActualPoint[] = cumulativeMilestones.map((m) => {
      let actualCum = 0;
      if (m.month <= refMonth) {
        const endOfMonth = new Date(monthEndTimestamp(m.month));
        const cutoff = endOfMonth.getTime() > referenceDate.getTime() ? referenceDate : endOfMonth;
        actualCum = computeLayerKmDone(layerRfis, cutoff);
      } else {
        // Future planned month: keep actual capped at referenceDate if desired, or actualToDate
        actualCum = actualToDate;
      }
      return {
        month: m.month,
        planned_incremental_km: m.incKm,
        planned_cumulative_km: m.cumKm,
        actual_cumulative_km: actualCum,
      };
    });

    return {
      layer_id: layer.id,
      code: layer.code,
      name: layer.name,
      layer_order: layer.layer_order,
      planned_to_date_km: Number(plannedToDateKm.toFixed(3)),
      actual_to_date_km: Number(actualToDate.toFixed(3)),
      variance_km: Number((actualToDate - plannedToDateKm).toFixed(3)),
      days_behind: daysBehind,
      series,
    };
  });
}

/**
 * Build exact coordinate-compressed strip view segments across the full package physical length.
 */
export function computeStripView(
  pkg: PackageRuleConfig,
  layers: LayerRecord[],
  rfis: RfiRecord[],
  asOnDate?: Date
): { total_physical_m: number; layers: StripLayerRow[] } {
  const equations = pkg.enable_realignment ? pkg.realignment_equations : [];
  const totalPhysicalM = totalPackagePhysicalLength(pkg.end_chainage_m, equations);
  const orderedLayers = [...layers].sort((a, b) => a.layer_order - b.layer_order);

  const rows: StripLayerRow[] = orderedLayers.map((layer) => {
    const layerRfis = rfis.filter((r) => r.layer_id === layer.id);
    const visibleRfis = asOnDate
      ? layerRfis.filter((r) => new Date(r.created_at).getTime() <= asOnDate.getTime())
      : layerRfis;

    const coords = new Set<number>([0, totalPhysicalM]);
    for (const r of visibleRfis) {
      coords.add(Math.max(0, Math.min(totalPhysicalM, r.linear_from_m)));
      coords.add(Math.max(0, Math.min(totalPhysicalM, r.linear_to_m)));
      if (r.approved_linear_from_m !== null && r.approved_linear_to_m !== null) {
        coords.add(Math.max(0, Math.min(totalPhysicalM, r.approved_linear_from_m)));
        coords.add(Math.max(0, Math.min(totalPhysicalM, r.approved_linear_to_m)));
      }
    }

    const sortedCoords = Array.from(coords).sort((a, b) => a - b);
    const rawSegments: StripSegment[] = [];

    for (let i = 0; i < sortedCoords.length - 1; i++) {
      const segStart = sortedCoords[i];
      const segEnd = sortedCoords[i + 1];
      if (segEnd <= segStart) continue;
      const segIv = { start: segStart, end: segEnd };

      const covering = visibleRfis.filter((r) =>
        intervalsOverlap(segIv, { start: r.linear_from_m, end: r.linear_to_m })
      );

      let status: StripSegmentStatus = 'not_started';
      let atRisk = false;
      let revoked = false;
      const relevantRfis: RfiRecord[] = [];

      // Check approved first
      const approvedHere = covering.filter((r) => {
        const appIv = getApprovedLinearInterval(r, asOnDate);
        return appIv !== null && intervalsOverlap(segIv, appIv);
      });

      const underInspHere = covering.filter(
        (r) => UNDER_INSPECTION_STATUSES.includes(r.status) || r.status === 'Draft'
      );

      const rejectedOrRevokedHere = covering.filter(
        (r) =>
          (r.status === 'Rejected' && r.superseded_by_rfi_id === null) ||
          (r.status === 'Revoked' && getApprovedLinearInterval(r, asOnDate) === null)
      );

      if (approvedHere.length > 0) {
        status = 'approved';
        atRisk = approvedHere.some((r) => r.at_risk === 1);
        relevantRfis.push(...approvedHere);
      } else if (underInspHere.length > 0) {
        status = 'under_inspection';
        atRisk = underInspHere.some((r) => r.at_risk === 1);
        relevantRfis.push(...underInspHere);
      } else if (rejectedOrRevokedHere.length > 0) {
        status = 'rejected';
        revoked = rejectedOrRevokedHere.some((r) => r.status === 'Revoked');
        relevantRfis.push(...rejectedOrRevokedHere);
      }

      // Include any other historical covering RFIs for click inspection
      const allIds = Array.from(new Set(covering.map((r) => r.id)));
      const allNos = Array.from(new Set(covering.map((r) => r.rfi_no)));

      const fromMeta = fromLinearMeters(segStart, equations, pkg.end_chainage_m);
      const toMeta = fromLinearMeters(segEnd, equations, pkg.end_chainage_m);

      rawSegments.push({
        linear_from_m: segStart,
        linear_to_m: segEnd,
        from_label: fromMeta.formatted,
        to_label: toMeta.formatted,
        range_label: `${fromMeta.formatted} to ${toMeta.formatted}`,
        length_m: segEnd - segStart,
        status,
        at_risk: atRisk,
        revoked,
        rfi_ids: relevantRfis.length > 0 ? allIds : allIds,
        rfi_nos: allNos,
      });
    }

    // Merge adjacent segments with identical status, flags, and RFI IDs
    const mergedSegments: StripSegment[] = [];
    for (const seg of rawSegments) {
      const prev = mergedSegments[mergedSegments.length - 1];
      if (
        prev &&
        prev.status === seg.status &&
        prev.at_risk === seg.at_risk &&
        prev.revoked === seg.revoked &&
        prev.rfi_ids.join(',') === seg.rfi_ids.join(',')
      ) {
        prev.linear_to_m = seg.linear_to_m;
        prev.to_label = seg.to_label;
        prev.range_label = `${prev.from_label} to ${seg.to_label}`;
        prev.length_m = prev.linear_to_m - prev.linear_from_m;
      } else {
        mergedSegments.push(seg);
      }
    }

    return {
      layer_id: layer.id,
      code: layer.code,
      name: layer.name,
      layer_order: layer.layer_order,
      km_done: computeLayerKmDone(layerRfis, asOnDate),
      segments: mergedSegments,
    };
  });

  return { total_physical_m: totalPhysicalM, layers: rows };
}

/**
 * Identify:
 * 1) Stretches where a lower layer was approved > 30 days ago and the next layer hasn't started.
 * 2) RFIs waiting > 48 hours for inspection (Submitted or Scheduled without inspection completion).
 */
export function computeStuckStretches(
  pkg: PackageRuleConfig,
  layers: LayerRecord[],
  rfis: RfiRecord[],
  referenceDate: Date
): { stalledNextLayer: StalledStretchItem[]; pendingInspection: PendingInspectionItem[] } {
  const equations = pkg.enable_realignment ? pkg.realignment_equations : [];
  const orderedLayers = [...layers].sort((a, b) => a.layer_order - b.layer_order);
  const thirtyDaysMs = 30 * 24 * 3600 * 1000;
  const fortyEightHoursMs = 48 * 3600 * 1000;
  const refMs = referenceDate.getTime();

  const stalledNextLayer: StalledStretchItem[] = [];

  for (let i = 0; i < orderedLayers.length - 1; i++) {
    const lower = orderedLayers[i];
    const upper = orderedLayers[i + 1];

    const upperStartedIntervals: Interval[] = [];
    for (const ur of rfis) {
      if (ur.layer_id !== upper.id) continue;
      if (ur.status === 'Rejected' || ur.status === 'Revoked') continue;
      const appIv = getApprovedLinearInterval(ur, referenceDate);
      if (appIv) {
        upperStartedIntervals.push(appIv);
      } else {
        upperStartedIntervals.push({ start: ur.linear_from_m, end: ur.linear_to_m });
      }
    }

    const lowerOldApproved = rfis.filter((lr) => {
      if (lr.layer_id !== lower.id) return false;
      const appIv = getApprovedLinearInterval(lr, referenceDate);
      if (!appIv || !lr.approved_at) return false;
      return refMs - new Date(lr.approved_at).getTime() > thirtyDaysMs;
    });

    // Subtract upper-layer started intervals from each old approved stretch
    const mergedUpper = mergeIntervals(upperStartedIntervals);
    for (const lr of lowerOldApproved) {
      const appIv = getApprovedLinearInterval(lr, referenceDate)!;
      const unstarted = subtractIntervals(appIv, mergedUpper);
      const daysWaiting = Math.floor(
        (refMs - new Date(lr.approved_at!).getTime()) / (24 * 3600 * 1000)
      );

      for (const gap of unstarted) {
        stalledNextLayer.push({
          package_id: pkg.id,
          package_code: pkg.code,
          approved_layer_code: lower.code,
          next_layer_code: upper.code,
          linear_from_m: gap.start,
          linear_to_m: gap.end,
          range_label: formatLinearRange(gap.start, gap.end, equations, pkg.end_chainage_m),
          length_m: gap.end - gap.start,
          approved_at: lr.approved_at!,
          days_waiting: daysWaiting,
        });
      }
    }
  }

  const pendingInspection: PendingInspectionItem[] = [];
  for (const r of rfis) {
    if (r.status !== 'Submitted' && r.status !== 'Scheduled') continue;
    const refTimestamp = r.submitted_at || r.created_at;
    const diffMs = refMs - new Date(refTimestamp).getTime();
    if (diffMs > fortyEightHoursMs) {
      const layer = layers.find((l) => l.id === r.layer_id);
      pendingInspection.push({
        rfi_id: r.id,
        rfi_no: r.rfi_no,
        package_code: pkg.code,
        layer_code: layer?.code || String(r.layer_id),
        range_label: formatLinearRange(
          r.linear_from_m,
          r.linear_to_m,
          equations,
          pkg.end_chainage_m
        ),
        status: r.status,
        submitted_at: refTimestamp,
        hours_waiting: Math.floor(diffMs / 3600000),
      });
    }
  }

  pendingInspection.sort((a, b) => b.hours_waiting - a.hours_waiting);
  stalledNextLayer.sort((a, b) => b.days_waiting - a.days_waiting);

  return { stalledNextLayer, pendingInspection };
}

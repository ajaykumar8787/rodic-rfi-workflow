import PDFDocument from 'pdfkit';
import { formatLinearRange, totalPackagePhysicalLength } from '../domain/chainage';
import {
  computeLayerAtRiskKm,
  computeLayerKmDone,
  computePlannedVsActual,
  computeStuckStretches,
  MonthlyPlanRecord,
} from '../domain/progress';
import { LayerRecord, PackageRuleConfig, RfiRecord } from '../domain/rfiRules';

export function buildWeeklyProgressPdf(params: {
  pkg: PackageRuleConfig & { name: string; contractor_name: string };
  layers: LayerRecord[];
  rfis: RfiRecord[];
  plans: MonthlyPlanRecord[];
  asOnDate: Date;
}): Promise<Buffer> {
  const { pkg, layers, rfis, plans, asOnDate } = params;
  const equations = pkg.enable_realignment ? pkg.realignment_equations : [];
  const totalKm = Number(
    (totalPackagePhysicalLength(pkg.end_chainage_m, equations) / 1000).toFixed(3)
  );
  const pva = computePlannedVsActual(layers, rfis, plans, asOnDate);
  const stuck = computeStuckStretches(pkg, layers, rfis, asOnDate);

  const sevenDaysAgo = new Date(asOnDate.getTime() - 7 * 24 * 3600 * 1000);
  const recentApprovals = rfis.filter(
    (r) =>
      r.approved_at &&
      new Date(r.approved_at).getTime() >= sevenDaysAgo.getTime() &&
      new Date(r.approved_at).getTime() <= asOnDate.getTime()
  );

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 45, size: 'A4' });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // Header
    doc.fontSize(18).fillColor('#0f172a').text(`Weekly Layer-Wise Progress Report`);
    doc
      .fontSize(10)
      .fillColor('#475569')
      .text(
        `${pkg.code} — ${pkg.name} | Contractor: ${pkg.contractor_name} | Total Length: ${totalKm} km`
      )
      .text(`As-On Date: ${asOnDate.toISOString().slice(0, 10)} | Source: Approved RFIs Only`);
    doc.moveDown(1);

    // Layer Progress Table
    doc.fontSize(13).fillColor('#0f172a').text('1. Layer-Wise Progress Summary (Planned vs Actual)');
    doc.moveDown(0.4);

    const colX = [45, 115, 195, 265, 335, 405, 475];
    const headers = ['Layer', 'Done (km)', 'Planned (km)', 'Var (km)', 'Behind', 'At Risk', '% Done'];
    doc.fontSize(9).fillColor('#334155');
    headers.forEach((h, i) => doc.text(h, colX[i], doc.y, { continued: i < headers.length - 1, width: 65 }));
    doc.moveDown(0.3);
    doc.moveTo(45, doc.y).lineTo(545, doc.y).strokeColor('#cbd5e1').stroke();
    doc.moveDown(0.3);

    for (const row of pva) {
      const layerRfis = rfis.filter((r) => r.layer_id === row.layer_id);
      const kmDone = computeLayerKmDone(layerRfis, asOnDate);
      const atRiskKm = computeLayerAtRiskKm(layerRfis, asOnDate);
      const pct = totalKm > 0 ? ((kmDone / totalKm) * 100).toFixed(1) : '0.0';
      const y = doc.y;
      const vals = [
        `${row.code}`,
        kmDone.toFixed(3),
        row.planned_to_date_km.toFixed(3),
        row.variance_km.toFixed(3),
        `${row.days_behind}d`,
        atRiskKm.toFixed(3),
        `${pct}%`,
      ];
      vals.forEach((v, i) => doc.text(v, colX[i], y, { width: 65 }));
      doc.moveDown(0.3);
    }

    doc.moveDown(1);

    // Recent Approvals (Last 7 Days)
    doc.fontSize(13).fillColor('#0f172a').text(`2. Approvals in Last 7 Days (${recentApprovals.length})`);
    doc.moveDown(0.3);
    if (recentApprovals.length === 0) {
      doc.fontSize(9).fillColor('#64748b').text('No RFIs approved in the trailing 7-day window.');
    } else {
      for (const r of recentApprovals.slice(0, 20)) {
        const layer = layers.find((l) => l.id === r.layer_id);
        const fromM = r.approved_linear_from_m ?? r.linear_from_m;
        const toM = r.approved_linear_to_m ?? r.linear_to_m;
        doc
          .fontSize(9)
          .fillColor('#1e293b')
          .text(
            `• ${r.rfi_no} (${layer?.code || ''}) | ${formatLinearRange(fromM, toM, equations, pkg.end_chainage_m)} | ${r.status} | ${r.approved_at?.slice(0, 10)}`
          );
      }
    }

    doc.moveDown(1);

    // Stuck Stretches
    doc
      .fontSize(13)
      .fillColor('#0f172a')
      .text(
        `3. Stuck Stretches (>30d Without Next Layer: ${stuck.stalledNextLayer.length} | >48h Inspection Wait: ${stuck.pendingInspection.length})`
      );
    doc.moveDown(0.3);

    for (const s of stuck.stalledNextLayer.slice(0, 12)) {
      doc
        .fontSize(9)
        .fillColor('#b45309')
        .text(
          `• [Stalled ${s.days_waiting}d] ${s.approved_layer_code} approved, ${s.next_layer_code} not started on ${s.range_label} (${(s.length_m / 1000).toFixed(3)} km)`
        );
    }
    for (const p of stuck.pendingInspection.slice(0, 12)) {
      doc
        .fontSize(9)
        .fillColor('#be123c')
        .text(
          `• [Wait ${p.hours_waiting}h] ${p.rfi_no} (${p.layer_code}) ${p.range_label} — Status: ${p.status}`
        );
    }

    doc.end();
  });
}

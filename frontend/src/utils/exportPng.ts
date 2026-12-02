import { StripLayerRow } from '../types';
import { formatChainage } from './chainage';

export function exportStripViewPng(params: {
  packageCode: string;
  packageName: string;
  totalPhysicalM: number;
  layers: StripLayerRow[];
  asOnDate?: string;
}): void {
  const { packageCode, packageName, totalPhysicalM, layers, asOnDate } = params;
  const width = 1600;
  const leftPad = 140;
  const rightPad = 40;
  const topPad = 95;
  const rowHeight = 52;
  const rowGap = 12;
  const ordered = [...layers].sort((a, b) => b.layer_order - a.layer_order);
  const height = topPad + ordered.length * (rowHeight + rowGap) + 90;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  // Header
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 22px system-ui, -apple-system, sans-serif';
  ctx.fillText(`Chainage Strip View — ${packageCode} (${packageName})`, 32, 38);

  ctx.fillStyle = '#475569';
  ctx.font = '14px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    `Total Length: ${(totalPhysicalM / 1000).toFixed(3)} km | As On: ${asOnDate || new Date().toISOString().slice(0, 10)} | Source: Approved RFIs`,
    32,
    62
  );

  const plotWidth = width - leftPad - rightPad;

  // Chainage ticks every 1 km
  const kmTotal = Math.ceil(totalPhysicalM / 1000);
  ctx.strokeStyle = '#cbd5e1';
  ctx.fillStyle = '#64748b';
  ctx.font = '11px monospace';
  for (let km = 0; km <= kmTotal; km += 1) {
    const m = Math.min(km * 1000, totalPhysicalM);
    const x = leftPad + (m / totalPhysicalM) * plotWidth;
    ctx.beginPath();
    ctx.moveTo(x, topPad - 10);
    ctx.lineTo(x, topPad + ordered.length * (rowHeight + rowGap) - rowGap);
    ctx.stroke();
    if (km % 2 === 0 || km === kmTotal) {
      ctx.fillText(formatChainage(m), x - 16, topPad - 16);
    }
  }

  const colorMap: Record<string, string> = {
    approved: '#10b981',
    under_inspection: '#f59e0b',
    rejected: '#f43f5e',
    not_started: '#e2e8f0',
  };

  ordered.forEach((layer, idx) => {
    const y = topPad + idx * (rowHeight + rowGap);

    // Label
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 14px system-ui, -apple-system, sans-serif';
    ctx.fillText(`${layer.layer_order}. ${layer.code}`, 24, y + 22);
    ctx.fillStyle = '#475569';
    ctx.font = '12px system-ui, -apple-system, sans-serif';
    ctx.fillText(`${layer.km_done.toFixed(2)} km`, 24, y + 40);

    // Segments
    for (const seg of layer.segments) {
      const sx = leftPad + (seg.linear_from_m / totalPhysicalM) * plotWidth;
      const sw = Math.max(2, ((seg.linear_to_m - seg.linear_from_m) / totalPhysicalM) * plotWidth);
      ctx.fillStyle = colorMap[seg.status] || '#e2e8f0';
      ctx.fillRect(sx, y, sw, rowHeight);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1;
      ctx.strokeRect(sx, y, sw, rowHeight);

      if (seg.at_risk) {
        ctx.fillStyle = 'rgba(234, 88, 12, 0.65)';
        ctx.fillRect(sx, y, sw, 8);
      }
    }
  });

  // Legend
  const legendY = height - 42;
  const legendItems = [
    { label: 'Approved', color: '#10b981' },
    { label: 'Under Inspection', color: '#f59e0b' },
    { label: 'Rejected / Revoked', color: '#f43f5e' },
    { label: 'Not Started', color: '#e2e8f0' },
  ];
  let lx = leftPad;
  ctx.font = '13px system-ui, -apple-system, sans-serif';
  for (const item of legendItems) {
    ctx.fillStyle = item.color;
    ctx.fillRect(lx, legendY, 18, 18);
    ctx.fillStyle = '#334155';
    ctx.fillText(item.label, lx + 24, legendY + 14);
    lx += 170;
  }

  const link = document.createElement('a');
  link.download = `${packageCode}-strip-view-${asOnDate || new Date().toISOString().slice(0, 10)}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}

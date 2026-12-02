import { useState } from 'react';
import { AlertTriangle, Download, ZoomIn, ZoomOut } from 'lucide-react';
import { Package, Rfi, StripLayerRow, StripSegment } from '../types';
import { formatChainage, statusBadgeClass } from '../utils/chainage';
import { exportStripViewPng } from '../utils/exportPng';

interface StripViewProps {
  pkg: Package;
  totalPhysicalM: number;
  layers: StripLayerRow[];
  rfis: Rfi[];
  asOnDate?: string;
  onSelectRfi: (rfi: Rfi) => void;
}

const SEGMENT_COLOR: Record<StripSegment['status'], string> = {
  approved: 'bg-emerald-500 hover:bg-emerald-600',
  under_inspection: 'bg-amber-400 hover:bg-amber-500',
  rejected: 'bg-rose-500 hover:bg-rose-600',
  not_started: 'bg-slate-200 hover:bg-slate-300',
};

export function StripView({
  pkg,
  totalPhysicalM,
  layers,
  rfis,
  asOnDate,
  onSelectRfi,
}: StripViewProps) {
  const [zoom, setZoom] = useState<number>(1);
  const [selectedSegment, setSelectedSegment] = useState<{
    layerCode: string;
    segment: StripSegment;
  } | null>(null);

  // Display top road surface (BC = order 6) down to bottom (Embankment = order 1)
  const orderedLayers = [...layers].sort((a, b) => b.layer_order - a.layer_order);
  const kmTicks = [];
  const stepM = zoom >= 2 ? 1000 : 2000;
  for (let m = 0; m <= totalPhysicalM; m += stepM) {
    kmTicks.push(m);
  }
  if (kmTicks[kmTicks.length - 1] !== totalPhysicalM) {
    kmTicks.push(totalPhysicalM);
  }

  const clickedRfis = selectedSegment
    ? rfis.filter((r) => selectedSegment.segment.rfi_ids.includes(r.id))
    : [];

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-semibold text-slate-900 text-base">
            Road Chainage Strip View ({pkg.code})
          </h3>
          <p className="text-xs text-slate-500">
            Chainage across (0+000 to {formatChainage(pkg.end_chainage_m)}) • Layers top-to-bottom •
            Click any colored stretch to inspect RFIs
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center border border-slate-200 rounded-lg overflow-hidden bg-slate-50">
            <button
              onClick={() => setZoom((z) => Math.max(1, z - 1))}
              disabled={zoom === 1}
              className="px-2.5 py-1.5 text-slate-700 hover:bg-slate-200 disabled:opacity-40"
              title="Zoom out"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <span className="px-2 text-xs font-semibold text-slate-700">{zoom}x</span>
            <button
              onClick={() => setZoom((z) => Math.min(4, z + 1))}
              disabled={zoom === 4}
              className="px-2.5 py-1.5 text-slate-700 hover:bg-slate-200 disabled:opacity-40"
              title="Zoom in"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
          </div>

          <button
            onClick={() =>
              exportStripViewPng({
                packageCode: pkg.code,
                packageName: pkg.name,
                totalPhysicalM,
                layers,
                asOnDate,
              })
            }
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 transition"
          >
            <Download className="w-3.5 h-3.5" />
            Export PNG
          </button>
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
        <span className="flex items-center gap-1.5">
          <span className="w-3.5 h-3.5 rounded bg-emerald-500 inline-block" /> Approved
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-3.5 h-3.5 rounded bg-amber-400 inline-block" /> Under Inspection
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-3.5 h-3.5 rounded bg-rose-500 inline-block" /> Rejected / Revoked
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-3.5 h-3.5 rounded bg-slate-200 inline-block border border-slate-300" />{' '}
          Not Started
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-3.5 h-3.5 rounded bg-emerald-500 at-risk-pattern inline-block border border-orange-500" />{' '}
          At Risk (Lower Layer Revoked)
        </span>
      </div>

      {/* Strip Grid */}
      <div className="overflow-x-auto border border-slate-200 rounded-lg bg-slate-50/50 p-3">
        <div style={{ minWidth: `${zoom * 100}%` }} className="space-y-2">
          {/* Chainage Ruler */}
          <div className="flex items-end">
            <div className="w-32 shrink-0 text-[11px] font-semibold text-slate-500 pr-2">
              Layer \ Ch.
            </div>
            <div className="flex-1 relative h-6 border-b border-slate-300">
              {kmTicks.map((m, idx) => {
                const pct = (m / totalPhysicalM) * 100;
                const isLast = idx === kmTicks.length - 1;
                return (
                  <div
                    key={m}
                    style={{
                      left: `${pct}%`,
                      transform: isLast ? 'translateX(-100%)' : 'translateX(-50%)',
                    }}
                    className="absolute bottom-0 flex flex-col items-center"
                  >
                    <span className="text-[10px] font-mono text-slate-500 whitespace-nowrap">
                      {formatChainage(m)}
                    </span>
                    <span className="w-px h-1.5 bg-slate-400" />
                  </div>
                );
              })}

              {/* Realignment marker if enabled */}
              {pkg.enable_realignment &&
                pkg.realignment_equations.map((eq, i) => {
                  const pct = (eq.back_m / totalPhysicalM) * 100;
                  return (
                    <div
                      key={i}
                      style={{ left: `${pct}%` }}
                      className="absolute -top-1 -translate-x-1/2 px-1.5 py-0.5 rounded bg-amber-600 text-white text-[9px] font-semibold whitespace-nowrap shadow z-10"
                      title={`Realignment Jump: ${formatChainage(eq.back_m)} BK = ${formatChainage(eq.ahead_m)} AH`}
                    >
                      Jump {formatChainage(eq.back_m)}→{formatChainage(eq.ahead_m)}
                    </div>
                  );
                })}
            </div>
          </div>

          {/* Layer Rows */}
          {orderedLayers.map((layer) => (
            <div key={layer.layer_id} className="flex items-center">
              <div className="w-32 shrink-0 pr-3">
                <div className="text-xs font-bold text-slate-800">
                  {layer.layer_order}. {layer.code}
                </div>
                <div className="text-[11px] text-slate-500">{layer.km_done.toFixed(2)} km done</div>
              </div>

              <div className="flex-1 h-9 flex rounded overflow-hidden border border-slate-300 bg-slate-200 relative">
                {layer.segments.map((seg, i) => {
                  const widthPct = ((seg.linear_to_m - seg.linear_from_m) / totalPhysicalM) * 100;
                  const isSelected =
                    selectedSegment?.layerCode === layer.code &&
                    selectedSegment.segment.linear_from_m === seg.linear_from_m &&
                    selectedSegment.segment.linear_to_m === seg.linear_to_m;

                  return (
                    <button
                      key={`${seg.linear_from_m}-${seg.linear_to_m}-${i}`}
                      type="button"
                      style={{ width: `${widthPct}%` }}
                      onClick={() => setSelectedSegment({ layerCode: layer.code, segment: seg })}
                      title={`${layer.code} | ${seg.range_label} (${seg.length_m}m) | ${seg.status.replace('_', ' ')}${seg.rfi_nos.length ? ' | ' + seg.rfi_nos.join(', ') : ''}`}
                      className={`h-full relative border-r border-white/50 transition focus:outline-none ${
                        SEGMENT_COLOR[seg.status]
                      } ${seg.at_risk ? 'at-risk-pattern' : ''} ${
                        isSelected ? 'ring-2 ring-slate-900 z-10' : ''
                      }`}
                    >
                      {seg.at_risk && widthPct > 2 && (
                        <AlertTriangle className="w-3 h-3 text-orange-950 mx-auto" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Selected Stretch Inspector */}
      {selectedSegment && (
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Stretch Selected • Layer {selectedSegment.layerCode}
              </span>
              <h4 className="font-semibold text-slate-900 text-sm">
                {selectedSegment.segment.range_label} ({selectedSegment.segment.length_m} m) —{' '}
                <span className="capitalize">
                  {selectedSegment.segment.status.replace('_', ' ')}
                </span>
              </h4>
            </div>
            <button
              onClick={() => setSelectedSegment(null)}
              className="text-xs text-slate-500 hover:text-slate-800"
            >
              Close
            </button>
          </div>

          {clickedRfis.length === 0 ? (
            <p className="text-xs text-slate-500">
              No RFIs have been raised on this stretch yet.
            </p>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {clickedRfis.map((r) => (
                <button
                  key={r.id}
                  onClick={() => onSelectRfi(r)}
                  className="text-left p-3 rounded-lg bg-white border border-slate-200 hover:border-emerald-500 hover:shadow-sm transition"
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="font-mono font-semibold text-xs text-slate-900">
                      {r.rfi_no}
                    </span>
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${statusBadgeClass(
                        r.status
                      )}`}
                    >
                      {r.status}
                    </span>
                  </div>
                  <div className="text-xs text-slate-600">{r.range_label}</div>
                  {r.at_risk && (
                    <div className="mt-1 text-[11px] font-medium text-orange-700 flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3" /> At Risk
                    </div>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

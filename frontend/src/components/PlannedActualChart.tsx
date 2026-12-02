import { useState } from 'react';
import { LayerSummaryItem } from '../types';

interface PlannedActualChartProps {
  layers: LayerSummaryItem[];
}

export function PlannedActualChart({ layers }: PlannedActualChartProps) {
  const [selectedLayerId, setSelectedLayerId] = useState<number>(
    layers[0]?.layer_id || 0
  );

  const activeLayer =
    layers.find((l) => l.layer_id === selectedLayerId) || layers[0];

  if (!activeLayer) return null;

  const series = activeLayer.series;
  const maxY = Math.max(
    1,
    ...series.map((s) => Math.max(s.planned_cumulative_km, s.actual_cumulative_km))
  );

  const svgW = 680;
  const svgH = 240;
  const padL = 48;
  const padR = 24;
  const padT = 20;
  const padB = 34;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const xPos = (idx: number) =>
    series.length <= 1 ? padL + plotW / 2 : padL + (idx / (series.length - 1)) * plotW;
  const yPos = (val: number) => padT + plotH - (val / maxY) * plotH;

  const plannedPath = series
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${xPos(i)} ${yPos(pt.planned_cumulative_km)}`)
    .join(' ');
  const actualPath = series
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${xPos(i)} ${yPos(pt.actual_cumulative_km)}`)
    .join(' ');

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => Number((maxY * f).toFixed(1)));

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-semibold text-slate-900 text-base">
            Planned vs Actual Cumulative Progress
          </h3>
          <p className="text-xs text-slate-500">
            Actual cumulative km derived strictly from approved RFIs
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {layers.map((l) => (
            <button
              key={l.layer_id}
              onClick={() => setSelectedLayerId(l.layer_id)}
              className={`px-2.5 py-1 rounded-md text-xs font-semibold transition ${
                activeLayer.layer_id === l.layer_id
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {l.code}
            </button>
          ))}
        </div>
      </div>

      {/* Selected Layer Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
          <div className="text-[11px] text-slate-500">Planned to Date</div>
          <div className="text-lg font-bold text-slate-900">
            {activeLayer.planned_to_date_km.toFixed(2)} km
          </div>
        </div>
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200">
          <div className="text-[11px] text-emerald-700">Actual Approved</div>
          <div className="text-lg font-bold text-emerald-900">
            {activeLayer.km_done.toFixed(2)} km
          </div>
        </div>
        <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
          <div className="text-[11px] text-slate-500">Variance</div>
          <div
            className={`text-lg font-bold ${
              activeLayer.variance_km >= 0 ? 'text-emerald-700' : 'text-rose-700'
            }`}
          >
            {activeLayer.variance_km >= 0 ? '+' : ''}
            {activeLayer.variance_km.toFixed(2)} km
          </div>
        </div>
        <div
          className={`p-3 rounded-lg border ${
            activeLayer.days_behind > 0
              ? 'bg-rose-50 border-rose-200'
              : 'bg-emerald-50 border-emerald-200'
          }`}
        >
          <div
            className={`text-[11px] ${
              activeLayer.days_behind > 0 ? 'text-rose-700' : 'text-emerald-700'
            }`}
          >
            Schedule Lag
          </div>
          <div
            className={`text-lg font-bold ${
              activeLayer.days_behind > 0 ? 'text-rose-900' : 'text-emerald-900'
            }`}
          >
            {activeLayer.days_behind > 0 ? `${activeLayer.days_behind} days behind` : 'On Schedule'}
          </div>
        </div>
      </div>

      {series.length === 0 ? (
        <div className="py-10 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
          No monthly plan uploaded for {activeLayer.code} yet. PM can upload a plan on the Monthly
          Plans tab.
        </div>
      ) : (
        <div>
          <svg viewBox={`0 0 ${svgW} ${svgH}`} className="w-full h-56 overflow-visible">
            {/* Horizontal grid lines */}
            {yTicks.map((val, i) => {
              const y = yPos(val);
              return (
                <g key={i}>
                  <line x1={padL} y1={y} x2={svgW - padR} y2={y} stroke="#e2e8f0" strokeWidth="1" />
                  <text
                    x={padL - 8}
                    y={y + 4}
                    textAnchor="end"
                    className="fill-slate-400 text-[10px] font-mono"
                  >
                    {val}
                  </text>
                </g>
              );
            })}

            {/* Planned line (dashed indigo) */}
            <path
              d={plannedPath}
              fill="none"
              stroke="#6366f1"
              strokeWidth="2.5"
              strokeDasharray="6 4"
            />
            {/* Actual line (solid emerald) */}
            <path d={actualPath} fill="none" stroke="#10b981" strokeWidth="3" />

            {/* Data points */}
            {series.map((pt, i) => {
              const x = xPos(i);
              return (
                <g key={pt.month}>
                  <circle
                    cx={x}
                    cy={yPos(pt.planned_cumulative_km)}
                    r="4"
                    fill="#6366f1"
                    stroke="#ffffff"
                    strokeWidth="1.5"
                  >
                    <title>
                      {pt.month} Planned: {pt.planned_cumulative_km.toFixed(2)} km
                    </title>
                  </circle>
                  <circle
                    cx={x}
                    cy={yPos(pt.actual_cumulative_km)}
                    r="4.5"
                    fill="#10b981"
                    stroke="#ffffff"
                    strokeWidth="1.5"
                  >
                    <title>
                      {pt.month} Actual: {pt.actual_cumulative_km.toFixed(2)} km
                    </title>
                  </circle>
                  <text
                    x={x}
                    y={svgH - 10}
                    textAnchor="middle"
                    className="fill-slate-500 text-[11px] font-mono"
                  >
                    {pt.month}
                  </text>
                </g>
              );
            })}
          </svg>

          <div className="flex items-center justify-center gap-6 text-xs text-slate-600 mt-1">
            <span className="flex items-center gap-2">
              <span className="w-5 h-0.5 bg-indigo-500 border-t-2 border-dashed border-indigo-500 inline-block" />{' '}
              Planned Cumulative (km)
            </span>
            <span className="flex items-center gap-2">
              <span className="w-5 h-1 bg-emerald-500 rounded inline-block" /> Actual Approved (km)
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

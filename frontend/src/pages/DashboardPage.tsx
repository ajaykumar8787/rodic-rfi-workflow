import { useState } from 'react';
import { AlertCircle, Calendar, Clock, FileDown, Layers, ShieldAlert } from 'lucide-react';
import { downloadPdfReport } from '../api/client';
import { PlannedActualChart } from '../components/PlannedActualChart';
import { StripView } from '../components/StripView';
import { DashboardResponse, Rfi } from '../types';

interface DashboardPageProps {
  dashboard: DashboardResponse | null;
  rfis: Rfi[];
  asOnDate: string;
  onAsOnDateChange: (val: string) => void;
  onSelectRfi: (rfi: Rfi) => void;
}

export function DashboardPage({
  dashboard,
  rfis,
  asOnDate,
  onAsOnDateChange,
  onSelectRfi,
}: DashboardPageProps) {
  const [stuckTab, setStuckTab] = useState<'stalled' | 'pending'>('stalled');
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  if (!dashboard) {
    return <div className="text-sm text-slate-500">Loading dashboard analytics...</div>;
  }

  const { package: pkg, layer_summary, strip_view, stuck_stretches, status_counts } = dashboard;
  const topLayer = layer_summary[layer_summary.length - 1];
  const totalAtRiskKm = layer_summary.reduce((s, l) => s + l.at_risk_km, 0);
  const totalStuck =
    stuck_stretches.stalledNextLayer.length + stuck_stretches.pendingInspection.length;

  const handleDownloadPdf = async () => {
    setDownloadingPdf(true);
    try {
      await downloadPdfReport(pkg.id, pkg.code, asOnDate || undefined);
    } finally {
      setDownloadingPdf(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Controls Bar */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-bold text-slate-900">
            {pkg.code} — {pkg.name}
          </h1>
          <p className="text-xs text-slate-500">
            Contractor: {pkg.contractor_name} • Total Road Length:{' '}
            <span className="font-semibold text-slate-700">
              {pkg.total_package_km.toFixed(3)} km
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Stretch Goal: As-on Past Date */}
          <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5">
            <Calendar className="w-4 h-4 text-slate-500" />
            <label className="text-xs font-medium text-slate-600">As-On Date:</label>
            <input
              type="date"
              value={asOnDate}
              onChange={(e) => onAsOnDateChange(e.target.value)}
              className="text-xs font-mono bg-transparent text-slate-900 focus:outline-none"
            />
            {asOnDate && (
              <button
                onClick={() => onAsOnDateChange('')}
                className="text-[11px] text-emerald-700 font-semibold hover:underline"
              >
                Today
              </button>
            )}
          </div>

          {/* Stretch Goal: Weekly Progress PDF */}
          <button
            onClick={handleDownloadPdf}
            disabled={downloadingPdf}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 transition disabled:opacity-50"
          >
            <FileDown className="w-4 h-4" />
            {downloadingPdf ? 'Generating PDF...' : 'Weekly Progress PDF'}
          </button>
        </div>
      </div>

      {/* Top KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="text-xs text-slate-500 flex items-center justify-between">
            <span>Finished Surface ({topLayer?.code || 'BC'})</span>
            <Layers className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-1">
            {(topLayer?.km_done || 0).toFixed(3)} km
          </div>
          <div className="text-xs text-slate-500 mt-0.5">
            {topLayer?.percent_done || 0}% of {pkg.total_package_km} km
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="text-xs text-slate-500">Open Inspection Queue</div>
          <div className="text-2xl font-bold text-amber-600 mt-1">
            {(status_counts['Submitted'] || 0) +
              (status_counts['Scheduled'] || 0) +
              (status_counts['Inspected'] || 0)}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">
            {status_counts['Submitted'] || 0} Submitted • {status_counts['Inspected'] || 0}{' '}
            Inspected
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="text-xs text-slate-500 flex items-center justify-between">
            <span>Stuck Stretches</span>
            <Clock className="w-4 h-4 text-rose-600" />
          </div>
          <div className="text-2xl font-bold text-rose-700 mt-1">{totalStuck}</div>
          <div className="text-xs text-slate-500 mt-0.5">
            {stuck_stretches.stalledNextLayer.length} &gt;30d stalled •{' '}
            {stuck_stretches.pendingInspection.length} &gt;48h wait
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="text-xs text-slate-500 flex items-center justify-between">
            <span>At-Risk Approved (Var B)</span>
            <ShieldAlert className="w-4 h-4 text-orange-600" />
          </div>
          <div className="text-2xl font-bold text-orange-700 mt-1">
            {totalAtRiskKm.toFixed(3)} km
          </div>
          <div className="text-xs text-slate-500 mt-0.5">
            Flagged by lower-layer revocations
          </div>
        </div>
      </div>

      {/* Layer-Wise Progress Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h3 className="font-semibold text-slate-900 text-sm sm:text-base">
            Layer-Wise Progress (Approved RFIs Only • Overlaps Counted Once)
          </h3>
          {asOnDate && (
            <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800">
              Historical View: {asOnDate}
            </span>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 text-xs uppercase">
              <tr>
                <th className="px-4 py-3">Layer</th>
                <th className="px-4 py-3">km Done</th>
                <th className="px-4 py-3">Planned to Date</th>
                <th className="px-4 py-3">Variance</th>
                <th className="px-4 py-3">Schedule Status</th>
                <th className="px-4 py-3 w-48">Completion</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {layer_summary.map((row) => (
                <tr key={row.layer_id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3 font-semibold text-slate-900">
                    <span className="text-slate-400 mr-1.5">{row.layer_order}.</span>
                    {row.code}{' '}
                    <span className="text-xs font-normal text-slate-500">({row.name})</span>
                    {row.at_risk_km > 0 && (
                      <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-orange-100 text-orange-800 font-semibold">
                        {row.at_risk_km.toFixed(2)} km at risk
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono font-bold text-emerald-700">
                    {row.km_done.toFixed(3)} km
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-700">
                    {row.planned_to_date_km.toFixed(3)} km
                  </td>
                  <td
                    className={`px-4 py-3 font-mono font-semibold ${
                      row.variance_km >= 0 ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                  >
                    {row.variance_km >= 0 ? '+' : ''}
                    {row.variance_km.toFixed(3)} km
                  </td>
                  <td className="px-4 py-3">
                    {row.days_behind > 0 ? (
                      <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-rose-100 text-rose-800">
                        {row.days_behind} days behind
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800">
                        On Track
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-emerald-500 rounded-full"
                          style={{ width: `${Math.min(100, row.percent_done)}%` }}
                        />
                      </div>
                      <span className="text-xs font-mono text-slate-600 w-11 text-right">
                        {row.percent_done}%
                      </span>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Interactive Strip View */}
      <StripView
        pkg={pkg}
        totalPhysicalM={strip_view.total_physical_m}
        layers={strip_view.layers}
        rfis={rfis}
        asOnDate={asOnDate || undefined}
        onSelectRfi={onSelectRfi}
      />

      {/* Planned vs Actual Chart + Stuck Stretches */}
      <div className="grid lg:grid-cols-2 gap-6">
        <PlannedActualChart layers={layer_summary} />

        {/* Stuck Stretches Panel */}
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 sm:p-5 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="font-semibold text-slate-900 text-base">
                Stuck Stretches & Bottlenecks
              </h3>
              <p className="text-xs text-slate-500">
                Actionable delays across chainage & inspection SLA
              </p>
            </div>
            <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs font-semibold">
              <button
                onClick={() => setStuckTab('stalled')}
                className={`px-3 py-1.5 rounded-md transition ${
                  stuckTab === 'stalled' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                &gt;30d Next Layer ({stuck_stretches.stalledNextLayer.length})
              </button>
              <button
                onClick={() => setStuckTab('pending')}
                className={`px-3 py-1.5 rounded-md transition ${
                  stuckTab === 'pending' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                &gt;48h Inspection ({stuck_stretches.pendingInspection.length})
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto max-h-80 space-y-2.5">
            {stuckTab === 'stalled' ? (
              stuck_stretches.stalledNextLayer.length === 0 ? (
                <div className="text-xs text-slate-500 py-8 text-center">
                  No stretches stalled over 30 days between layers.
                </div>
              ) : (
                stuck_stretches.stalledNextLayer.map((item, i) => (
                  <div
                    key={i}
                    className="p-3 rounded-lg border border-amber-200 bg-amber-50/70 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-start gap-2.5">
                      <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <div>
                        <div className="text-xs font-bold text-slate-900">
                          {item.approved_layer_code} approved → {item.next_layer_code} not started
                        </div>
                        <div className="text-xs font-mono text-slate-700 mt-0.5">
                          {item.range_label} ({(item.length_m / 1000).toFixed(3)} km)
                        </div>
                      </div>
                    </div>
                    <span className="px-2.5 py-1 rounded-full bg-amber-200 text-amber-950 text-xs font-bold shrink-0">
                      {item.days_waiting}d waiting
                    </span>
                  </div>
                ))
              )
            ) : stuck_stretches.pendingInspection.length === 0 ? (
              <div className="text-xs text-slate-500 py-8 text-center">
                No RFIs waiting over 48 hours for inspection.
              </div>
            ) : (
              stuck_stretches.pendingInspection.map((item) => (
                <button
                  key={item.rfi_id}
                  onClick={() => {
                    const found = rfis.find((r) => r.id === item.rfi_id);
                    if (found) onSelectRfi(found);
                  }}
                  className="w-full text-left p-3 rounded-lg border border-rose-200 bg-rose-50/70 hover:bg-rose-100/70 transition flex items-center justify-between gap-3"
                >
                  <div>
                    <div className="text-xs font-bold text-slate-900">
                      {item.rfi_no} ({item.layer_code}) • {item.status}
                    </div>
                    <div className="text-xs font-mono text-slate-700 mt-0.5">
                      {item.range_label}
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-full bg-rose-200 text-rose-950 text-xs font-bold shrink-0">
                    {item.hours_waiting}h overdue
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

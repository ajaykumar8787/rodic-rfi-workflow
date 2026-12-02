import { StripView } from '../components/StripView';
import { DashboardResponse, Rfi } from '../types';

interface StripViewPageProps {
  dashboard: DashboardResponse | null;
  rfis: Rfi[];
  asOnDate: string;
  onAsOnDateChange: (val: string) => void;
  onSelectRfi: (rfi: Rfi) => void;
}

export function StripViewPage({
  dashboard,
  rfis,
  asOnDate,
  onAsOnDateChange,
  onSelectRfi,
}: StripViewPageProps) {
  if (!dashboard) {
    return <div className="text-sm text-slate-500">Loading strip view...</div>;
  }

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">
            Interactive Layer-Wise Strip Chart — {dashboard.package.code}
          </h1>
          <p className="text-xs text-slate-500">
            Zoom up to 4x, click any stretch to open its RFIs, or export as a high-res PNG.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <label className="text-slate-600 font-medium">As-On Date:</label>
          <input
            type="date"
            value={asOnDate}
            onChange={(e) => onAsOnDateChange(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
          />
          {asOnDate && (
            <button
              onClick={() => onAsOnDateChange('')}
              className="text-emerald-700 font-semibold hover:underline"
            >
              Reset
            </button>
          )}
        </div>
      </div>

      <StripView
        pkg={dashboard.package}
        totalPhysicalM={dashboard.strip_view.total_physical_m}
        layers={dashboard.strip_view.layers}
        rfis={rfis}
        asOnDate={asOnDate || undefined}
        onSelectRfi={onSelectRfi}
      />
    </div>
  );
}

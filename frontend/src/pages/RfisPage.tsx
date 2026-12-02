import React, { useState } from 'react';
import { AlertTriangle, Plus, Search } from 'lucide-react';
import { apiRequest } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { Package, Rfi } from '../types';
import { statusBadgeClass } from '../utils/chainage';

interface RfisPageProps {
  pkg: Package;
  rfis: Rfi[];
  onRefresh: () => void;
  onSelectRfi: (rfi: Rfi) => void;
}

export function RfisPage({ pkg, rfis, onRefresh, onSelectRfi }: RfisPageProps) {
  const { user } = useAuth();
  const [layerFilter, setLayerFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');

  // Create RFI form state
  const [showCreate, setShowCreate] = useState(false);
  const [layerId, setLayerId] = useState<number>(pkg.layers[0]?.id || 0);
  const [fromCh, setFromCh] = useState('10+000');
  const [toCh, setToCh] = useState('10+500');
  const [fromZone, setFromZone] = useState(0);
  const [toZone, setToZone] = useState(0);
  const [description, setDescription] = useState('');
  const [submitNow, setSubmitNow] = useState(true);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const selectedLayer = pkg.layers.find((l) => l.id === layerId) || pkg.layers[0];
  const belowLayer = selectedLayer
    ? pkg.layers.find((l) => l.layer_order === selectedLayer.layer_order - 1)
    : null;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setCreateError(null);
    try {
      await apiRequest('/rfis', {
        method: 'POST',
        body: JSON.stringify({
          package_id: pkg.id,
          layer_id: selectedLayer?.id,
          chainage_from: fromCh,
          chainage_to: toCh,
          from_zone: fromZone,
          to_zone: toZone,
          description,
          submit_immediately: submitNow,
        }),
      });
      setDescription('');
      setShowCreate(false);
      onRefresh();
    } catch (err) {
      setCreateError((err as Error).message);
    } finally {
      setCreating(false);
    }
  };

  const filtered = rfis.filter((r) => {
    if (layerFilter !== 'ALL' && r.layer_code !== layerFilter) return false;
    if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return (
        r.rfi_no.toLowerCase().includes(q) ||
        r.range_label.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="space-y-5">
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">
            RFI Register & State Machine ({pkg.code})
          </h1>
          <p className="text-xs text-slate-500">
            Draft → Submitted → Scheduled → Inspected → Approved / Rejected / Partly approved
          </p>
        </div>

        <button
          onClick={() => {
            setShowCreate((v) => !v);
            setCreateError(null);
            if (!selectedLayer && pkg.layers[0]) setLayerId(pkg.layers[0].id);
          }}
          className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 transition"
        >
          <Plus className="w-4 h-4" />
          {showCreate ? 'Close Form' : 'Raise New RFI'}
        </button>
      </div>

      {/* Create RFI Drawer */}
      {showCreate && (
        <div className="bg-white rounded-xl border border-emerald-200 shadow-sm p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold text-slate-900 text-sm">
              Raise RFI on {pkg.code} ({pkg.name})
            </h3>
            {user?.role !== 'Contractor' && (
              <span className="text-xs font-semibold text-amber-700 bg-amber-50 px-2.5 py-1 rounded border border-amber-200">
                Note: Only Contractor role can raise RFIs (Server enforces role check!)
              </span>
            )}
          </div>

          {createError && (
            <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-300 text-rose-900 text-xs font-semibold">
              Server Refused RFI: {createError}
            </div>
          )}

          <form onSubmit={handleCreate} className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Road Layer</label>
              <select
                value={selectedLayer?.id || ''}
                onChange={(e) => setLayerId(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
              >
                {pkg.layers.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.layer_order}. {l.code} — {l.name}
                  </option>
                ))}
              </select>
              {belowLayer && (
                <div className="text-[11px] text-slate-500 mt-1">
                  Requires {belowLayer.code} approved over entire stretch
                  {pkg.enable_curing_time && belowLayer.curing_hours > 0
                    ? ` (+${belowLayer.curing_hours}h curing)`
                    : ''}
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Chainage From (km+m)
              </label>
              <input
                type="text"
                required
                value={fromCh}
                onChange={(e) => setFromCh(e.target.value)}
                placeholder="10+000"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
              />
              {pkg.enable_realignment && (
                <select
                  value={fromZone}
                  onChange={(e) => setFromZone(Number(e.target.value))}
                  className="mt-1 w-full px-2 py-1 rounded border border-slate-300 text-[11px]"
                >
                  <option value={0}>Zone 0 (Pre-Jump)</option>
                  <option value={1}>Zone 1 (Post-Jump)</option>
                </select>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Chainage To (km+m)
              </label>
              <input
                type="text"
                required
                value={toCh}
                onChange={(e) => setToCh(e.target.value)}
                placeholder="11+000"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono"
              />
              {pkg.enable_realignment && (
                <select
                  value={toZone}
                  onChange={(e) => setToZone(Number(e.target.value))}
                  className="mt-1 w-full px-2 py-1 rounded border border-slate-300 text-[11px]"
                >
                  <option value={0}>Zone 0 (Pre-Jump)</option>
                  <option value={1}>Zone 1 (Post-Jump)</option>
                </select>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Description</label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Layer ready for inspection"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
              />
            </div>

            <div className="sm:col-span-2 lg:col-span-4 flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={submitNow}
                  onChange={(e) => setSubmitNow(e.target.checked)}
                  className="rounded border-slate-300 text-emerald-600"
                />
                Submit immediately (otherwise save as Draft)
              </label>

              <button
                type="submit"
                disabled={creating}
                className="px-5 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50"
              >
                {creating ? 'Validating & Saving...' : submitNow ? 'Create & Submit RFI' : 'Save Draft'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Filters */}
      <div className="bg-white rounded-xl border border-slate-200 p-3.5 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-48">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            placeholder="Search RFI #, chainage, or notes..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-slate-200 text-xs"
          />
        </div>

        <select
          value={layerFilter}
          onChange={(e) => setLayerFilter(e.target.value)}
          className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
        >
          <option value="ALL">All Layers</option>
          {pkg.layers.map((l) => (
            <option key={l.id} value={l.code}>
              {l.code}
            </option>
          ))}
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
        >
          <option value="ALL">All Statuses</option>
          {[
            'Draft',
            'Submitted',
            'Scheduled',
            'Inspected',
            'Approved',
            'Partly approved',
            'Rejected',
            'Revoked',
          ].map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>

      {/* RFI Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-600">
              <tr>
                <th className="px-4 py-3">RFI No.</th>
                <th className="px-4 py-3">Layer</th>
                <th className="px-4 py-3">Chainage Range</th>
                <th className="px-4 py-3">Length</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Approved</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-xs text-slate-500">
                    No RFIs match the selected filters.
                  </td>
                </tr>
              ) : (
                filtered.map((r) => (
                  <tr
                    key={r.id}
                    onClick={() => onSelectRfi(r)}
                    className="hover:bg-slate-50 cursor-pointer transition"
                  >
                    <td className="px-4 py-3 font-mono font-semibold text-slate-900">
                      <div className="flex items-center gap-1.5">
                        {r.rfi_no}
                        {r.at_risk && (
                          <span title={r.at_risk_reason}>
                            <AlertTriangle className="w-3.5 h-3.5 text-orange-600" />
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-700">{r.layer_code}</td>
                    <td className="px-4 py-3 font-mono text-slate-800">{r.range_label}</td>
                    <td className="px-4 py-3 text-slate-600">{r.length_m} m</td>
                    <td className="px-4 py-3">
                      <span
                        className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${statusBadgeClass(
                          r.status
                        )}`}
                      >
                        {r.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-emerald-700">
                      {r.approved_range_label ? `${r.approved_range_label}` : '—'}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectRfi(r);
                        }}
                        className="px-3 py-1 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
                      >
                        Open
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

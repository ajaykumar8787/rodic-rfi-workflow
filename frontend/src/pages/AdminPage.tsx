import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Save } from 'lucide-react';
import { apiRequest } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { Package, User } from '../types';

interface AdminPageProps {
  pkg: Package;
  onRefreshPackages: () => void;
}

export function AdminPage({ pkg, onRefreshPackages }: AdminPageProps) {
  const { user } = useAuth();
  const [enableCuring, setEnableCuring] = useState(pkg.enable_curing_time);
  const [enableRevoke, setEnableRevoke] = useState(pkg.enable_revoked_approval);
  const [enableReal, setEnableReal] = useState(pkg.enable_realignment);
  const [enableMinLen, setEnableMinLen] = useState(pkg.enable_min_length);
  const [minLenM, setMinLenM] = useState(pkg.min_length_m);
  const [eqBackM, setEqBackM] = useState(pkg.realignment_equations[0]?.back_m ?? 14600);
  const [eqAheadM, setEqAheadM] = useState(pkg.realignment_equations[0]?.ahead_m ?? 14450);
  const [curingHoursMap, setCuringHoursMap] = useState<Record<number, number>>({});
  const [layersOrder, setLayersOrder] = useState(pkg.layers);

  const [newPkgCode, setNewPkgCode] = useState('PKG-3');
  const [newPkgName, setNewPkgName] = useState('NH-48 Package 3');
  const [newPkgContractor, setNewPkgContractor] = useState('Ramesh Infra Pvt Ltd');
  const [users, setUsers] = useState<User[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setEnableCuring(pkg.enable_curing_time);
    setEnableRevoke(pkg.enable_revoked_approval);
    setEnableReal(pkg.enable_realignment);
    setEnableMinLen(pkg.enable_min_length);
    setMinLenM(pkg.min_length_m);
    setEqBackM(pkg.realignment_equations[0]?.back_m ?? 14600);
    setEqAheadM(pkg.realignment_equations[0]?.ahead_m ?? 14450);
    setLayersOrder(pkg.layers);
    const map: Record<number, number> = {};
    pkg.layers.forEach((l) => {
      map[l.id] = l.curing_hours;
    });
    setCuringHoursMap(map);
  }, [pkg]);

  useEffect(() => {
    if (user?.role === 'Admin') {
      apiRequest<{ users: User[] }>('/packages/users/list')
        .then((r) => setUsers(r.users))
        .catch(() => {});
    }
  }, [user]);

  const handleSaveRules = async () => {
    setMsg(null);
    setErr(null);
    try {
      await apiRequest(`/packages/${pkg.id}/rules`, {
        method: 'PATCH',
        body: JSON.stringify({
          enable_curing_time: enableCuring,
          enable_revoked_approval: enableRevoke,
          enable_realignment: enableReal,
          realignment_equations: enableReal ? [{ back_m: eqBackM, ahead_m: eqAheadM }] : [],
          enable_min_length: enableMinLen,
          min_length_m: Number(minLenM),
          layer_curing_hours: Object.entries(curingHoursMap).map(([id, h]) => ({
            layer_id: Number(id),
            curing_hours: Number(h),
          })),
        }),
      });
      setMsg(`Saved variant rules for ${pkg.code}.`);
      onRefreshPackages();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const moveLayer = (idx: number, dir: -1 | 1) => {
    const next = [...layersOrder];
    const target = idx + dir;
    if (target < 0 || target >= next.length) return;
    [next[idx], next[target]] = [next[target], next[idx]];
    setLayersOrder(next);
  };

  const handleSaveLayerOrder = async () => {
    setMsg(null);
    setErr(null);
    try {
      await apiRequest(`/packages/${pkg.id}/layers/order`, {
        method: 'PUT',
        body: JSON.stringify({ ordered_layer_ids: layersOrder.map((l) => l.id) }),
      });
      setMsg(`Saved layer hierarchy order for ${pkg.code}.`);
      onRefreshPackages();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const handleCreatePackage = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setErr(null);
    try {
      await apiRequest('/packages', {
        method: 'POST',
        body: JSON.stringify({
          code: newPkgCode,
          name: newPkgName,
          contractor_name: newPkgContractor,
          start_chainage: '0+000',
          end_chainage: '20+000',
        }),
      });
      setMsg(`Created 20 km package ${newPkgCode}.`);
      onRefreshPackages();
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      {user?.role !== 'Admin' && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold">
          Viewing in read-only mode. Switch to Admin in the top bar to save package or variant
          changes.
        </div>
      )}

      {msg && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs">
          {msg}
        </div>
      )}
      {err && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs">
          {err}
        </div>
      )}

      {/* Variant Rules Configuration */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-bold text-slate-900 text-base">
              Variant Rules Configuration ({pkg.code})
            </h2>
            <p className="text-xs text-slate-500">
              All 4 Assignment-4 variants (A, B, C, D) are implemented on the server and toggleable
              per package.
            </p>
          </div>
          <button
            onClick={handleSaveRules}
            className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
          >
            <Save className="w-4 h-4" /> Save Rules
          </button>
        </div>

        <div className="grid md:grid-cols-2 gap-4 text-xs">
          {/* Variant A */}
          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5">
            <label className="flex items-center justify-between font-semibold text-slate-900 cursor-pointer">
              <span>Variant A: Curing Time Waiting Hours</span>
              <input
                type="checkbox"
                checked={enableCuring}
                onChange={(e) => setEnableCuring(e.target.checked)}
              />
            </label>
            <p className="text-slate-500">
              Next layer can be requested only after waiting hours from lower-layer approval.
            </p>
            <div className="grid grid-cols-3 gap-2 pt-1">
              {pkg.layers.map((l) => (
                <div key={l.id}>
                  <label className="block text-[10px] font-semibold text-slate-600">
                    {l.code} (hrs)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={curingHoursMap[l.id] ?? l.curing_hours}
                    onChange={(e) =>
                      setCuringHoursMap((m) => ({ ...m, [l.id]: Number(e.target.value) }))
                    }
                    className="w-full px-2 py-1 rounded border border-slate-300 font-mono"
                  />
                </div>
              ))}
            </div>
          </div>

          {/* Variant B */}
          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5">
            <label className="flex items-center justify-between font-semibold text-slate-900 cursor-pointer">
              <span>Variant B: Revoked Approval & At-Risk Flagging</span>
              <input
                type="checkbox"
                checked={enableRevoke}
                onChange={(e) => setEnableRevoke(e.target.checked)}
              />
            </label>
            <p className="text-slate-500">
              Allows Engineers to revoke an approved stretch after a failed lab test, automatically
              flagging overlapping upper-layer RFIs as "at risk" and dropping progress.
            </p>
          </div>

          {/* Variant C */}
          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5">
            <label className="flex items-center justify-between font-semibold text-slate-900 cursor-pointer">
              <span>Variant C: Realignment Chainage Equation</span>
              <input
                type="checkbox"
                checked={enableReal}
                onChange={(e) => setEnableReal(e.target.checked)}
              />
            </label>
            <p className="text-slate-500">
              Handles chainage jump-backs (e.g. at 14+600 jump back to 14+450) with accurate
              lengths, overlaps, and strip view alignment.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] font-semibold text-slate-600">
                  Back Chainage (m)
                </label>
                <input
                  type="number"
                  value={eqBackM}
                  onChange={(e) => setEqBackM(Number(e.target.value))}
                  className="w-full px-2 py-1 rounded border border-slate-300 font-mono"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-slate-600">
                  Ahead Chainage (m)
                </label>
                <input
                  type="number"
                  value={eqAheadM}
                  onChange={(e) => setEqAheadM(Number(e.target.value))}
                  className="w-full px-2 py-1 rounded border border-slate-300 font-mono"
                />
              </div>
            </div>
          </div>

          {/* Variant D */}
          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5">
            <label className="flex items-center justify-between font-semibold text-slate-900 cursor-pointer">
              <span>Variant D: Minimum RFI Length</span>
              <input
                type="checkbox"
                checked={enableMinLen}
                onChange={(e) => setEnableMinLen(e.target.checked)}
              />
            </label>
            <p className="text-slate-500">
              Enforces minimum length except when filling a shorter gap between two approved
              stretches.
            </p>
            <div>
              <label className="block text-[10px] font-semibold text-slate-600">
                Minimum Length (meters)
              </label>
              <input
                type="number"
                min={1}
                value={minLenM}
                onChange={(e) => setMinLenM(Number(e.target.value))}
                className="w-32 px-2 py-1 rounded border border-slate-300 font-mono"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Layer Order & New Package */}
      <div className="grid lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-slate-900 text-sm">
              Layer Order (Bottom → Top) for {pkg.code}
            </h3>
            <button
              onClick={handleSaveLayerOrder}
              className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold"
            >
              Save Order
            </button>
          </div>
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
            {layersOrder.map((l, idx) => (
              <div key={l.id} className="px-3 py-2 flex items-center justify-between text-xs">
                <span>
                  <span className="font-mono text-slate-400 mr-2">#{idx + 1}</span>
                  <span className="font-bold text-slate-900">{l.code}</span> — {l.name}
                </span>
                <div className="flex gap-1">
                  <button
                    onClick={() => moveLayer(idx, -1)}
                    className="p-1 rounded hover:bg-slate-100"
                    title="Move earlier"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => moveLayer(idx, 1)}
                    className="p-1 rounded hover:bg-slate-100"
                    title="Move later"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
          <h3 className="font-bold text-slate-900 text-sm">Create New 20 km Package</h3>
          <form onSubmit={handleCreatePackage} className="space-y-3 text-xs">
            <input
              type="text"
              placeholder="Package Code (e.g. PKG-3)"
              value={newPkgCode}
              onChange={(e) => setNewPkgCode(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300"
            />
            <input
              type="text"
              placeholder="Package Name"
              value={newPkgName}
              onChange={(e) => setNewPkgName(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300"
            />
            <input
              type="text"
              placeholder="Contractor Name"
              value={newPkgContractor}
              onChange={(e) => setNewPkgContractor(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300"
            />
            <button
              type="submit"
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700"
            >
              <Plus className="w-4 h-4" /> Create 20 km Package (0+000 to 20+000)
            </button>
          </form>

          {users.length > 0 && (
            <div className="pt-2">
              <div className="text-xs font-bold text-slate-600 mb-2">Registered Users</div>
              <div className="max-h-36 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100 text-xs">
                {users.map((u) => (
                  <div key={u.id} className="px-3 py-1.5 flex justify-between">
                    <span>
                      {u.name} <span className="text-slate-400">({u.email})</span>
                    </span>
                    <span className="font-semibold text-slate-700">{u.role}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

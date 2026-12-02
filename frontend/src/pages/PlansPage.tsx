import React, { useEffect, useState } from 'react';
import { Upload } from 'lucide-react';
import { apiRequest } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { Package } from '../types';

interface PlanRow {
  id: number;
  month: string;
  layer_code: string;
  layer_name: string;
  planned_km: number;
}

export function PlansPage({ pkg, onUpdated }: { pkg: Package; onUpdated: () => void }) {
  const { user } = useAuth();
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [csvText, setCsvText] = useState(
    `month,layer_code,planned_km\n${new Date().toISOString().slice(0, 7)},EMB,4.0\n${new Date().toISOString().slice(0, 7)},GSB,3.5`
  );
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const loadPlans = async () => {
    try {
      const res = await apiRequest<{ plans: PlanRow[] }>(`/plans?package_id=${pkg.id}`);
      setPlans(res.plans);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  useEffect(() => {
    loadPlans();
  }, [pkg.id]);

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    setUploading(true);
    setError(null);
    setMessage(null);
    try {
      const res = await apiRequest<{ updated_count: number }>('/plans/upload', {
        method: 'POST',
        body: JSON.stringify({ package_id: pkg.id, csv: csvText }),
      });
      setMessage(`Uploaded & merged ${res.updated_count} monthly plan entries.`);
      await loadPlans();
      onUpdated();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setUploading(false);
    }
  };

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setCsvText(text);
  };

  const months = Array.from(new Set(plans.map((p) => p.month))).sort();

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-slate-900">
              Monthly Layer-Wise Target Plan ({pkg.code})
            </h1>
            <p className="text-xs text-slate-500">
              Project Manager uploads monthly incremental km targets per layer. Used to calculate
              Planned vs Actual & Days Behind.
            </p>
          </div>
          {user?.role !== 'PM' && user?.role !== 'Admin' && (
            <span className="text-xs px-3 py-1 rounded bg-amber-50 border border-amber-200 text-amber-800 font-semibold">
              Switch to PM or Admin role to upload plans
            </span>
          )}
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs">
            {error}
          </div>
        )}
        {message && (
          <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs">
            {message}
          </div>
        )}

        <form onSubmit={handleUpload} className="space-y-3">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-slate-700">
              CSV Plan Input (month,layer_code,planned_km)
            </label>
            <input type="file" accept=".csv,.txt" onChange={handleFilePick} className="text-xs" />
          </div>
          <textarea
            rows={5}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            className="w-full p-3 rounded-lg border border-slate-300 font-mono text-xs"
          />
          <button
            type="submit"
            disabled={uploading}
            className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50"
          >
            <Upload className="w-4 h-4" />
            {uploading ? 'Uploading...' : 'Upload Monthly Plan'}
          </button>
        </form>
      </div>

      {/* Matrix View */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 font-semibold text-sm text-slate-900">
          Current Monthly Plan Matrix (Incremental km / Month)
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 uppercase text-slate-600">
              <tr>
                <th className="px-4 py-3">Layer</th>
                {months.map((m) => (
                  <th key={m} className="px-4 py-3 font-mono">
                    {m}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pkg.layers.map((l) => (
                <tr key={l.id}>
                  <td className="px-4 py-3 font-semibold text-slate-900">
                    {l.layer_order}. {l.code}
                  </td>
                  {months.map((m) => {
                    const cell = plans.find((p) => p.layer_code === l.code && p.month === m);
                    return (
                      <td key={m} className="px-4 py-3 font-mono text-slate-700">
                        {cell ? `${cell.planned_km.toFixed(2)} km` : '—'}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

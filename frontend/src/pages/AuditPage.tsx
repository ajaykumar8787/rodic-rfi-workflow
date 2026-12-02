import { useEffect, useState } from 'react';
import { apiRequest } from '../api/client';
import { AuditLog } from '../types';

export function AuditPage() {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiRequest<{ logs: AuditLog[] }>('/audit?limit=150')
      .then((res) => setLogs(res.logs))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-200">
        <h1 className="text-lg font-bold text-slate-900">Immutable System Audit Trail</h1>
        <p className="text-xs text-slate-500">
          Append-only log recording who, what, old value, new value, and timestamp for every RFI
          transition and configuration change.
        </p>
      </div>

      {loading ? (
        <div className="p-6 text-xs text-slate-500">Loading audit trail...</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 uppercase text-slate-600">
              <tr>
                <th className="px-4 py-3">When (UTC)</th>
                <th className="px-4 py-3">Who</th>
                <th className="px-4 py-3">Entity</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Old → New</th>
                <th className="px-4 py-3">Reason / Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {logs.map((log) => (
                <tr key={log.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5 font-mono text-slate-500 whitespace-nowrap">
                    {log.created_at.slice(0, 19).replace('T', ' ')}
                  </td>
                  <td className="px-4 py-2.5">
                    <span className="font-semibold text-slate-900">{log.actor_name}</span>{' '}
                    <span className="text-slate-400">({log.actor_role})</span>
                  </td>
                  <td className="px-4 py-2.5 font-mono font-semibold text-slate-800">
                    {log.entity_ref}
                  </td>
                  <td className="px-4 py-2.5 font-semibold text-indigo-700">{log.action}</td>
                  <td className="px-4 py-2.5 font-mono">
                    <span className="text-slate-400">{log.old_value ?? '∅'}</span> →{' '}
                    <span className="text-slate-900 font-semibold">{log.new_value}</span>
                  </td>
                  <td className="px-4 py-2.5 text-slate-600">{log.reason || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

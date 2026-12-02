import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, RefreshCw, ShieldAlert, X, XCircle } from 'lucide-react';
import { apiRequest } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { AuditLog, Package, Rfi } from '../types';
import { statusBadgeClass } from '../utils/chainage';

interface RfiModalProps {
  rfiId: number;
  pkg: Package;
  onClose: () => void;
  onUpdated: () => void;
}

const FLOW_STEPS = ['Draft', 'Submitted', 'Scheduled', 'Inspected', 'Decision'];

export function RfiModal({ rfiId, pkg, onClose, onUpdated }: RfiModalProps) {
  const { user } = useAuth();
  const [rfi, setRfi] = useState<Rfi | null>(null);
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflictError, setConflictError] = useState<string | null>(null);

  // Action inputs
  const [notes, setNotes] = useState('');
  const [rejReason, setRejReason] = useState('');
  const [partialMode, setPartialMode] = useState(false);
  const [appFrom, setAppFrom] = useState('');
  const [appTo, setAppTo] = useState('');
  const [revokeMode, setRevokeMode] = useState(false);
  const [revokeReason, setRevokeReason] = useState('');
  const [rectifyNotes, setRectifyNotes] = useState('');

  const loadDetail = async () => {
    setLoading(true);
    setError(null);
    setConflictError(null);
    try {
      const res = await apiRequest<{ rfi: Rfi; audit_logs: AuditLog[] }>(`/rfis/${rfiId}`);
      setRfi(res.rfi);
      setLogs(res.audit_logs);
      setAppFrom(res.rfi.from_label.replace(/ \(Z\d+\)$/, ''));
      setAppTo(res.rfi.to_label.replace(/ \(Z\d+\)$/, ''));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDetail();
  }, [rfiId]);

  const handleTransition = async (
    targetStatus: string,
    extra: Record<string, unknown> = {}
  ) => {
    if (!rfi) return;
    setSubmitting(true);
    setError(null);
    setConflictError(null);
    try {
      await apiRequest(`/rfis/${rfi.id}/transition`, {
        method: 'POST',
        body: JSON.stringify({
          target_status: targetStatus,
          expected_version: rfi.version,
          ...extra,
        }),
      });
      await loadDetail();
      onUpdated();
    } catch (err: unknown) {
      const apiErr = err as { status?: number; message: string };
      if (apiErr.status === 409) {
        setConflictError(apiErr.message);
      } else {
        setError(apiErr.message);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleResubmit = async () => {
    if (!rfi) return;
    setSubmitting(true);
    setError(null);
    setConflictError(null);
    try {
      const res = await apiRequest<{ rfi: Rfi }>(`/rfis/${rfi.id}/resubmit`, {
        method: 'POST',
        body: JSON.stringify({
          description: rectifyNotes,
          expected_version: rfi.version,
        }),
      });
      onUpdated();
      if (res.rfi.id !== rfi.id) {
        // Switch modal to the newly created /R1 revision
        const nextDetail = await apiRequest<{ rfi: Rfi; audit_logs: AuditLog[] }>(
          `/rfis/${res.rfi.id}`
        );
        setRfi(nextDetail.rfi);
        setLogs(nextDetail.audit_logs);
      } else {
        await loadDetail();
      }
    } catch (err: unknown) {
      const apiErr = err as { status?: number; message: string };
      if (apiErr.status === 409) setConflictError(apiErr.message);
      else setError(apiErr.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevoke = async () => {
    if (!rfi) return;
    setSubmitting(true);
    setError(null);
    try {
      await apiRequest(`/rfis/${rfi.id}/revoke`, {
        method: 'POST',
        body: JSON.stringify({
          reason: revokeReason,
          expected_version: rfi.version,
        }),
      });
      setRevokeMode(false);
      await loadDetail();
      onUpdated();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-xl border border-slate-200 max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div>
            <div className="flex items-center gap-2.5">
              <h2 className="font-mono font-bold text-lg text-slate-900">
                {rfi?.rfi_no || 'Loading RFI...'}
              </h2>
              {rfi && (
                <>
                  <span
                    className={`text-xs font-semibold px-2.5 py-0.5 rounded-full border ${statusBadgeClass(
                      rfi.status
                    )}`}
                  >
                    {rfi.status}
                  </span>
                  <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-slate-200 text-slate-700">
                    v{rfi.version}
                  </span>
                </>
              )}
            </div>
            {rfi && (
              <p className="text-xs text-slate-500 mt-0.5">
                {rfi.package_code} • Layer {rfi.layer_order}: {rfi.layer_code} ({rfi.layer_name}) •{' '}
                {rfi.range_label} ({rfi.length_m} m)
              </p>
            )}
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200 hover:text-slate-900"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {loading && <div className="text-sm text-slate-500">Loading RFI details...</div>}

          {conflictError && (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-sm">Concurrency Conflict Detected</div>
                  <div className="text-xs mt-0.5">{conflictError}</div>
                </div>
              </div>
              <button
                onClick={loadDetail}
                className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Refresh
              </button>
            </div>
          )}

          {error && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium">
              {error}
            </div>
          )}

          {rfi && (
            <>
              {/* At Risk Banner (Variant B) */}
              {rfi.at_risk && (
                <div className="p-3.5 rounded-xl bg-orange-50 border border-orange-300 text-orange-900 flex items-start gap-2.5">
                  <AlertTriangle className="w-5 h-5 text-orange-600 shrink-0 mt-0.5" />
                  <div className="text-xs">
                    <div className="font-bold">AT RISK — Lower Layer Approval Revoked</div>
                    <div>{rfi.at_risk_reason}</div>
                  </div>
                </div>
              )}

              {/* State Stepper */}
              <div className="flex items-center justify-between gap-1 bg-slate-50 p-3 rounded-xl border border-slate-200">
                {FLOW_STEPS.map((step, i) => {
                  const isDecision = step === 'Decision';
                  const active =
                    rfi.status === step ||
                    (isDecision &&
                      ['Approved', 'Rejected', 'Partly approved', 'Revoked'].includes(rfi.status));
                  return (
                    <div key={step} className="flex items-center flex-1 last:flex-none">
                      <div
                        className={`px-2.5 py-1 rounded-md text-[11px] font-semibold ${
                          active
                            ? 'bg-slate-900 text-white'
                            : 'bg-white text-slate-500 border border-slate-200'
                        }`}
                      >
                        {isDecision && active ? rfi.status : step}
                      </div>
                      {i < FLOW_STEPS.length - 1 && (
                        <div className="flex-1 h-0.5 bg-slate-200 mx-1.5" />
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Details Grid */}
              <div className="grid sm:grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                  <div className="text-slate-500 font-medium">Work Description</div>
                  <div className="text-slate-900">{rfi.description || '—'}</div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                  <div className="text-slate-500 font-medium">Inspection & Outcome</div>
                  <div className="text-slate-900">
                    {rfi.inspection_notes || 'Pending site inspection'}
                  </div>
                  {rfi.approved_range_label && (
                    <div className="text-emerald-700 font-semibold">
                      Approved Stretch: {rfi.approved_range_label} ({rfi.approved_length_m} m)
                    </div>
                  )}
                  {rfi.rejection_reason && (
                    <div className="text-rose-700 font-semibold">
                      Rejection Reason: {rfi.rejection_reason}
                    </div>
                  )}
                  {rfi.revocation_reason && (
                    <div className="text-red-800 font-semibold">
                      Revoked Reason: {rfi.revocation_reason}
                    </div>
                  )}
                </div>
              </div>

              {/* Role-Specific Actions */}
              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3">
                <div className="text-xs font-bold uppercase tracking-wide text-slate-600">
                  Available Workflow Actions ({user?.role})
                </div>

                {/* Contractor: Draft -> Submitted */}
                {user?.role === 'Contractor' && rfi.status === 'Draft' && (
                  <button
                    disabled={submitting}
                    onClick={() => handleTransition('Submitted')}
                    className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-50"
                  >
                    Submit RFI for Inspection
                  </button>
                )}

                {/* Contractor: Rejected -> Resubmit */}
                {user?.role === 'Contractor' &&
                  rfi.status === 'Rejected' &&
                  !rfi.superseded_by_rfi_id && (
                    <div className="space-y-2">
                      <input
                        type="text"
                        placeholder="Rectification notes (e.g., Re-compacted & FDD passed)"
                        value={rectifyNotes}
                        onChange={(e) => setRectifyNotes(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                      />
                      <button
                        disabled={submitting}
                        onClick={handleResubmit}
                        className="px-4 py-2 rounded-lg bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 disabled:opacity-50"
                      >
                        Correct & Resubmit as Revision
                      </button>
                    </div>
                  )}

                {/* Engineer: Submitted -> Scheduled */}
                {user?.role === 'Engineer' && rfi.status === 'Submitted' && (
                  <button
                    disabled={submitting}
                    onClick={() =>
                      handleTransition('Scheduled', { scheduled_for: new Date().toISOString() })
                    }
                    className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700 disabled:opacity-50"
                  >
                    <Clock className="w-3.5 h-3.5" /> Schedule Inspection
                  </button>
                )}

                {/* Engineer: Scheduled -> Inspected */}
                {user?.role === 'Engineer' && rfi.status === 'Scheduled' && (
                  <div className="space-y-2">
                    <input
                      type="text"
                      placeholder="Site inspection observations (optional)"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                    />
                    <button
                      disabled={submitting}
                      onClick={() => handleTransition('Inspected', { inspection_notes: notes })}
                      className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 disabled:opacity-50"
                    >
                      Mark Site Inspection Completed
                    </button>
                  </div>
                )}

                {/* Engineer: Inspected -> Approve / Reject / Partly Approve */}
                {user?.role === 'Engineer' && rfi.status === 'Inspected' && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap gap-2">
                      <button
                        disabled={submitting}
                        onClick={() => handleTransition('Approved', { inspection_notes: notes })}
                        className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" /> Approve Full Range
                      </button>
                      <button
                        type="button"
                        onClick={() => setPartialMode((v) => !v)}
                        className="px-4 py-2 rounded-lg bg-teal-600 text-white text-xs font-semibold hover:bg-teal-700"
                      >
                        {partialMode ? 'Cancel Partial Split' : 'Partial Approval (Split)'}
                      </button>
                    </div>

                    {partialMode ? (
                      <div className="p-3 rounded-lg bg-white border border-teal-200 space-y-2.5">
                        <div className="text-xs font-semibold text-teal-900">
                          Specify Approved Sub-Range (Remainder automatically splits to new /R1
                          revision)
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[11px] text-slate-600 mb-1">
                              Approved From (e.g. 10+000)
                            </label>
                            <input
                              type="text"
                              value={appFrom}
                              onChange={(e) => setAppFrom(e.target.value)}
                              className="w-full px-2.5 py-1.5 rounded border border-slate-300 text-xs font-mono"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-slate-600 mb-1">
                              Approved To (e.g. 10+300)
                            </label>
                            <input
                              type="text"
                              value={appTo}
                              onChange={(e) => setAppTo(e.target.value)}
                              className="w-full px-2.5 py-1.5 rounded border border-slate-300 text-xs font-mono"
                            />
                          </div>
                        </div>
                        <input
                          type="text"
                          placeholder="Rejection reason for remaining stretch (required)"
                          value={rejReason}
                          onChange={(e) => setRejReason(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded border border-slate-300 text-xs"
                        />
                        <button
                          disabled={submitting}
                          onClick={() =>
                            handleTransition('Partly approved', {
                              approved_from: appFrom,
                              approved_to: appTo,
                              approved_from_zone: rfi.from_zone,
                              approved_to_zone: rfi.to_zone,
                              rejection_reason: rejReason,
                            })
                          }
                          className="px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 disabled:opacity-50"
                        >
                          Confirm Partial Approval & Split Remainder
                        </button>
                      </div>
                    ) : (
                      <div className="flex gap-2 items-center pt-1">
                        <input
                          type="text"
                          placeholder="Rejection reason (required if rejecting)"
                          value={rejReason}
                          onChange={(e) => setRejReason(e.target.value)}
                          className="flex-1 px-3 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                        />
                        <button
                          disabled={submitting}
                          onClick={() =>
                            handleTransition('Rejected', { rejection_reason: rejReason })
                          }
                          className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 disabled:opacity-50"
                        >
                          <XCircle className="w-3.5 h-3.5" /> Reject
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Engineer: Variant B Revoke Approval */}
                {user?.role === 'Engineer' &&
                  pkg.enable_revoked_approval &&
                  (rfi.status === 'Approved' || rfi.status === 'Partly approved') && (
                    <div className="pt-1">
                      {!revokeMode ? (
                        <button
                          onClick={() => setRevokeMode(true)}
                          className="px-3.5 py-1.5 rounded-lg border border-rose-300 bg-rose-50 text-rose-800 text-xs font-semibold hover:bg-rose-100"
                        >
                          Revoke Approval (Failed Lab Test — Variant B)
                        </button>
                      ) : (
                        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 space-y-2">
                          <input
                            type="text"
                            placeholder="Lab failure reason (e.g., Core density failed at 1+800)"
                            value={revokeReason}
                            onChange={(e) => setRevokeReason(e.target.value)}
                            className="w-full px-3 py-1.5 rounded border border-rose-300 text-xs bg-white"
                          />
                          <div className="flex gap-2">
                            <button
                              disabled={submitting}
                              onClick={handleRevoke}
                              className="px-3.5 py-1.5 rounded-lg bg-rose-700 text-white text-xs font-semibold hover:bg-rose-800"
                            >
                              Confirm Revoke & Flag Upper Layers
                            </button>
                            <button
                              onClick={() => setRevokeMode(false)}
                              className="px-3 py-1.5 rounded-lg text-xs text-slate-600 hover:bg-slate-200"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                {!(
                  (user?.role === 'Contractor' &&
                    (rfi.status === 'Draft' ||
                      (rfi.status === 'Rejected' && !rfi.superseded_by_rfi_id))) ||
                  (user?.role === 'Engineer' &&
                    (['Submitted', 'Scheduled', 'Inspected'].includes(rfi.status) ||
                      (pkg.enable_revoked_approval &&
                        ['Approved', 'Partly approved'].includes(rfi.status))))
                ) && (
                  <p className="text-xs text-slate-500">
                    No actions available for {user?.role} in '{rfi.status}' state. Switch role in
                    the top bar if testing another stage.
                  </p>
                )}
              </div>

              {/* Immutable Audit Trail */}
              <div className="space-y-2">
                <h4 className="text-xs font-bold uppercase tracking-wide text-slate-600">
                  Immutable Audit Trail ({logs.length})
                </h4>
                <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 bg-white">
                  {logs.map((log) => (
                    <div key={log.id} className="p-3 text-xs flex items-start justify-between gap-3">
                      <div>
                        <span className="font-semibold text-slate-900">{log.action}</span>{' '}
                        <span className="text-slate-500">
                          by {log.actor_name} ({log.actor_role})
                        </span>
                        <div className="text-slate-600 mt-0.5">
                          {log.field_name}:{' '}
                          <span className="font-mono text-slate-500">{log.old_value ?? '∅'}</span>{' '}
                          →{' '}
                          <span className="font-mono font-semibold text-slate-800">
                            {log.new_value}
                          </span>
                        </div>
                        {log.reason && <div className="text-slate-500 mt-0.5">{log.reason}</div>}
                      </div>
                      <span className="text-[11px] font-mono text-slate-400 shrink-0">
                        {log.created_at.slice(0, 19).replace('T', ' ')}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

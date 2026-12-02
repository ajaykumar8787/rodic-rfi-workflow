export function formatChainage(meters: number): string {
  const rounded = Math.max(0, Math.round(meters));
  const km = Math.floor(rounded / 1000);
  const m = rounded % 1000;
  return `${km}+${String(m).padStart(3, '0')}`;
}

export function statusBadgeClass(status: string): string {
  switch (status) {
    case 'Approved':
      return 'bg-emerald-100 text-emerald-800 border-emerald-200';
    case 'Partly approved':
      return 'bg-teal-100 text-teal-800 border-teal-200';
    case 'Submitted':
      return 'bg-amber-100 text-amber-800 border-amber-200';
    case 'Scheduled':
      return 'bg-sky-100 text-sky-800 border-sky-200';
    case 'Inspected':
      return 'bg-indigo-100 text-indigo-800 border-indigo-200';
    case 'Rejected':
      return 'bg-rose-100 text-rose-800 border-rose-200';
    case 'Revoked':
      return 'bg-red-200 text-red-900 border-red-300';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

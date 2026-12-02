import React from 'react';
import {
  Activity,
  ClipboardCheck,
  FileSpreadsheet,
  History,
  Layers,
  LogOut,
  Settings,
  UserCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { Package } from '../types';

export type NavTab = 'dashboard' | 'strip' | 'rfis' | 'plans' | 'admin' | 'audit';

interface LayoutProps {
  activeTab: NavTab;
  onTabChange: (tab: NavTab) => void;
  packages: Package[];
  selectedPackageId: number;
  onSelectPackage: (id: number) => void;
  children: React.ReactNode;
}

const ROLE_COLORS: Record<string, string> = {
  Contractor: 'bg-amber-100 text-amber-900 border-amber-300',
  Engineer: 'bg-sky-100 text-sky-900 border-sky-300',
  PM: 'bg-emerald-100 text-emerald-900 border-emerald-300',
  Admin: 'bg-purple-100 text-purple-900 border-purple-300',
};

export function Layout({
  activeTab,
  onTabChange,
  packages,
  selectedPackageId,
  onSelectPackage,
  children,
}: LayoutProps) {
  const { user, demoUsers, quickSwitch, logout } = useAuth();

  const navItems: { id: NavTab; label: string; icon: React.ReactNode }[] = [
    { id: 'dashboard', label: 'Progress Dashboard', icon: <Activity className="w-4 h-4" /> },
    { id: 'strip', label: 'Chainage Strip View', icon: <Layers className="w-4 h-4" /> },
    { id: 'rfis', label: 'RFI Register & Workflow', icon: <ClipboardCheck className="w-4 h-4" /> },
    { id: 'plans', label: 'Monthly Plans (PM)', icon: <FileSpreadsheet className="w-4 h-4" /> },
    { id: 'audit', label: 'Immutable Audit Trail', icon: <History className="w-4 h-4" /> },
    { id: 'admin', label: 'Admin & Variant Rules', icon: <Settings className="w-4 h-4" /> },
  ];

  const selectedPkg = packages.find((p) => p.id === selectedPackageId);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50">
      {/* Top Bar */}
      <header className="bg-slate-900 text-white border-b border-slate-800 sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-emerald-500 flex items-center justify-center font-bold text-slate-950 text-sm">
              RFI
            </div>
            <div>
              <div className="font-semibold text-sm sm:text-base leading-tight">
                Rodic Road RFI & Progress Monitor
              </div>
              <div className="text-xs text-slate-400 hidden sm:block">
                Layer-Enforced Inspection Workflow • Approved RFIs = Progress
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3 flex-wrap justify-end">
            {/* Package Switcher */}
            {packages.length > 0 && (
              <select
                value={selectedPackageId}
                onChange={(e) => onSelectPackage(Number(e.target.value))}
                className="bg-slate-800 text-white text-xs sm:text-sm rounded-lg px-3 py-1.5 border border-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                aria-label="Select Road Package"
              >
                {packages.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} — {p.name}
                  </option>
                ))}
              </select>
            )}

            {/* Quick Demo Role Switcher */}
            <div className="flex items-center gap-2 bg-slate-800 rounded-lg px-2.5 py-1 border border-slate-700">
              <UserCheck className="w-3.5 h-3.5 text-emerald-400" />
              <select
                value={user?.email || ''}
                onChange={(e) => quickSwitch(e.target.value)}
                className="bg-transparent text-xs sm:text-sm text-white focus:outline-none cursor-pointer"
                title="Quick-switch demo user role"
              >
                {demoUsers.map((du) => (
                  <option key={du.id} value={du.email} className="text-slate-900">
                    {du.name} ({du.role})
                  </option>
                ))}
              </select>
            </div>

            {user && (
              <span
                className={`text-xs font-semibold px-2.5 py-1 rounded-full border ${
                  ROLE_COLORS[user.role] || 'bg-slate-100 text-slate-800'
                }`}
              >
                {user.role}
              </span>
            )}

            <button
              onClick={logout}
              className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 transition"
              title="Log out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Navigation Sub-bar */}
        <nav className="bg-slate-800/80 border-t border-slate-700/60">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 flex items-center gap-1 overflow-x-auto py-1.5">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => onTabChange(item.id)}
                  className={`flex items-center gap-2 px-3 py-1.5 rounded-md text-xs sm:text-sm font-medium whitespace-nowrap transition ${
                    active
                      ? 'bg-emerald-500 text-slate-950 shadow-sm'
                      : 'text-slate-300 hover:text-white hover:bg-slate-700/60'
                  }`}
                >
                  {item.icon}
                  {item.label}
                </button>
              );
            })}

            {selectedPkg && (
              <div className="ml-auto hidden lg:flex items-center gap-1.5 text-[11px] text-slate-300 pl-4">
                {selectedPkg.enable_curing_time && (
                  <span className="px-2 py-0.5 rounded bg-sky-900/60 border border-sky-700 text-sky-200">
                    Var A: Curing
                  </span>
                )}
                {selectedPkg.enable_revoked_approval && (
                  <span className="px-2 py-0.5 rounded bg-rose-900/60 border border-rose-700 text-rose-200">
                    Var B: Revoke
                  </span>
                )}
                {selectedPkg.enable_realignment && (
                  <span className="px-2 py-0.5 rounded bg-amber-900/60 border border-amber-700 text-amber-200">
                    Var C: Realignment
                  </span>
                )}
                {selectedPkg.enable_min_length && (
                  <span className="px-2 py-0.5 rounded bg-purple-900/60 border border-purple-700 text-purple-200">
                    Var D: Min {selectedPkg.min_length_m}m
                  </span>
                )}
              </div>
            )}
          </div>
        </nav>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6">{children}</main>
    </div>
  );
}

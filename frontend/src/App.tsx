import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from './api/client';
import { Layout, NavTab } from './components/Layout';
import { RfiModal } from './components/RfiModal';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AdminPage } from './pages/AdminPage';
import { AuditPage } from './pages/AuditPage';
import { DashboardPage } from './pages/DashboardPage';
import { LoginPage } from './pages/LoginPage';
import { PlansPage } from './pages/PlansPage';
import { RfisPage } from './pages/RfisPage';
import { StripViewPage } from './pages/StripViewPage';
import { DashboardResponse, Package, Rfi } from './types';

function MainApp() {
  const { user, loading } = useAuth();
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [packages, setPackages] = useState<Package[]>([]);
  const [selectedPackageId, setSelectedPackageId] = useState<number>(0);
  const [asOnDate, setAsOnDate] = useState<string>('');
  const [dashboard, setDashboard] = useState<DashboardResponse | null>(null);
  const [rfis, setRfis] = useState<Rfi[]>([]);
  const [selectedRfiId, setSelectedRfiId] = useState<number | null>(null);

  const loadPackages = useCallback(async () => {
    if (!user) return;
    const res = await apiRequest<{ packages: Package[] }>('/packages');
    setPackages(res.packages);
    if (res.packages.length > 0) {
      setSelectedPackageId((prev) =>
        prev && res.packages.some((p) => p.id === prev) ? prev : res.packages[0].id
      );
    }
  }, [user]);

  const loadPackageData = useCallback(async () => {
    if (!user || !selectedPackageId) return;
    const asOnParam = asOnDate ? `&as_on=${encodeURIComponent(asOnDate)}` : '';
    const [dashRes, rfisRes] = await Promise.all([
      apiRequest<DashboardResponse>(`/dashboard?package_id=${selectedPackageId}${asOnParam}`),
      apiRequest<{ rfis: Rfi[] }>(`/rfis?package_id=${selectedPackageId}`),
    ]);
    setDashboard(dashRes);
    setRfis(rfisRes.rfis);
  }, [user, selectedPackageId, asOnDate]);

  useEffect(() => {
    loadPackages();
  }, [loadPackages]);

  useEffect(() => {
    loadPackageData();
  }, [loadPackageData]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm text-slate-500">
        Initializing Rodic RFI System...
      </div>
    );
  }

  if (!user) {
    return <LoginPage />;
  }

  const selectedPkg = packages.find((p) => p.id === selectedPackageId) || packages[0];

  return (
    <Layout
      activeTab={activeTab}
      onTabChange={setActiveTab}
      packages={packages}
      selectedPackageId={selectedPackageId}
      onSelectPackage={setSelectedPackageId}
    >
      {activeTab === 'dashboard' && (
        <DashboardPage
          dashboard={dashboard}
          rfis={rfis}
          asOnDate={asOnDate}
          onAsOnDateChange={setAsOnDate}
          onSelectRfi={(r) => setSelectedRfiId(r.id)}
        />
      )}

      {activeTab === 'strip' && (
        <StripViewPage
          dashboard={dashboard}
          rfis={rfis}
          asOnDate={asOnDate}
          onAsOnDateChange={setAsOnDate}
          onSelectRfi={(r) => setSelectedRfiId(r.id)}
        />
      )}

      {activeTab === 'rfis' && selectedPkg && (
        <RfisPage
          pkg={selectedPkg}
          rfis={rfis}
          onRefresh={loadPackageData}
          onSelectRfi={(r) => setSelectedRfiId(r.id)}
        />
      )}

      {activeTab === 'plans' && selectedPkg && (
        <PlansPage pkg={selectedPkg} onUpdated={loadPackageData} />
      )}

      {activeTab === 'audit' && <AuditPage />}

      {activeTab === 'admin' && selectedPkg && (
        <AdminPage
          pkg={selectedPkg}
          onRefreshPackages={async () => {
            await loadPackages();
            await loadPackageData();
          }}
        />
      )}

      {selectedRfiId !== null && selectedPkg && (
        <RfiModal
          rfiId={selectedRfiId}
          pkg={selectedPkg}
          onClose={() => setSelectedRfiId(null)}
          onUpdated={loadPackageData}
        />
      )}
    </Layout>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <MainApp />
    </AuthProvider>
  );
}

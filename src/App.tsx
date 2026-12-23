import React, { useCallback, useEffect, useState } from 'react';
import { AIAssistantDrawer } from './components/AIAssistantDrawer.tsx';
import { AuthView } from './components/AuthView.tsx';
import { Layout, type NavTab } from './components/Layout.tsx';
import { PalaceCableLogo } from './components/PalaceCableLogo.tsx';
import { CustomerDetailModal } from './components/modals/CustomerDetailModal.tsx';
import { CustomerFormModal } from './components/modals/CustomerFormModal.tsx';
import { PaymentFormModal } from './components/modals/PaymentFormModal.tsx';
import { StatusChangeModal, type StatusChangeTarget } from './components/modals/StatusChangeModal.tsx';
import { ConfirmDialog } from './components/ui/ConfirmDialog.tsx';
import { ToastProvider, useToast } from './components/ui/ToastProvider.tsx';
import { ApprovalsView } from './components/views/ApprovalsView.tsx';
import { CustomersTableView } from './components/views/CustomersTableView.tsx';
import { DashboardView } from './components/views/DashboardView.tsx';
import { PaymentsView } from './components/views/PaymentsView.tsx';
import { PendingCustomersView } from './components/views/PendingCustomersView.tsx';
import { ReportsView } from './components/views/ReportsView.tsx';
import { SettingsView } from './components/views/SettingsView.tsx';
import { WorkerCollectPaymentView } from './components/worker/WorkerCollectPaymentView.tsx';
import { WorkerCustomersView } from './components/worker/WorkerCustomersView.tsx';
import { WorkerEntriesView } from './components/worker/WorkerEntriesView.tsx';
import { WorkerHandoverView } from './components/worker/WorkerHandoverView.tsx';
import { WorkerHomeView, type WorkerCustomerMode } from './components/worker/WorkerHomeView.tsx';
import { WorkerTodayCollectionView, type TodayCollectionSection } from './components/worker/WorkerTodayCollectionView.tsx';
import { ApiError, apiRequest } from './lib/api.ts';
import { setActiveBusinessWhatsappNumber } from './lib/format.ts';
import { loadOfflineQueue, syncOfflineQueue } from './lib/offline-queue.ts';
import type {
  AuthStatusResponse,
  AuthUser,
  CustomerRecord,
  DailyHandoverRecord,
  DashboardResponse,
  MonthlyBillRecord,
  MonthlyClosingRecord,
  OfflineQueuedPayment,
  PaymentRecord,
  PendingCustomersResponse,
  WhatsappTemplateRecord,
} from './lib/types.ts';

const WORKER_ALLOWED_TABS = new Set<NavTab>([
  'dashboard',
  'today',
  'customers',
  'pending',
  'collect',
  'entries',
  'handover',
]);

const OWNER_ALLOWED_TABS = new Set<NavTab>([
  'dashboard',
  'customers',
  'pending',
  'cable',
  'internet',
  'payments',
  'approvals',
  'reports',
  'settings',
]);

export default function App() {
  return (
    <ToastProvider>
      <CableNetApp />
    </ToastProvider>
  );
}

function CableNetApp() {
  const { showToast } = useToast();
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');

  // Network & Offline Retry Queue state
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [offlineQueue, setOfflineQueue] = useState<OfflineQueuedPayment[]>([]);
  const [syncingOffline, setSyncingOffline] = useState(false);

  // Operational state (always sourced from PostgreSQL)
  const [dashboard, setDashboard] = useState<DashboardResponse | null>(null);
  const [pendingData, setPendingData] = useState<PendingCustomersResponse | null>(null);
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [bills, setBills] = useState<MonthlyBillRecord[]>([]);
  const [handovers, setHandovers] = useState<DailyHandoverRecord[]>([]);
  const [closings, setClosings] = useState<MonthlyClosingRecord[]>([]);
  const [templates, setTemplates] = useState<WhatsappTemplateRecord[]>([]);
  const [workers, setWorkers] = useState<Array<{ id: string; name: string; username: string; role: string }>>([]);
  const [importStatus, setImportStatus] = useState<{
    initialImportCompleted: boolean;
    hasAttachedSheets: boolean;
  } | null>(null);
  const [autoPreviewAttached, setAutoPreviewAttached] = useState(false);
  const [dataLoading, setDataLoading] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);

  // Modals & Shared Navigation Props
  const [workerCustomerMode, setWorkerCustomerMode] = useState<WorkerCustomerMode>('ALL');
  const [workerTodaySection, setWorkerTodaySection] = useState<TodayCollectionSection | undefined>(undefined);
  const [customerModalOpen, setCustomerModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<CustomerRecord | null>(null);
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [paymentInitialCustomerId, setPaymentInitialCustomerId] = useState<string | undefined>(undefined);
  const [detailCustomerId, setDetailCustomerId] = useState<string | null>(null);
  const [detailRefreshVersion, setDetailRefreshVersion] = useState(0);
  const [statusChangeTarget, setStatusChangeTarget] = useState<StatusChangeTarget | null>(null);
  const [assistantOpen, setAssistantOpen] = useState(false);

  // Unsaved changes guard for active tab forms
  const [unsavedWorkLabel, setUnsavedWorkLabel] = useState<string | null>(null);
  const [pendingNavTab, setPendingNavTab] = useState<NavTab | null>(null);
  const [confirmLogoutOpen, setConfirmLogoutOpen] = useState(false);

  const checkAuth = useCallback(async () => {
    setCheckingAuth(true);
    try {
      const status = await apiRequest<AuthStatusResponse>('/api/auth/status');
      setAuthStatus(status);
      setUser(status.user);
    } catch (err) {
      setAuthStatus({
        dbReady: false,
        dbCode: 'CONNECTION_FAILED',
        dbMessage: err instanceof Error ? err.message : 'Unable to reach server.',
        hasOwner: false,
        user: null,
      });
      setUser(null);
    } finally {
      setCheckingAuth(false);
    }
  }, []);

  const loadOperationalData = useCallback(async () => {
    if (!user) return;
    setDataLoading(true);
    setGlobalError(null);
    try {
      if (user.role === 'WORKER') {
        const [dashRes, custRes, pendingRes, payRes, handRes, tplRes, waSettingRes] = await Promise.all([
          apiRequest<DashboardResponse>('/api/customers/dashboard'),
          apiRequest<{ customers: CustomerRecord[] }>('/api/customers'),
          apiRequest<PendingCustomersResponse>('/api/customers/pending'),
          apiRequest<{ payments: PaymentRecord[] }>('/api/payments'),
          apiRequest<{ handovers: DailyHandoverRecord[] }>('/api/payments/handovers'),
          apiRequest<{ templates: WhatsappTemplateRecord[] }>('/api/whatsapp/templates'),
          apiRequest<{ businessWhatsappNumber: string }>('/api/whatsapp/settings').catch(() => null),
        ]);
        setDashboard(dashRes);
        setCustomers(custRes.customers);
        setPendingData(pendingRes);
        setPayments(payRes.payments);
        setHandovers(handRes.handovers);
        setTemplates(tplRes.templates);
        if (waSettingRes?.businessWhatsappNumber) {
          setActiveBusinessWhatsappNumber(waSettingRes.businessWhatsappNumber);
        }
        setBills([]);
        setClosings([]);
        setWorkers([]);
        setImportStatus(null);
      } else {
        const [
          dashRes,
          custRes,
          pendingRes,
          payRes,
          billRes,
          handRes,
          closeRes,
          tplRes,
          waSettingRes,
          userRes,
          impRes,
        ] = await Promise.all([
          apiRequest<DashboardResponse>('/api/customers/dashboard'),
          apiRequest<{ customers: CustomerRecord[] }>('/api/customers'),
          apiRequest<PendingCustomersResponse>('/api/customers/pending'),
          apiRequest<{ payments: PaymentRecord[] }>('/api/payments'),
          apiRequest<{ bills: MonthlyBillRecord[] }>('/api/bills'),
          apiRequest<{ handovers: DailyHandoverRecord[] }>('/api/payments/handovers'),
          apiRequest<{ closings: MonthlyClosingRecord[] }>('/api/bills/closings'),
          apiRequest<{ templates: WhatsappTemplateRecord[] }>('/api/whatsapp/templates'),
          apiRequest<{ businessWhatsappNumber: string }>('/api/whatsapp/settings').catch(() => null),
          apiRequest<{ users: Array<{ id: string; name: string; username: string; role: string }> }>(
            '/api/auth/users',
          ),
          apiRequest<{ initialImportCompleted: boolean; hasAttachedSheets: boolean }>(
            '/api/import/status',
          ),
        ]);

        setDashboard(dashRes);
        setCustomers(custRes.customers);
        setPendingData(pendingRes);
        setPayments(payRes.payments);
        setBills(billRes.bills);
        setHandovers(handRes.handovers);
        setClosings(closeRes.closings);
        setTemplates(tplRes.templates);
        if (waSettingRes?.businessWhatsappNumber) {
          setActiveBusinessWhatsappNumber(waSettingRes.businessWhatsappNumber);
        }
        setWorkers(userRes.users);
        setImportStatus(impRes);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setUser(null);
        await checkAuth();
        return;
      }
      setGlobalError(
        err instanceof Error
          ? err.message
          : 'Database unavailable. Financial operations are paused safely.',
      );
    } finally {
      setDataLoading(false);
    }
  }, [checkAuth, user]);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    checkAuth();
  }, [checkAuth]);

  useEffect(() => {
    if (user) {
      setOfflineQueue(loadOfflineQueue(user.id));
      loadOperationalData();
    } else {
      setOfflineQueue([]);
    }
  }, [user, loadOperationalData]);

  const handleSyncOfflineQueue = useCallback(async () => {
    if (!user || syncingOffline || !isOnline) return;
    const current = loadOfflineQueue(user.id);
    if (current.length === 0) return;

    setSyncingOffline(true);
    try {
      const result = await syncOfflineQueue(user.id);
      setOfflineQueue(result.remaining);
      if (result.syncedCount > 0) {
        showToast({
          title: `Synced ${result.syncedCount} offline ${result.syncedCount === 1 ? 'entry' : 'entries'}`,
          description: "Added to Today's Collection. Submit once when finished.",
          variant: 'success',
        });
        await loadOperationalData();
      }
      if (result.lastError) {
        setGlobalError(result.lastError);
      }
    } finally {
      setSyncingOffline(false);
    }
  }, [user, syncingOffline, isOnline, loadOperationalData, showToast]);

  useEffect(() => {
    if (user && user.role === 'WORKER' && isOnline && offlineQueue.length > 0) {
      handleSyncOfflineQueue();
    }
  }, [user, isOnline, offlineQueue.length, handleSyncOfflineQueue]);

  useEffect(() => {
    if (!unsavedWorkLabel) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [unsavedWorkLabel]);

  useEffect(() => {
    if (!user) return;
    if (user.role === 'WORKER' && !WORKER_ALLOWED_TABS.has(activeTab)) {
      setActiveTab('dashboard');
    }
    if (user.role === 'OWNER' && !OWNER_ALLOWED_TABS.has(activeTab)) {
      setActiveTab(activeTab === 'handover' || activeTab === 'entries' ? 'approvals' : 'dashboard');
    }
  }, [user, activeTab]);

  const navigateSafely = useCallback(
    (nextTab: NavTab) => {
      if (user?.role === 'WORKER' && nextTab === 'entries') {
        setWorkerTodaySection('entries');
        if (activeTab === 'today') return;
        if (unsavedWorkLabel) {
          setPendingNavTab('today');
          return;
        }
        setActiveTab('today');
        return;
      }
      if (nextTab === activeTab) return;
      if (unsavedWorkLabel) {
        setPendingNavTab(nextTab);
        return;
      }
      setActiveTab(nextTab);
    },
    [activeTab, unsavedWorkLabel, user?.role],
  );

  const performLogout = async () => {
    setConfirmLogoutOpen(false);
    setUnsavedWorkLabel(null);
    await apiRequest('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
    setUser(null);
    setActiveTab('dashboard');
    await checkAuth();
  };

  if (checkingAuth && !authStatus) {
    return (
      <div className="min-h-screen bg-[#06132F] flex flex-col items-center justify-center gap-4 px-4 text-sm text-[#a6e6ff]">
        <PalaceCableLogo size="form" surface="dark" />
        <div className="flex items-center gap-2.5">
          <div className="w-4 h-4 rounded-full border-2 border-[#00D4FF] border-t-transparent animate-spin" />
          <span className="font-medium tracking-wide">Connecting to Palace Cable...</span>
        </div>
      </div>
    );
  }

  if (!authStatus || !authStatus.dbReady || !user) {
    return (
      <AuthView
        status={
          authStatus ?? {
            dbReady: false,
            dbCode: 'CONNECTION_FAILED',
            dbMessage: 'Connecting to backend...',
            hasOwner: false,
            user: null,
          }
        }
        onAuthenticated={(u) => {
          setUser(u);
          setActiveTab('dashboard');
          setAuthStatus((prev) => (prev ? { ...prev, hasOwner: true, user: u } : prev));
        }}
        onRetryConnection={checkAuth}
        retrying={checkingAuth}
      />
    );
  }

  const pendingHandoversList = handovers.filter((h) => h.status === 'PENDING');
  const pendingApprovalCount =
    user.role === 'OWNER'
      ? pendingHandoversList.length
      : payments.filter(
          (p) =>
            p.approvalStatus === 'PENDING_APPROVAL' ||
            p.approvalStatus === 'CORRECTION_REQUESTED',
        ).length + offlineQueue.length;

  return (
    <>
      <Layout
        user={user}
      activeTab={activeTab}
      pendingApprovalCount={pendingApprovalCount}
      pendingHandovers={pendingHandoversList}
      isOnline={isOnline}
      offlineQueueCount={offlineQueue.length}
      onSelectTab={navigateSafely}
      onOpenAssistant={() => setAssistantOpen(true)}
      onLogout={() => {
        if (unsavedWorkLabel) {
          setConfirmLogoutOpen(true);
        } else {
          performLogout();
        }
      }}
    >
      {globalError && (
        <div className="mb-4 p-4 rounded-xl bg-rose-50 border border-rose-200 text-sm text-rose-800 flex items-center justify-between gap-4">
          <span>{globalError}</span>
          <button
            type="button"
            onClick={loadOperationalData}
            className="px-3 py-1.5 text-xs font-semibold bg-white border border-rose-300 rounded-lg hover:bg-rose-100 shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* WORKER WORKSPACE (Strictly separated, mobile-first daily collection app) */}
      {user.role === 'WORKER' ? (
        <>
          {activeTab === 'dashboard' && (
            <WorkerHomeView
              user={user}
              data={dashboard}
              pendingSummary={pendingData?.summary ?? null}
              customers={customers}
              payments={payments}
              offlineQueue={offlineQueue}
              isOnline={isOnline}
              syncingOffline={syncingOffline}
              loading={dataLoading && !dashboard}
              onSyncOffline={handleSyncOfflineQueue}
              onCollectForCustomer={(id) => {
                setPaymentInitialCustomerId(id);
                setActiveTab('collect');
              }}
              onSelectCustomer={(id) => setDetailCustomerId(id)}
              onOpenCustomers={(mode) => {
                setWorkerCustomerMode(mode);
                setActiveTab('customers');
              }}
              onNavigate={(tab) => {
                if (tab === 'collect') {
                  setPaymentInitialCustomerId(undefined);
                }
                if (tab === 'entries') {
                  setWorkerTodaySection('entries');
                  setActiveTab('today');
                  return;
                }
                if (tab === 'today') {
                  setWorkerTodaySection('collection');
                }
                setActiveTab(tab);
              }}
            />
          )}

          {activeTab === 'today' && (
            <WorkerTodayCollectionView
              user={user}
              customers={customers}
              payments={payments}
              offlineQueue={offlineQueue}
              isOnline={isOnline}
              syncingOffline={syncingOffline}
              initialSection={workerTodaySection}
              onSectionConsumed={() => setWorkerTodaySection(undefined)}
              onSyncOffline={handleSyncOfflineQueue}
              onQueuedOffline={(nextQueue) => setOfflineQueue(nextQueue)}
              onSavedOnline={loadOperationalData}
              onDirtyChange={(dirty) =>
                setUnsavedWorkLabel(dirty ? 'unsaved collection entry' : null)
              }
            />
          )}

          {activeTab === 'customers' && (
            <WorkerCustomersView
              mode={workerCustomerMode}
              customers={customers}
              payments={payments}
              loading={dataLoading && customers.length === 0}
              onChangeMode={(mode) => setWorkerCustomerMode(mode)}
              onCollectPayment={(id) => {
                setPaymentInitialCustomerId(id);
                setActiveTab('collect');
              }}
              onSelectCustomer={(id) => setDetailCustomerId(id)}
              onOpenTodayCollection={() => setActiveTab('today')}
            />
          )}

          {activeTab === 'pending' && (
            <PendingCustomersView
              user={user}
              data={pendingData}
              templates={templates}
              loading={dataLoading && !pendingData}
              onRefresh={loadOperationalData}
              onSelectCustomer={(id) => setDetailCustomerId(id)}
              onCollectPayment={(id) => {
                setPaymentInitialCustomerId(id);
                setActiveTab('collect');
              }}
            />
          )}

          {activeTab === 'collect' && (
            <WorkerCollectPaymentView
              user={user}
              customers={customers}
              payments={payments}
              initialCustomerId={paymentInitialCustomerId}
              isOnline={isOnline}
              onQueuedOffline={(nextQueue) => setOfflineQueue(nextQueue)}
              onSavedOnline={loadOperationalData}
              onNavigate={(tab) => {
                setUnsavedWorkLabel(null);
                if (tab === 'entries') {
                  setWorkerTodaySection('entries');
                  setActiveTab('today');
                  return;
                }
                if (tab === 'today') {
                  setWorkerTodaySection('collection');
                }
                setActiveTab(tab);
              }}
              onClearInitialCustomer={() => setPaymentInitialCustomerId(undefined)}
              onDirtyChange={(dirty) =>
                setUnsavedWorkLabel(dirty ? 'unsaved payment collection details' : null)
              }
            />
          )}

          {activeTab === 'entries' && (
            <WorkerEntriesView
              payments={payments}
              offlineQueue={offlineQueue}
              isOnline={isOnline}
              syncingOffline={syncingOffline}
              loading={dataLoading && payments.length === 0}
              onSyncOffline={handleSyncOfflineQueue}
              onRefresh={loadOperationalData}
            />
          )}

          {activeTab === 'handover' && (
            <WorkerHandoverView
              user={user}
              payments={payments}
              handovers={handovers}
              offlineQueue={offlineQueue}
              isOnline={isOnline}
              onRefresh={loadOperationalData}
              onDirtyChange={(dirty) =>
                setUnsavedWorkLabel(dirty ? 'unsaved daily handover edits' : null)
              }
            />
          )}
        </>
      ) : (
        /* OWNER CONSOLE */
        <>
          {activeTab === 'dashboard' && (
            <DashboardView
              user={user}
              data={dashboard}
              pendingSummary={pendingData?.summary ?? null}
              customers={customers}
              pendingHandovers={handovers.filter((h) => h.status === 'PENDING')}
              loading={dataLoading && !dashboard}
              showImportPrompt={Boolean(
                importStatus?.hasAttachedSheets &&
                  !importStatus?.initialImportCompleted &&
                  (dashboard?.summary.totalCustomers ?? 0) === 0,
              )}
              onReviewImport={() => {
                setAutoPreviewAttached(true);
                setActiveTab('settings');
              }}
              onAddCustomer={() => {
                setEditingCustomer(null);
                setCustomerModalOpen(true);
              }}
              onAddPayment={() => {
                setPaymentInitialCustomerId(undefined);
                setPaymentModalOpen(true);
              }}
              onSelectCustomer={(id) => setDetailCustomerId(id)}
              onRecordPayment={(id) => {
                setPaymentInitialCustomerId(id);
                setPaymentModalOpen(true);
              }}
              onRequestStatusChange={(target) => setStatusChangeTarget(target)}
              onNavigate={setActiveTab}
            />
          )}

          {activeTab === 'customers' && (
            <CustomersTableView
              mode="ALL"
              user={user}
              customers={customers}
              loading={dataLoading && customers.length === 0}
              onAddCustomer={() => {
                setEditingCustomer(null);
                setCustomerModalOpen(true);
              }}
              onSelectCustomer={(id) => setDetailCustomerId(id)}
              onRecordPayment={(id) => {
                setPaymentInitialCustomerId(id);
                setPaymentModalOpen(true);
              }}
              onRequestStatusChange={(target) => setStatusChangeTarget(target)}
            />
          )}

          {activeTab === 'pending' && (
            <PendingCustomersView
              user={user}
              data={pendingData}
              templates={templates}
              loading={dataLoading && !pendingData}
              onRefresh={loadOperationalData}
              onSelectCustomer={(id) => setDetailCustomerId(id)}
              onCollectPayment={(id) => {
                setPaymentInitialCustomerId(id);
                setPaymentModalOpen(true);
              }}
            />
          )}

          {activeTab === 'cable' && (
            <CustomersTableView
              mode="CABLE"
              user={user}
              customers={customers}
              loading={dataLoading && customers.length === 0}
              onAddCustomer={() => {
                setEditingCustomer(null);
                setCustomerModalOpen(true);
              }}
              onSelectCustomer={(id) => setDetailCustomerId(id)}
              onRecordPayment={(id) => {
                setPaymentInitialCustomerId(id);
                setPaymentModalOpen(true);
              }}
              onRequestStatusChange={(target) => setStatusChangeTarget(target)}
            />
          )}

          {activeTab === 'internet' && (
            <CustomersTableView
              mode="INTERNET"
              user={user}
              customers={customers}
              loading={dataLoading && customers.length === 0}
              onAddCustomer={() => {
                setEditingCustomer(null);
                setCustomerModalOpen(true);
              }}
              onSelectCustomer={(id) => setDetailCustomerId(id)}
              onRecordPayment={(id) => {
                setPaymentInitialCustomerId(id);
                setPaymentModalOpen(true);
              }}
              onRequestStatusChange={(target) => setStatusChangeTarget(target)}
            />
          )}

          {activeTab === 'payments' && (
            <PaymentsView
              user={user}
              payments={payments}
              handovers={handovers}
              templates={templates}
              loading={dataLoading && payments.length === 0}
              onAddPayment={() => {
                setPaymentInitialCustomerId(undefined);
                setPaymentModalOpen(true);
              }}
              onRefresh={loadOperationalData}
            />
          )}

          {activeTab === 'approvals' && (
            <ApprovalsView
              user={user}
              payments={payments}
              handovers={handovers}
              bills={bills}
              closings={closings}
              onRefresh={loadOperationalData}
            />
          )}

          {activeTab === 'reports' && (
            <ReportsView
              customers={customers}
              bills={bills}
              payments={payments}
              handovers={handovers}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              user={user}
              templates={templates}
              autoPreviewAttached={autoPreviewAttached}
              onAutoPreviewConsumed={() => setAutoPreviewAttached(false)}
              onRefreshAll={loadOperationalData}
            />
          )}
        </>
      )}

      </Layout>

      {/* Owner-only Customer Edit / Create Modal */}
      {user.role === 'OWNER' && customerModalOpen && (
        <CustomerFormModal
          customer={editingCustomer}
          workers={workers}
          onClose={() => {
            setCustomerModalOpen(false);
            setEditingCustomer(null);
          }}
          onSaved={() => {
            const wasEditing = Boolean(editingCustomer);
            setCustomerModalOpen(false);
            setEditingCustomer(null);
            showToast({
              title: wasEditing ? 'Customer profile updated' : 'New customer created',
              description: 'Saved permanently to PostgreSQL.',
              variant: 'success',
            });
            loadOperationalData();
          }}
        />
      )}

      {/* Owner Payment Entry Modal */}
      {user.role === 'OWNER' && paymentModalOpen && (
        <PaymentFormModal
          user={user}
          customers={customers}
          initialCustomerId={paymentInitialCustomerId}
          onClose={() => {
            setPaymentModalOpen(false);
            setPaymentInitialCustomerId(undefined);
          }}
          onSaved={() => {
            setPaymentModalOpen(false);
            setPaymentInitialCustomerId(undefined);
            showToast({
              title: 'Payment recorded',
              description: 'Customer balance and receipt ledger updated.',
              variant: 'success',
            });
            loadOperationalData();
          }}
        />
      )}

      {/* Customer Profile Modal (Read-only for Worker, Editable for Owner) */}
      {detailCustomerId && (
        <CustomerDetailModal
          customerId={detailCustomerId}
          user={user}
          templates={templates}
          refreshVersion={detailRefreshVersion}
          onClose={() => setDetailCustomerId(null)}
          onEditCustomer={() => {
            if (user.role !== 'OWNER') return;
            const cust = customers.find((c) => c.id === detailCustomerId) ?? null;
            setDetailCustomerId(null);
            setEditingCustomer(cust);
            setCustomerModalOpen(true);
          }}
          onRecordPayment={() => {
            const id = detailCustomerId;
            setDetailCustomerId(null);
            setPaymentInitialCustomerId(id);
            if (user.role === 'WORKER') {
              setActiveTab('collect');
            } else {
              setPaymentModalOpen(true);
            }
          }}
          onRequestStatusChange={(serviceType, targetActive) => {
            if (user.role !== 'OWNER') return;
            const cust = customers.find((c) => c.id === detailCustomerId);
            if (cust) {
              setStatusChangeTarget({ customer: cust, serviceType, targetActive });
            }
          }}
          onUpdated={loadOperationalData}
        />
      )}

      {/* Owner-only Service Status Change Modal */}
      {user.role === 'OWNER' && statusChangeTarget && (
        <StatusChangeModal
          target={statusChangeTarget}
          onClose={() => setStatusChangeTarget(null)}
          onCompleted={() => {
            const svc = statusChangeTarget.serviceType === 'CABLE' ? 'Cable TV' : 'Internet';
            const nextState = statusChangeTarget.targetActive ? 'Active' : 'Deactive';
            setStatusChangeTarget(null);
            setDetailRefreshVersion((v) => v + 1);
            showToast({
              title: `${svc} marked ${nextState}`,
              description: 'Status history recorded permanently.',
              variant: 'success',
            });
            loadOperationalData();
          }}
        />
      )}

      {/* Unsaved Changes Navigation Warning */}
      <ConfirmDialog
        open={Boolean(pendingNavTab)}
        title="Discard unsaved changes?"
        description={`You have ${unsavedWorkLabel || 'unsaved entries'}. Leaving this page will discard your current form inputs.`}
        confirmLabel="Discard & Switch Page"
        cancelLabel="Stay Here"
        variant="warning"
        onCancel={() => setPendingNavTab(null)}
        onConfirm={() => {
          const dest = pendingNavTab;
          setPendingNavTab(null);
          setUnsavedWorkLabel(null);
          if (dest) setActiveTab(dest);
        }}
      />

      {/* Unsaved Changes Sign-Out Warning */}
      <ConfirmDialog
        open={confirmLogoutOpen}
        title="Sign out with unsaved work?"
        description={`You have ${unsavedWorkLabel || 'unsaved changes'} that haven't been submitted yet.`}
        confirmLabel="Sign Out Anyway"
        cancelLabel="Go Back"
        variant="warning"
        onCancel={() => setConfirmLogoutOpen(false)}
        onConfirm={performLogout}
      />

      <AIAssistantDrawer
        open={assistantOpen}
        user={user}
        customers={customers}
        payments={payments}
        bills={bills}
        handovers={handovers}
        onClose={() => setAssistantOpen(false)}
        onNavigate={navigateSafely}
        onSelectCustomer={(id) => setDetailCustomerId(id)}
        onAddCustomer={() => {
          if (user.role !== 'OWNER') return;
          setEditingCustomer(null);
          setCustomerModalOpen(true);
        }}
        onEditCustomer={(cust) => {
          if (user.role !== 'OWNER') return;
          setEditingCustomer(cust);
          setCustomerModalOpen(true);
        }}
        onRequestStatusChange={(target) => {
          if (user.role !== 'OWNER') return;
          setStatusChangeTarget(target);
        }}
      />
    </>
  );
}

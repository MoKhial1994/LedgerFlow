import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  Boxes,
  Languages,
  LayoutDashboard,
  ListOrdered,
  Moon,
  Plus,
  Receipt,
  ShieldCheck,
  Sun,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { api } from './lib/apiClient.ts';
import { t, type AppLocale } from './lib/i18n.ts';
import { localDb } from './lib/localDb.ts';
import { flushSyncQueue } from './lib/syncEngine.ts';
import { DashboardView } from './components/DashboardView.tsx';
import { EntitiesView } from './components/EntitiesView.tsx';
import { LedgerView } from './components/LedgerView.tsx';
import { InvoicesView } from './components/InvoicesView.tsx';
import { ReportsView } from './components/ReportsView.tsx';
import { DataSafetyView } from './components/DataSafetyView.tsx';
import { QuickAddModal } from './components/QuickAddModal.tsx';
import { OnboardingModal } from './components/OnboardingModal.tsx';
import type {
  Budget,
  Category,
  EntityTemplate,
  Expense,
  RecurringRule,
  ReportSummary,
  TrackedEntity,
  User,
  Workspace,
  WorkspaceRole,
} from './types.ts';

type NavTab = 'dashboard' | 'entities' | 'ledger' | 'invoices' | 'reports' | 'safety';

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [locale, setLocale] = useState<AppLocale>('en');
  const [darkMode, setDarkMode] = useState(false);
  const [offlineSimulated, setOfflineSimulated] = useState(false);
  const [updatingOverlay, setUpdatingOverlay] = useState(false);

  const [user, setUser] = useState<User | null>(null);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [templates, setTemplates] = useState<EntityTemplate[]>([]);
  const [entities, setEntities] = useState<TrackedEntity[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [recurringRules, setRecurringRules] = useState<RecurringRule[]>([]);
  const [summary, setSummary] = useState<ReportSummary | null>(null);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);

  const [loading, setLoading] = useState(true);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickAddEntityId, setQuickAddEntityId] = useState<string | undefined>(undefined);
  const [ledgerEntityFilter, setLedgerEntityFilter] = useState('');
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  useEffect(() => {
    document.documentElement.dir = locale === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = locale;
  }, [locale]);

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 3200);
  }

  async function refreshWorkspaceData(wsId: string) {
    const [tpls, ents, cats, expRes, bdgs, recs, rep] = await Promise.all([
      api.getTemplates(),
      api.getEntities(wsId),
      api.getCategories(wsId),
      api.getExpenses(wsId),
      api.getBudgets(wsId),
      api.getRecurringRules(wsId),
      api.getReportSummary(wsId),
    ]);
    setTemplates(tpls);
    setEntities(ents);
    setCategories(cats);
    setExpenses(expRes.items);
    setBudgets(bdgs);
    setRecurringRules(recs);
    setSummary(rep);

    await localDb.cacheEntities(ents);
    await localDb.cacheExpenses(expRes.items);
    setPendingSyncCount((await localDb.getPendingSyncOps()).length);
  }

  useEffect(() => {
    async function bootstrap() {
      setLoading(true);
      try {
        await localDb.ensureMigrated();
        const authRes = await api.demoAuth();
        setUser(authRes.user);
        const ws = authRes.workspaces[0];
        setWorkspace(ws);
        if (ws) {
          await flushSyncQueue(ws.id, false);
          await refreshWorkspaceData(ws.id);
        }
      } catch {
        // Offline boot fallback from IndexedDB cache
        const [cachedEnts, cachedExps, ops] = await Promise.all([
          localDb.getCachedEntities(),
          localDb.getCachedExpenses(),
          localDb.getPendingSyncOps(),
        ]);
        setEntities(cachedEnts);
        setExpenses(cachedExps);
        setPendingSyncCount(ops.length);
      } finally {
        setLoading(false);
      }
    }
    void bootstrap();
  }, []);

  const canEdit = workspace?.role === 'Owner' || workspace?.role === 'Member';

  async function handleSaveExpense(entityId: string, payload: any) {
    if (!workspace) return;
    const clientGeneratedId = crypto.randomUUID();
    const optimistic: Expense = {
      id: clientGeneratedId,
      workspaceId: workspace.id,
      entityId,
      userId: user?.id ?? 'local',
      itemId: payload.itemId,
      categoryId: payload.categoryId,
      invoiceId: null,
      clientGeneratedId,
      description: payload.description,
      quantity: payload.quantity,
      unitPrice: payload.unitPrice,
      discountAmount: payload.discountAmount,
      taxAmount: payload.taxAmount,
      totalAmount: Number(
        Math.max(0, payload.quantity * payload.unitPrice - payload.discountAmount + payload.taxAmount).toFixed(2)
      ),
      currency: payload.currency,
      expenseDate: payload.expenseDate,
      paymentMethod: payload.paymentMethod,
      vendor: payload.vendor,
      tags: payload.tags,
      notes: payload.notes,
      source: 'Manual',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      deletedAt: null,
      syncStatus: offlineSimulated || !navigator.onLine ? 'Pending' : 'Synced',
    };

    // Optimistic state + IndexedDB persistence
    setExpenses((prev) => [optimistic, ...prev]);
    await localDb.upsertLocalExpense(optimistic);

    if (offlineSimulated || !navigator.onLine) {
      await localDb.enqueueSyncOp({
        operationId: crypto.randomUUID(),
        aggregateType: 'Expense',
        aggregateId: clientGeneratedId,
        action: 'CREATE',
        payload: { entityId, ...payload, clientGeneratedId },
        createdAt: new Date().toISOString(),
      });
      setPendingSyncCount((await localDb.getPendingSyncOps()).length);
      showToast('Saved locally to offline sync queue.');
      return;
    }

    await api.createExpense(workspace.id, entityId, { ...payload, clientGeneratedId });
    await refreshWorkspaceData(workspace.id);
    showToast('Expense saved.');
  }

  async function handleDeleteExpense(expenseId: string) {
    if (!workspace) return;
    await api.deleteExpense(workspace.id, expenseId);
    await refreshWorkspaceData(workspace.id);
    showToast('Moved expense to Trash.');
  }

  async function handleFlushSync() {
    if (!workspace) return;
    const res = await flushSyncQueue(workspace.id, offlineSimulated);
    setPendingSyncCount(res.remaining);
    if (res.flushed > 0) {
      await refreshWorkspaceData(workspace.id);
      showToast(`Synced ${res.flushed} queued operations.`);
    }
  }

  async function handleSimulateAppUpdate() {
    if (!workspace) return;
    setUpdatingOverlay(true);
    try {
      // 1. Drain offline sync queue first before structural migrations
      if (!offlineSimulated && navigator.onLine) {
        await flushSyncQueue(workspace.id, false);
      }
      // 2. Run forward-only local IndexedDB migrations
      await localDb.ensureMigrated();
      await new Promise((r) => setTimeout(r, 900));
      await refreshWorkspaceData(workspace.id);
      showToast('Safe app update completed with zero data loss.');
    } finally {
      setUpdatingOverlay(false);
    }
  }

  async function handleSwitchRole(role: WorkspaceRole) {
    if (!workspace) return;
    await api.switchRole(workspace.id, role);
    setWorkspace({ ...workspace, role });
  }

  const navItems: Array<{ id: NavTab; label: string; icon: React.ReactNode }> = [
    { id: 'dashboard', label: t(locale, 'dashboard'), icon: <LayoutDashboard className="w-4 h-4" /> },
    { id: 'entities', label: t(locale, 'entities'), icon: <Boxes className="w-4 h-4" /> },
    { id: 'ledger', label: t(locale, 'ledger'), icon: <ListOrdered className="w-4 h-4" /> },
    { id: 'invoices', label: t(locale, 'invoices'), icon: <Receipt className="w-4 h-4" /> },
    { id: 'reports', label: t(locale, 'reports'), icon: <BarChart3 className="w-4 h-4" /> },
    { id: 'safety', label: t(locale, 'safety'), icon: <ShieldCheck className="w-4 h-4" /> },
  ];

  return (
    <div className="min-h-screen flex flex-col md:flex-row bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:w-64 md:flex-col border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0 no-print">
        <div className="h-16 px-6 flex items-center border-b border-slate-200 dark:border-slate-800">
          <span className="text-lg font-bold tracking-tight whitespace-nowrap">{t(locale, 'brand')}</span>
        </div>

        <nav className="flex-1 p-4 space-y-1">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-2 text-xs">
          <div className="text-slate-500 dark:text-slate-400 truncate">
            {workspace?.name ?? 'Workspace'} · {workspace?.role ?? 'Owner'}
          </div>
          {pendingSyncCount > 0 && (
            <button
              type="button"
              onClick={handleFlushSync}
              className="w-full px-3 py-1.5 rounded-md bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-200 font-medium text-left"
            >
              {pendingSyncCount} {t(locale, 'pendingOps')}
            </button>
          )}
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0 pb-20 md:pb-0">
        {/* Top Header */}
        <header className="h-16 px-4 md:px-8 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <span className="md:hidden text-base font-bold whitespace-nowrap">{t(locale, 'brand')}</span>
            <span className="hidden md:inline text-sm font-medium text-slate-600 dark:text-slate-300 truncate">
              {navItems.find((n) => n.id === activeTab)?.label}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                const next = !offlineSimulated;
                setOfflineSimulated(next);
                if (!next && workspace) {
                  void handleFlushSync();
                }
              }}
              aria-label="Toggle Offline Mode"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 whitespace-nowrap shrink-0"
            >
              {offlineSimulated ? <WifiOff className="w-3.5 h-3.5 text-amber-600" /> : <Wifi className="w-3.5 h-3.5 text-emerald-600" />}
              <span className="hidden sm:inline">{offlineSimulated ? t(locale, 'offlineMode') : t(locale, 'onlineMode')}</span>
            </button>

            <button
              type="button"
              onClick={() => setLocale((l) => (l === 'en' ? 'ar' : 'en'))}
              aria-label="Switch Language"
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
            >
              <Languages className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              aria-label="Toggle Theme"
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            {canEdit && (
              <button
                type="button"
                onClick={() => {
                  setQuickAddEntityId(undefined);
                  setQuickAddOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                {t(locale, 'quickAdd')}
              </button>
            )}
          </div>
        </header>

        {/* Active Viewport */}
        <main className="flex-1 p-4 md:p-8 max-w-7xl w-full mx-auto">
          {activeTab === 'dashboard' && (
            <DashboardView
              locale={locale}
              summary={summary}
              expenses={expenses}
              entities={entities}
              categories={categories}
              loading={loading}
              onQuickAdd={() => setQuickAddOpen(true)}
              onScanInvoice={() => setActiveTab('invoices')}
              onOpenOnboarding={() => setOnboardingOpen(true)}
              onNavigateLedger={(entId) => {
                setLedgerEntityFilter(entId ?? '');
                setActiveTab('ledger');
              }}
            />
          )}

          {activeTab === 'entities' && workspace && (
            <EntitiesView
              workspaceId={workspace.id}
              entities={entities}
              templates={templates}
              categories={categories}
              canEdit={canEdit}
              onRefresh={() => refreshWorkspaceData(workspace.id)}
              onQuickAddForEntity={(entId) => {
                setQuickAddEntityId(entId);
                setQuickAddOpen(true);
              }}
            />
          )}

          {activeTab === 'ledger' && workspace && (
            <LedgerView
              workspaceId={workspace.id}
              expenses={expenses}
              entities={entities}
              categories={categories}
              budgets={budgets}
              recurringRules={recurringRules}
              dailyHeatmap={summary?.dailyHeatmap ?? []}
              initialEntityFilter={ledgerEntityFilter}
              canEdit={canEdit}
              onQuickAdd={() => setQuickAddOpen(true)}
              onDeleteExpense={handleDeleteExpense}
              onRefreshAll={() => refreshWorkspaceData(workspace.id)}
            />
          )}

          {activeTab === 'invoices' && workspace && (
            <InvoicesView
              workspaceId={workspace.id}
              entities={entities}
              canEdit={canEdit}
              onConfirmed={() => refreshWorkspaceData(workspace.id)}
            />
          )}

          {activeTab === 'reports' && workspace && (
            <ReportsView workspaceId={workspace.id} entities={entities} />
          )}

          {activeTab === 'safety' && workspace && (
            <DataSafetyView
              workspaceId={workspace.id}
              currentRole={workspace.role}
              offlineSimulated={offlineSimulated}
              onToggleOffline={() => setOfflineSimulated((v) => !v)}
              onSwitchRole={handleSwitchRole}
              onFlushSync={handleFlushSync}
              onSimulateAppUpdate={handleSimulateAppUpdate}
              onRefreshAll={() => refreshWorkspaceData(workspace.id)}
            />
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar (<= 15% height) */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 h-16 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 grid grid-cols-5 items-center no-print">
        {[
          { id: 'dashboard' as NavTab, label: 'Home', icon: <LayoutDashboard className="w-4 h-4" /> },
          { id: 'ledger' as NavTab, label: 'Ledger', icon: <ListOrdered className="w-4 h-4" /> },
          { id: 'invoices' as NavTab, label: 'Scan', icon: <Receipt className="w-4 h-4" /> },
          { id: 'reports' as NavTab, label: 'Reports', icon: <BarChart3 className="w-4 h-4" /> },
          { id: 'safety' as NavTab, label: 'Safety', icon: <ShieldCheck className="w-4 h-4" /> },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setActiveTab(item.id)}
            className={`flex flex-col items-center justify-center gap-1 py-1 text-[11px] font-medium ${
              activeTab === item.id ? 'text-blue-600 dark:text-blue-400' : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        ))}
      </nav>

      {/* Modals */}
      {workspace && (
        <>
          <QuickAddModal
            open={quickAddOpen}
            workspaceId={workspace.id}
            entities={entities}
            categories={categories}
            defaultEntityId={quickAddEntityId}
            onClose={() => setQuickAddOpen(false)}
            onSave={handleSaveExpense}
          />
          <OnboardingModal
            open={onboardingOpen}
            workspaceId={workspace.id}
            templates={templates}
            onClose={() => setOnboardingOpen(false)}
            onComplete={() => refreshWorkspaceData(workspace.id)}
          />
        </>
      )}

      {/* Safe App Update Blocking Overlay */}
      {updatingOverlay && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-6">
          <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 text-center space-y-2">
            <div className="text-base font-semibold">{t(locale, 'updatingData')}</div>
            <p className="text-xs text-slate-500 dark:text-slate-400">{t(locale, 'updatingDesc')}</p>
          </div>
        </div>
      )}

      {/* Toast Feedback */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 md:bottom-6 right-6 z-50 px-4 py-2.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium shadow-lg"
        >
          {toast}
        </div>
      )}
    </div>
  );
}

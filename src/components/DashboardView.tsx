import React from 'react';
import { ArrowDownRight, ArrowUpRight, Plus, Receipt, TrendingUp } from 'lucide-react';
import { SpendTimeSeriesChart, formatMoney } from './Charts.tsx';
import { t, type AppLocale } from '../lib/i18n.ts';
import type { Category, Expense, ReportSummary, TrackedEntity } from '../types.ts';

interface DashboardViewProps {
  locale: AppLocale;
  summary: ReportSummary | null;
  expenses: Expense[];
  entities: TrackedEntity[];
  categories: Category[];
  loading: boolean;
  onQuickAdd: () => void;
  onScanInvoice: () => void;
  onOpenOnboarding: () => void;
  onNavigateLedger: (entityId?: string) => void;
}

export function DashboardView({
  locale,
  summary,
  expenses,
  entities,
  categories,
  loading,
  onQuickAdd,
  onScanInvoice,
  onOpenOnboarding,
  onNavigateLedger,
}: DashboardViewProps) {
  const entMap = new Map(entities.map((e) => [e.id, e]));
  const catMap = new Map(categories.map((c) => [c.id, c.name]));

  if (loading && !summary) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-28 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 animate-pulse" />
          ))}
        </div>
        <div className="h-72 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{t(locale, 'totalSpent')}</div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {formatMoney(summary?.totalSpent ?? 0, summary?.currency)}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {entities.length} active entities · {summary?.transactionCount ?? 0} entries
          </div>
        </div>

        <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{t(locale, 'momChange')}</div>
          <div className="mt-2 flex items-center gap-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {(summary?.momChangePercent ?? 0) >= 0 ? (
              <ArrowUpRight className="w-5 h-5 text-amber-600" />
            ) : (
              <ArrowDownRight className="w-5 h-5 text-emerald-600" />
            )}
            {summary?.momChangePercent ?? 0}%
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            Prior 30d: {formatMoney(summary?.previousPeriodSpent ?? 0)}
          </div>
        </div>

        <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{t(locale, 'forecast')}</div>
          <div className="mt-2 flex items-center gap-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            <TrendingUp className="w-5 h-5 text-blue-600" />
            {formatMoney(summary?.forecastNextPeriod ?? 0)}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            3-period moving average
          </div>
        </div>

        <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Quick Actions</div>
          <div className="mt-2 flex items-center gap-2">
            <button
              type="button"
              onClick={onScanInvoice}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Receipt className="w-3.5 h-3.5" />
              Scan Invoice
            </button>
            <button
              type="button"
              onClick={onOpenOnboarding}
              className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              Setup Wizard
            </button>
          </div>
        </div>
      </div>

      {/* Main Chart + Budget Status */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">{t(locale, 'spendOverTime')}</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">Monthly actuals with moving-average trend</p>
            </div>
          </div>
          <SpendTimeSeriesChart data={summary?.timeSeries ?? []} currency={summary?.currency} />
        </div>

        <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 mb-4">{t(locale, 'budgetVsActual')}</h2>
          {(summary?.budgetVsActual ?? []).length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">No budgets configured yet.</p>
          ) : (
            <div className="space-y-4">
              {summary!.budgetVsActual.map((b) => {
                const barColor =
                  b.status === 'Exceeded'
                    ? 'bg-red-600'
                    : b.status === 'Warning'
                      ? 'bg-amber-500'
                      : 'bg-emerald-600';
                const statusText =
                  b.status === 'Exceeded'
                    ? 'text-red-600 dark:text-red-400'
                    : b.status === 'Warning'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-emerald-600 dark:text-emerald-400';

                return (
                  <div key={b.budgetId}>
                    <div className="flex items-center justify-between text-xs mb-1">
                      <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                        {b.entityName} · {b.period}
                      </span>
                      <span className={`font-medium ${statusText} whitespace-nowrap shrink-0`}>
                        {b.status} ({b.percentUsed}%)
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div className={`h-full ${barColor}`} style={{ width: `${Math.min(100, b.percentUsed)}%` }} />
                    </div>
                    <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {formatMoney(b.actualAmount)} / {formatMoney(b.budgetAmount)}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Entities Breakdown & Recent Transactions */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 mb-4">Spend by Entity</h2>
          <div className="space-y-3">
            {(summary?.byEntity ?? []).map((item) => (
              <button
                key={item.entityId}
                type="button"
                onClick={() => onNavigateLedger(item.entityId)}
                className="w-full text-left py-2 border-b last:border-b-0 border-slate-100 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 rounded-md px-2 transition-colors"
              >
                <div className="flex items-center justify-between text-sm">
                  <span className="font-medium text-slate-900 dark:text-slate-100">{item.name}</span>
                  <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                    {formatMoney(item.total)}
                  </span>
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {item.count} expenses · Click to inspect
                </div>
              </button>
            ))}
          </div>
        </div>

        <div className="lg:col-span-2 p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">{t(locale, 'recentTransactions')}</h2>
            <button
              type="button"
              onClick={() => onNavigateLedger()}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
            >
              View Full Ledger
            </button>
          </div>

          {expenses.length === 0 ? (
            <div className="py-10 text-center">
              <p className="text-sm text-slate-500 dark:text-slate-400 mb-3">{t(locale, 'noData')}</p>
              <button
                type="button"
                onClick={onQuickAdd}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg bg-blue-600 text-white"
              >
                <Plus className="w-4 h-4" />
                {t(locale, 'logFirst')}
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-xs text-slate-500 dark:text-slate-400">
                    <th className="pb-2.5 font-medium">Description</th>
                    <th className="pb-2.5 font-medium">Context</th>
                    <th className="pb-2.5 font-medium">Date</th>
                    <th className="pb-2.5 font-medium text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {expenses.slice(0, 7).map((exp) => {
                    const ent = entMap.get(exp.entityId);
                    const cat = exp.categoryId ? catMap.get(exp.categoryId) : null;
                    return (
                      <tr key={exp.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="py-2.5 pr-3">
                          <div className="font-medium text-slate-900 dark:text-slate-100">{exp.description}</div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {exp.vendor || 'Direct'} · {exp.source}
                            {exp.syncStatus === 'Pending' ? ' · Queued Offline' : ''}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3 text-xs text-slate-600 dark:text-slate-300">
                          {ent?.name ?? 'Entity'}
                          {cat ? ` · ${cat}` : ''}
                        </td>
                        <td className="py-2.5 pr-3 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {exp.expenseDate.slice(0, 10)}
                        </td>
                        <td className="py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                          {formatMoney(exp.totalAmount, exp.currency)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

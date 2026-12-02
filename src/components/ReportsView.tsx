import React, { useEffect, useState } from 'react';
import { Download, Printer, X } from 'lucide-react';
import { SpendTimeSeriesChart, formatMoney } from './Charts.tsx';
import { api } from '../lib/apiClient.ts';
import type { Expense, ReportSummary, TrackedEntity } from '../types.ts';

interface ReportsViewProps {
  workspaceId: string;
  entities: TrackedEntity[];
}

export function ReportsView({ workspaceId, entities }: ReportsViewProps) {
  const [groupBy, setGroupBy] = useState<'day' | 'week' | 'month' | 'year'>('month');
  const [entityId, setEntityId] = useState('');
  const [summary, setSummary] = useState<ReportSummary | null>(null);
  const [drillTitle, setDrillTitle] = useState<string | null>(null);
  const [drillExpenses, setDrillExpenses] = useState<Expense[]>([]);

  useEffect(() => {
    api
      .getReportSummary(workspaceId, { groupBy, entityId: entityId || undefined })
      .then(setSummary)
      .catch(() => setSummary(null));
  }, [workspaceId, groupBy, entityId]);

  async function openDrilldown(title: string, params: Record<string, string | undefined>) {
    setDrillTitle(title);
    const res = await api.getExpenses(workspaceId, params);
    setDrillExpenses(res.items);
  }

  return (
    <div className="space-y-6">
      {/* Filter & Export Bar */}
      <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4 no-print">
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={groupBy}
            onChange={(e) => setGroupBy(e.target.value as any)}
            className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="day">Daily Grouping</option>
            <option value="week">Weekly Grouping</option>
            <option value="month">Monthly Grouping</option>
            <option value="year">Yearly Grouping</option>
          </select>

          <select
            value={entityId}
            onChange={(e) => setEntityId(e.target.value)}
            className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="">All Entities</option>
            {entities.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => api.downloadExport(workspaceId, 'csv')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => api.downloadExport(workspaceId, 'xlsx')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Export Excel
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 whitespace-nowrap shrink-0"
          >
            <Printer className="w-3.5 h-3.5" />
            Print / PDF
          </button>
        </div>
      </div>

      {summary && (
        <>
          {/* Summary KPIs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="text-xs text-slate-500">Total Spend</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums">{formatMoney(summary.totalSpent)}</div>
            </div>
            <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="text-xs text-slate-500">Average Transaction</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums">{formatMoney(summary.averageExpense)}</div>
            </div>
            <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="text-xs text-slate-500">MoM Comparison</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums">{summary.momChangePercent}%</div>
            </div>
            <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="text-xs text-slate-500">Next Period Forecast (SMA)</div>
              <div className="mt-1 text-2xl font-bold font-mono tabular-nums">{formatMoney(summary.forecastNextPeriod)}</div>
            </div>
          </div>

          {/* Time Series Chart */}
          <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <h3 className="text-base font-semibold mb-3">Spend Over Time & Trend Projection</h3>
            <SpendTimeSeriesChart data={summary.timeSeries} currency={summary.currency} />
          </div>

          {/* Multi-Dimensional Breakdowns (Click any row to drill down) */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {/* By Category */}
            <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-semibold mb-3">By Category (Click to Drill Down)</h3>
              <div className="space-y-2.5">
                {summary.byCategory.map((c) => {
                  const pct = summary.totalSpent > 0 ? Math.round((c.total / summary.totalSpent) * 100) : 0;
                  return (
                    <button
                      key={c.name}
                      type="button"
                      onClick={() =>
                        c.categoryId && openDrilldown(`Category: ${c.name}`, { categoryId: c.categoryId })
                      }
                      className="w-full text-left group"
                    >
                      <div className="flex justify-between text-xs mb-1">
                        <span className="group-hover:text-blue-600 font-medium">{c.name}</span>
                        <span className="font-mono tabular-nums">{formatMoney(c.total)} ({pct}%)</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800">
                        <div className="h-full rounded-full bg-slate-800 dark:bg-slate-300" style={{ width: `${pct}%` }} />
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* By Vendor */}
            <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-semibold mb-3">Top Vendors (Click to Drill Down)</h3>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {summary.byVendor.map((v) => (
                  <button
                    key={v.vendor}
                    type="button"
                    onClick={() => openDrilldown(`Vendor: ${v.vendor}`, { vendor: v.vendor })}
                    className="w-full py-2 flex justify-between text-xs hover:text-blue-600 text-left"
                  >
                    <span className="truncate pr-2">{v.vendor} · {v.count}x</span>
                    <span className="font-mono tabular-nums font-semibold shrink-0">{formatMoney(v.total)}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Payment Method & Source */}
            <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-5">
              <div>
                <h3 className="text-sm font-semibold mb-2">By Payment Method</h3>
                <div className="space-y-1.5">
                  {summary.byPaymentMethod.map((pm) => (
                    <div key={pm.paymentMethod} className="flex justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-300">{pm.paymentMethod}</span>
                      <span className="font-mono tabular-nums font-medium">{formatMoney(pm.total)}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
                <h3 className="text-sm font-semibold mb-2">Invoice AI vs Manual Entry</h3>
                <div className="space-y-1.5">
                  {summary.bySource.map((src) => (
                    <div key={src.source} className="flex justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-300">{src.source} ({src.count})</span>
                      <span className="font-mono tabular-nums font-medium">{formatMoney(src.total)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Top Items & Tags */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-semibold mb-3">Top Items Ranked by Spend</h3>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {summary.topItems.map((it) => (
                  <div key={it.name} className="py-2 flex justify-between text-xs">
                    <span>{it.name} · {it.quantity} units</span>
                    <span className="font-mono tabular-nums font-semibold">{formatMoney(it.total)}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-semibold mb-3">By Tag (Click to Drill Down)</h3>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {summary.byTag.map((tg) => (
                  <button
                    key={tg.tag}
                    type="button"
                    onClick={() => openDrilldown(`Tag: #${tg.tag}`, { tag: tg.tag })}
                    className="w-full py-2 flex justify-between text-xs hover:text-blue-600 text-left"
                  >
                    <span>#{tg.tag} · {tg.count} entries</span>
                    <span className="font-mono tabular-nums font-semibold">{formatMoney(tg.total)}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </>
      )}

      {/* Drill-down Drawer */}
      {drillTitle && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40 no-print">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 h-full p-6 overflow-y-auto border-l border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-base font-semibold">{drillTitle}</h3>
              <button type="button" onClick={() => setDrillTitle(null)} className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
              {drillExpenses.map((ex) => (
                <div key={ex.id} className="py-3 flex justify-between text-sm">
                  <div>
                    <div className="font-medium">{ex.description}</div>
                    <div className="text-xs text-slate-500">
                      {ex.expenseDate.slice(0, 10)} · {ex.vendor || 'Direct'} · {ex.paymentMethod}
                    </div>
                  </div>
                  <div className="font-mono tabular-nums font-semibold">{formatMoney(ex.totalAmount, ex.currency)}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

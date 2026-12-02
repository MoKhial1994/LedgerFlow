import React, { useMemo, useState } from 'react';
import { Calendar, Plus, RefreshCw, Search, Trash2 } from 'lucide-react';
import { MonthlyCalendarHeatmap, formatMoney } from './Charts.tsx';
import { api } from '../lib/apiClient.ts';
import type {
  Budget,
  BudgetPeriod,
  Category,
  Expense,
  RecurrenceFrequency,
  RecurringRule,
  TrackedEntity,
} from '../types.ts';

interface LedgerViewProps {
  workspaceId: string;
  expenses: Expense[];
  entities: TrackedEntity[];
  categories: Category[];
  budgets: Budget[];
  recurringRules: RecurringRule[];
  dailyHeatmap: Array<{ date: string; total: number; count: number }>;
  initialEntityFilter?: string;
  canEdit: boolean;
  onQuickAdd: () => void;
  onDeleteExpense: (expenseId: string) => Promise<void>;
  onRefreshAll: () => Promise<void>;
}

export function LedgerView({
  workspaceId,
  expenses,
  entities,
  categories,
  budgets,
  recurringRules,
  dailyHeatmap,
  initialEntityFilter = '',
  canEdit,
  onQuickAdd,
  onDeleteExpense,
  onRefreshAll,
}: LedgerViewProps) {
  const [subTab, setSubTab] = useState<'ledger' | 'calendar' | 'recurring' | 'budgets'>('ledger');
  const [search, setSearch] = useState('');
  const [entityFilter, setEntityFilter] = useState(initialEntityFilter);
  const [categoryFilter, setCategoryFilter] = useState('');
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [onlyToday, setOnlyToday] = useState(false);

  // Recurring form
  const [recEntId, setRecEntId] = useState(entities[0]?.id ?? '');
  const [recDesc, setRecDesc] = useState('');
  const [recPrice, setRecPrice] = useState('');
  const [recFreq, setRecFreq] = useState<RecurrenceFrequency>('Monthly');
  const [recNextDate, setRecNextDate] = useState(() => new Date().toISOString().slice(0, 10));

  // Budget form
  const [bdgEntId, setBdgEntId] = useState(entities[0]?.id ?? '');
  const [bdgPeriod, setBdgPeriod] = useState<BudgetPeriod>('Monthly');
  const [bdgAmount, setBdgAmount] = useState('');

  const entMap = useMemo(() => new Map(entities.map((e) => [e.id, e])), [entities]);
  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c.name])), [categories]);
  const todayIso = new Date().toISOString().slice(0, 10);

  const filteredExpenses = useMemo(() => {
    return expenses.filter((e) => {
      if (entityFilter && e.entityId !== entityFilter) return false;
      if (categoryFilter && e.categoryId !== categoryFilter) return false;
      if (selectedDay && e.expenseDate.slice(0, 10) !== selectedDay) return false;
      if (onlyToday && e.expenseDate.slice(0, 10) !== todayIso) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        const hit =
          e.description.toLowerCase().includes(q) ||
          (e.vendor ?? '').toLowerCase().includes(q) ||
          e.tags.some((t) => t.toLowerCase().includes(q));
        if (!hit) return false;
      }
      return true;
    });
  }, [expenses, entityFilter, categoryFilter, selectedDay, onlyToday, todayIso, search]);

  const filteredTotal = filteredExpenses.reduce((s, e) => s + e.totalAmount, 0);

  async function handleCreateRecurring(e: React.FormEvent) {
    e.preventDefault();
    if (!recEntId || !recDesc.trim()) return;
    await api.createRecurringRule(workspaceId, {
      entityId: recEntId,
      description: recDesc.trim(),
      quantity: 1,
      unitPrice: Number(recPrice) || 0,
      frequency: recFreq,
      nextRunDate: recNextDate,
    });
    setRecDesc('');
    setRecPrice('');
    await onRefreshAll();
  }

  async function handleRunDueRecurring() {
    await api.processRecurring(workspaceId, true);
    await onRefreshAll();
  }

  async function handleCreateBudget(e: React.FormEvent) {
    e.preventDefault();
    if (!bdgEntId || Number(bdgAmount) <= 0) return;
    await api.createBudget(workspaceId, {
      entityId: bdgEntId,
      period: bdgPeriod,
      amount: Number(bdgAmount),
      alertThresholdPercent: 80,
    });
    setBdgAmount('');
    await onRefreshAll();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
          {(['ledger', 'calendar', 'recurring', 'budgets'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setSubTab(tab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize whitespace-nowrap shrink-0 transition-colors ${
                subTab === tab
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              {tab === 'ledger' ? 'Expense Ledger' : tab === 'calendar' ? 'Monthly Heatmap' : tab}
            </button>
          ))}
        </div>

        {canEdit && (
          <button
            type="button"
            onClick={onQuickAdd}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Add Expense
          </button>
        )}
      </div>

      {subTab === 'calendar' && (
        <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <MonthlyCalendarHeatmap
            dailyTotals={dailyHeatmap}
            selectedDate={selectedDay}
            onSelectDate={(d) => {
              setSelectedDay(d);
            }}
          />
        </div>
      )}

      {(subTab === 'ledger' || subTab === 'calendar') && (
        <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
            <div className="md:col-span-2 relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search description, vendor, or tag..."
                className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <select
              value={entityFilter}
              onChange={(e) => setEntityFilter(e.target.value)}
              className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="">All Entities</option>
              {entities.map((ent) => (
                <option key={ent.id} value={ent.id}>
                  {ent.name}
                </option>
              ))}
            </select>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="">All Categories</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setOnlyToday((v) => !v)}
              className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border whitespace-nowrap shrink-0 ${
                onlyToday
                  ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
              }`}
            >
              <Calendar className="w-3.5 h-3.5" />
              Today Only
            </button>
          </div>

          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>
              Showing {filteredExpenses.length} entries{selectedDay ? ` on ${selectedDay}` : ''}
            </span>
            <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
              Filtered Sum: {formatMoney(filteredTotal)}
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-xs text-slate-500">
                  <th className="pb-2.5 font-medium">Description & Meta</th>
                  <th className="pb-2.5 font-medium">Entity / Category</th>
                  <th className="pb-2.5 font-medium">Date</th>
                  <th className="pb-2.5 font-medium text-right">Qty × Unit</th>
                  <th className="pb-2.5 font-medium text-right">Total</th>
                  {canEdit && <th className="pb-2.5 font-medium text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredExpenses.map((exp) => {
                  const ent = entMap.get(exp.entityId);
                  const cat = exp.categoryId ? catMap.get(exp.categoryId) : null;
                  return (
                    <tr key={exp.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 pr-3">
                        <div className="font-medium text-slate-900 dark:text-slate-100">{exp.description}</div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {exp.vendor || 'Direct'} · {exp.paymentMethod} · {exp.source}
                          {exp.tags.length > 0 ? ` · #${exp.tags.join(' #')}` : ''}
                          {exp.syncStatus === 'Pending' ? ' · Offline Queue' : ''}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 text-xs text-slate-600 dark:text-slate-300">
                        {ent?.name ?? 'Entity'}
                        {cat ? ` · ${cat}` : ''}
                      </td>
                      <td className="py-2.5 pr-3 text-xs font-mono tabular-nums text-slate-500">
                        {exp.expenseDate.slice(0, 10)}
                      </td>
                      <td className="py-2.5 pr-3 text-right text-xs font-mono tabular-nums text-slate-500">
                        {exp.quantity} × ${exp.unitPrice.toFixed(2)}
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                        {formatMoney(exp.totalAmount, exp.currency)}
                      </td>
                      {canEdit && (
                        <td className="py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => onDeleteExpense(exp.id)}
                            aria-label="Move to trash"
                            className="p-1.5 text-slate-400 hover:text-red-600 rounded"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === 'recurring' && (
        <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">Recurring Expense Schedules</h3>
              <p className="text-xs text-slate-500">Rent, subscriptions, insurance, and scheduled fuel refills.</p>
            </div>
            {canEdit && (
              <button
                type="button"
                onClick={handleRunDueRecurring}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Generate Entries Now
              </button>
            )}
          </div>

          {canEdit && (
            <form onSubmit={handleCreateRecurring} className="grid grid-cols-1 md:grid-cols-6 gap-2 items-end">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Entity</label>
                <select
                  value={recEntId}
                  onChange={(e) => setRecEntId(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {entities.map((ent) => (
                    <option key={ent.id} value={ent.id}>
                      {ent.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-2">
                <label className="block text-[11px] text-slate-500 mb-1">Description</label>
                <input
                  type="text"
                  required
                  value={recDesc}
                  onChange={(e) => setRecDesc(e.target.value)}
                  placeholder="e.g., Fiber Internet, Tractor Lease"
                  className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Amount</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={recPrice}
                  onChange={(e) => setRecPrice(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Frequency</label>
                <select
                  value={recFreq}
                  onChange={(e) => setRecFreq(e.target.value as RecurrenceFrequency)}
                  className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="Daily">Daily</option>
                  <option value="Weekly">Weekly</option>
                  <option value="Monthly">Monthly</option>
                  <option value="Yearly">Yearly</option>
                </select>
              </div>
              <button
                type="submit"
                className="px-3 py-1.5 text-xs font-medium rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 whitespace-nowrap shrink-0"
              >
                Add Schedule
              </button>
            </form>
          )}

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {recurringRules.map((rule) => (
              <div key={rule.id} className="py-3 flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100">{rule.description}</div>
                  <div className="text-xs text-slate-500">
                    {entMap.get(rule.entityId)?.name ?? 'Entity'} · {rule.frequency} · Next run: {rule.nextRunDate}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-mono tabular-nums text-sm font-semibold">{formatMoney(rule.unitPrice, rule.currency)}</span>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={async () => {
                        await api.deleteRecurringRule(workspaceId, rule.id);
                        await onRefreshAll();
                      }}
                      className="p-1 text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {subTab === 'budgets' && (
        <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-5">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">Entity Budgets & Alert Thresholds</h3>
            <p className="text-xs text-slate-500">Track spending caps per entity across Daily, Weekly, Monthly, or Yearly windows.</p>
          </div>

          {canEdit && (
            <form onSubmit={handleCreateBudget} className="grid grid-cols-1 md:grid-cols-4 gap-2 items-end">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Entity</label>
                <select
                  value={bdgEntId}
                  onChange={(e) => setBdgEntId(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {entities.map((ent) => (
                    <option key={ent.id} value={ent.id}>
                      {ent.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Period</label>
                <select
                  value={bdgPeriod}
                  onChange={(e) => setBdgPeriod(e.target.value as BudgetPeriod)}
                  className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="Daily">Daily</option>
                  <option value="Weekly">Weekly</option>
                  <option value="Monthly">Monthly</option>
                  <option value="Yearly">Yearly</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Cap Amount</label>
                <input
                  type="number"
                  step="1"
                  required
                  value={bdgAmount}
                  onChange={(e) => setBdgAmount(e.target.value)}
                  placeholder="500"
                  className="w-full px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <button
                type="submit"
                className="px-3 py-1.5 text-xs font-medium rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 whitespace-nowrap shrink-0"
              >
                Set Budget
              </button>
            </form>
          )}

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {budgets.map((b) => (
              <div key={b.id} className="py-3 flex items-center justify-between">
                <div>
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {entMap.get(b.entityId)?.name ?? 'Entity'} · {b.period}
                  </div>
                  <div className="text-xs text-slate-500">Alert at {b.alertThresholdPercent}% used</div>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-mono tabular-nums text-sm font-semibold">{formatMoney(b.amount)}</span>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={async () => {
                        await api.deleteBudget(workspaceId, b.id);
                        await onRefreshAll();
                      }}
                      className="p-1 text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

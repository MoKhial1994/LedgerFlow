import React, { useState } from 'react';
import { X } from 'lucide-react';
import { api } from '../lib/apiClient.ts';
import type { EntityTemplate, EntityTemplateType } from '../types.ts';

interface OnboardingModalProps {
  open: boolean;
  workspaceId: string;
  templates: EntityTemplate[];
  onClose: () => void;
  onComplete: () => Promise<void>;
}

export function OnboardingModal({ open, workspaceId, templates, onClose, onComplete }: OnboardingModalProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [selectedType, setSelectedType] = useState<EntityTemplateType>('Car');
  const [entityName, setEntityName] = useState('My Vehicle');
  const [createdEntityId, setCreatedEntityId] = useState<string>('');
  const [firstExpenseDesc, setFirstExpenseDesc] = useState('Unleaded Fuel');
  const [firstExpensePrice, setFirstExpensePrice] = useState('45.00');
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const activeTemplate = templates.find((t) => t.type === selectedType);

  async function handleCreateEntityStep() {
    setBusy(true);
    try {
      const created = await api.createEntity(workspaceId, {
        name: entityName.trim() || selectedType,
        templateType: selectedType,
        icon: activeTemplate?.icon ?? 'layers',
        colorHex: activeTemplate?.colorHex ?? '#2563EB',
        currency: 'USD',
        seedTemplateItems: true,
      });
      setCreatedEntityId(created.id);
      const firstItem = activeTemplate?.defaultItems[0];
      if (firstItem) {
        setFirstExpenseDesc(firstItem.name);
        setFirstExpensePrice(String(firstItem.defaultPrice));
      }
      setStep(2);
    } finally {
      setBusy(false);
    }
  }

  async function handleLogFirstExpense() {
    if (!createdEntityId) return;
    setBusy(true);
    try {
      await api.createExpense(workspaceId, createdEntityId, {
        clientGeneratedId: crypto.randomUUID(),
        description: firstExpenseDesc.trim() || 'Initial Expense',
        quantity: 1,
        unitPrice: Number(firstExpensePrice) || 0,
        currency: 'USD',
        expenseDate: new Date().toISOString(),
        paymentMethod: 'Card',
      });
      await onComplete();
      setStep(1);
      onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
      <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-base font-semibold">Workspace Setup Wizard</h2>
            <p className="text-xs text-slate-500">Step {step} of 3</p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>

        {step === 1 && (
          <div className="space-y-4">
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Choose an entity template to track (Car, Food, Farm, Home, or Custom).
            </p>
            <div className="grid grid-cols-2 gap-2">
              {templates.slice(0, 6).map((tpl) => (
                <button
                  key={tpl.type}
                  type="button"
                  onClick={() => {
                    setSelectedType(tpl.type);
                    setEntityName(tpl.label);
                  }}
                  className={`p-3 text-left rounded-lg border text-xs ${
                    selectedType === tpl.type
                      ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="font-semibold">{tpl.label}</div>
                  <div className="opacity-75 mt-0.5">{tpl.defaultItems.length} catalog items</div>
                </button>
              ))}
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-500 mb-1">Entity Name</label>
              <input
                type="text"
                value={entityName}
                onChange={(e) => setEntityName(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                disabled={busy}
                onClick={handleCreateEntityStep}
                className="px-4 py-2 text-sm font-medium rounded-lg bg-blue-600 text-white"
              >
                {busy ? 'Creating...' : 'Create Entity & Catalog'}
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-4">
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Starter catalog items seeded for <span className="font-semibold">{entityName}</span>:
            </p>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg px-3">
              {(activeTemplate?.defaultItems ?? []).map((it) => (
                <div key={it.sku} className="py-2 flex justify-between text-xs">
                  <span>{it.name} ({it.unit})</span>
                  <span className="font-mono">${it.defaultPrice.toFixed(2)}</span>
                </div>
              ))}
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setStep(3)}
                className="px-4 py-2 text-sm font-medium rounded-lg bg-blue-600 text-white"
              >
                Continue to First Expense
              </button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-4">
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Log your first expense for <span className="font-semibold">{entityName}</span>:
            </p>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-500 mb-1">Description</label>
                <input
                  type="text"
                  value={firstExpenseDesc}
                  onChange={(e) => setFirstExpenseDesc(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">Amount (USD)</label>
                <input
                  type="number"
                  step="0.01"
                  value={firstExpensePrice}
                  onChange={(e) => setFirstExpensePrice(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                disabled={busy}
                onClick={handleLogFirstExpense}
                className="px-4 py-2 text-sm font-medium rounded-lg bg-emerald-600 text-white"
              >
                {busy ? 'Saving...' : 'Finish Setup'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

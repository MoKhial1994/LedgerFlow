import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { api } from '../lib/apiClient.ts';
import type { Category, EntityItem, TrackedEntity } from '../types.ts';

interface QuickAddModalProps {
  open: boolean;
  workspaceId: string;
  entities: TrackedEntity[];
  categories: Category[];
  defaultEntityId?: string;
  onClose: () => void;
  onSave: (entityId: string, payload: {
    itemId: string | null;
    categoryId: string | null;
    description: string;
    quantity: number;
    unitPrice: number;
    discountAmount: number;
    taxAmount: number;
    currency: string;
    expenseDate: string;
    paymentMethod: string;
    vendor: string | null;
    tags: string[];
    notes: string | null;
  }) => Promise<void>;
}

export function QuickAddModal({
  open,
  workspaceId,
  entities,
  categories,
  defaultEntityId,
  onClose,
  onSave,
}: QuickAddModalProps) {
  const [entityId, setEntityId] = useState(defaultEntityId || entities[0]?.id || '');
  const [catalogItems, setCatalogItems] = useState<EntityItem[]>([]);
  const [itemId, setItemId] = useState<string>('');
  const [categoryId, setCategoryId] = useState<string>('');
  const [description, setDescription] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [unitPrice, setUnitPrice] = useState('');
  const [discountAmount, setDiscountAmount] = useState('0');
  const [taxAmount, setTaxAmount] = useState('0');
  const [paymentMethod, setPaymentMethod] = useState('Card');
  const [vendor, setVendor] = useState('');
  const [tagsRaw, setTagsRaw] = useState('');
  const [expenseDate, setExpenseDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const targetId = defaultEntityId || entities[0]?.id || '';
    setEntityId(targetId);
    setError(null);
  }, [open, defaultEntityId, entities]);

  useEffect(() => {
    if (!open || !entityId) return;
    api
      .getEntityItems(workspaceId, entityId)
      .then((items) => setCatalogItems(items))
      .catch(() => setCatalogItems([]));
  }, [open, workspaceId, entityId]);

  if (!open) return null;

  const selectedEntity = entities.find((e) => e.id === entityId);
  const computedTotal = Math.max(
    0,
    (Number(quantity) || 0) * (Number(unitPrice) || 0) - (Number(discountAmount) || 0) + (Number(taxAmount) || 0)
  );

  function handleSelectCatalogItem(selectedId: string) {
    setItemId(selectedId);
    const found = catalogItems.find((i) => i.id === selectedId);
    if (found) {
      setDescription(found.name);
      setUnitPrice(String(found.defaultPrice));
      setCategoryId(found.categoryId || '');
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!entityId || !description.trim()) {
      setError('Select an entity and enter a description.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave(entityId, {
        itemId: itemId || null,
        categoryId: categoryId || null,
        description: description.trim(),
        quantity: Number(quantity) || 1,
        unitPrice: Number(unitPrice) || 0,
        discountAmount: Number(discountAmount) || 0,
        taxAmount: Number(taxAmount) || 0,
        currency: selectedEntity?.currency || 'USD',
        expenseDate: new Date(`${expenseDate}T12:00:00Z`).toISOString(),
        paymentMethod,
        vendor: vendor.trim() || null,
        tags: tagsRaw
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        notes: notes.trim() || null,
      });
      setDescription('');
      setItemId('');
      setUnitPrice('');
      setVendor('');
      setTagsRaw('');
      setNotes('');
      onClose();
    } catch (err: any) {
      setError(err?.message ?? 'Failed to save expense.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-slate-950/50 p-0 md:p-4">
      <div className="w-full max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-2xl md:rounded-xl p-6 max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Quick Add Expense</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {/* Step 1: Pick Entity */}
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              1. Tracked Entity
            </label>
            <div className="flex flex-wrap gap-2">
              {entities.map((ent) => (
                <button
                  key={ent.id}
                  type="button"
                  onClick={() => {
                    setEntityId(ent.id);
                    setItemId('');
                  }}
                  className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                    entityId === ent.id
                      ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-slate-400'
                  }`}
                >
                  {ent.name}
                </button>
              ))}
            </div>
          </div>

          {/* Step 2: Pick Catalog Item (Optional Auto-fill) */}
          {catalogItems.length > 0 && (
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                2. Catalog Item (Optional Auto-fill)
              </label>
              <div className="flex flex-wrap gap-1.5">
                {catalogItems.map((it) => (
                  <button
                    key={it.id}
                    type="button"
                    onClick={() => handleSelectCatalogItem(it.id)}
                    className={`px-2.5 py-1.5 text-xs rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                      itemId === it.id
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {it.name} · ${it.defaultPrice}/{it.unit}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Description
              </label>
              <input
                type="text"
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="e.g., Unleaded Fuel, Organic Produce..."
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Quantity
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Unit Price ({selectedEntity?.currency || 'USD'})
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={unitPrice}
                onChange={(e) => setUnitPrice(e.target.value)}
                placeholder="0.00"
                className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Discount
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={discountAmount}
                onChange={(e) => setDiscountAmount(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Tax
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={taxAmount}
                onChange={(e) => setTaxAmount(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Date
              </label>
              <input
                type="date"
                value={expenseDate}
                onChange={(e) => setExpenseDate(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Category
              </label>
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="">Uncategorized</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Payment Method
              </label>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="Card">Card</option>
                <option value="Cash">Cash</option>
                <option value="Mobile Pay">Mobile Pay</option>
                <option value="Bank Transfer">Bank Transfer</option>
                <option value="Auto-Debit">Auto-Debit</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Vendor
              </label>
              <input
                type="text"
                value={vendor}
                onChange={(e) => setVendor(e.target.value)}
                placeholder="Merchant or supplier"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Tags (comma-separated)
              </label>
              <input
                type="text"
                value={tagsRaw}
                onChange={(e) => setTagsRaw(e.target.value)}
                placeholder="fuel, commute, reimbursable"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>

          <div className="flex items-center justify-between pt-4 border-t border-slate-200 dark:border-slate-800">
            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">Calculated Total</div>
              <div className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                ${computedTotal.toFixed(2)}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 whitespace-nowrap shrink-0"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 text-sm font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {saving ? 'Saving...' : 'Save Expense'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

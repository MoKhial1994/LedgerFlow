import React, { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { api } from '../lib/apiClient.ts';
import type { Category, EntityItem, EntityTemplate, EntityTemplateType, TrackedEntity } from '../types.ts';

interface EntitiesViewProps {
  workspaceId: string;
  entities: TrackedEntity[];
  templates: EntityTemplate[];
  categories: Category[];
  canEdit: boolean;
  onRefresh: () => Promise<void>;
  onQuickAddForEntity: (entityId: string) => void;
}

export function EntitiesView({
  workspaceId,
  entities,
  templates,
  categories,
  canEdit,
  onRefresh,
  onQuickAddForEntity,
}: EntitiesViewProps) {
  const [selectedEntityId, setSelectedEntityId] = useState<string>(entities[0]?.id ?? '');
  const [items, setItems] = useState<EntityItem[]>([]);
  const [showCreateEntity, setShowCreateEntity] = useState(false);

  // Create Entity Form
  const [newName, setNewName] = useState('');
  const [templateType, setTemplateType] = useState<EntityTemplateType>('Car');
  const [customLabel, setCustomLabel] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [seedItems, setSeedItems] = useState(true);

  // Create Item Form
  const [itemName, setItemName] = useState('');
  const [itemUnit, setItemUnit] = useState('unit');
  const [itemPrice, setItemPrice] = useState('');
  const [itemSku, setItemSku] = useState('');
  const [itemCatId, setItemCatId] = useState('');

  useEffect(() => {
    if (!selectedEntityId && entities[0]) setSelectedEntityId(entities[0].id);
  }, [entities, selectedEntityId]);

  useEffect(() => {
    if (!selectedEntityId) return;
    api.getEntityItems(workspaceId, selectedEntityId).then(setItems).catch(() => setItems([]));
  }, [workspaceId, selectedEntityId]);

  const activeEntity = entities.find((e) => e.id === selectedEntityId) ?? null;
  const catMap = new Map(categories.map((c) => [c.id, c.name]));

  async function handleCreateEntity(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    const tpl = templates.find((t) => t.type === templateType);
    const created = await api.createEntity(workspaceId, {
      name: newName.trim(),
      templateType,
      customTypeLabel: templateType === 'Custom' ? customLabel.trim() : '',
      icon: tpl?.icon ?? 'layers',
      colorHex: tpl?.colorHex ?? '#2563EB',
      currency,
      seedTemplateItems: seedItems,
    });
    setNewName('');
    setCustomLabel('');
    setShowCreateEntity(false);
    await onRefresh();
    setSelectedEntityId(created.id);
  }

  async function handleAddItem(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedEntityId || !itemName.trim()) return;
    await api.createEntityItem(workspaceId, selectedEntityId, {
      name: itemName.trim(),
      unit: itemUnit.trim() || 'unit',
      defaultPrice: Number(itemPrice) || 0,
      sku: itemSku.trim() || null,
      categoryId: itemCatId || null,
    });
    setItemName('');
    setItemPrice('');
    setItemSku('');
    const refreshed = await api.getEntityItems(workspaceId, selectedEntityId);
    setItems(refreshed);
  }

  async function handleDeleteItem(itemId: string) {
    await api.deleteEntityItem(workspaceId, itemId);
    setItems((prev) => prev.filter((i) => i.id !== itemId));
  }

  async function handleSoftDeleteEntity(id: string) {
    await api.deleteEntity(workspaceId, id);
    await onRefresh();
    setSelectedEntityId('');
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Tracked Entities & Item Catalogs</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Entity-agnostic contexts (Car, Food, Farm, or custom types) with reusable price catalogs.
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => setShowCreateEntity((v) => !v)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            New Entity
          </button>
        )}
      </div>

      {showCreateEntity && (
        <form
          onSubmit={handleCreateEntity}
          className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4"
        >
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Template Type</label>
              <select
                value={templateType}
                onChange={(e) => setTemplateType(e.target.value as EntityTemplateType)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {templates.map((tpl) => (
                  <option key={tpl.type} value={tpl.type}>
                    {tpl.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Entity Name</label>
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g., Delivery Van #2, Greenhouse"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            {templateType === 'Custom' && (
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Custom Type Label</label>
                <input
                  type="text"
                  value={customLabel}
                  onChange={(e) => setCustomLabel(e.target.value)}
                  placeholder="e.g., Boat, Studio, Pet"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Currency</label>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="USD">USD</option>
                <option value="EUR">EUR</option>
                <option value="GBP">GBP</option>
                <option value="AED">AED</option>
                <option value="SAR">SAR</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <input type="checkbox" checked={seedItems} onChange={(e) => setSeedItems(e.target.checked)} />
              Pre-populate default starter catalog items for this template
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowCreateEntity(false)}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 text-xs font-medium rounded-lg bg-blue-600 text-white"
              >
                Create Entity
              </button>
            </div>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Entities List */}
        <div className="space-y-2.5">
          {entities.map((ent) => {
            const active = ent.id === selectedEntityId;
            return (
              <div
                key={ent.id}
                onClick={() => setSelectedEntityId(ent.id)}
                className={`p-4 rounded-xl border cursor-pointer transition-colors ${
                  active
                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-400'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="font-semibold text-sm truncate">{ent.name}</div>
                  <span className="text-xs font-mono opacity-80 shrink-0">{ent.currency}</span>
                </div>
                <div className="mt-1 text-xs opacity-75">
                  {ent.customTypeLabel || ent.templateType} · Created {ent.createdAt.slice(0, 10)}
                </div>
              </div>
            );
          })}
        </div>

        {/* Selected Entity Catalog */}
        <div className="lg:col-span-2 p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          {!activeEntity ? (
            <div className="py-12 text-center text-sm text-slate-500">Select an entity to manage its item catalog.</div>
          ) : (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">{activeEntity.name} Catalog</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Type: {activeEntity.customTypeLabel || activeEntity.templateType} · {items.length} reusable items
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {canEdit && (
                    <>
                      <button
                        type="button"
                        onClick={() => onQuickAddForEntity(activeEntity.id)}
                        className="px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-600 text-white whitespace-nowrap shrink-0"
                      >
                        + Log Expense
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSoftDeleteEntity(activeEntity.id)}
                        className="px-3 py-1.5 text-xs font-medium rounded-lg border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 whitespace-nowrap shrink-0"
                      >
                        Move to Trash
                      </button>
                    </>
                  )}
                </div>
              </div>

              {canEdit && (
                <form onSubmit={handleAddItem} className="grid grid-cols-2 md:grid-cols-6 gap-2 items-end">
                  <div className="col-span-2">
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">Item Name</label>
                    <input
                      type="text"
                      required
                      value={itemName}
                      onChange={(e) => setItemName(e.target.value)}
                      placeholder="e.g., Brake Pads"
                      className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">Category</label>
                    <select
                      value={itemCatId}
                      onChange={(e) => setItemCatId(e.target.value)}
                      className="w-full px-2 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      <option value="">None</option>
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">Unit</label>
                    <input
                      type="text"
                      value={itemUnit}
                      onChange={(e) => setItemUnit(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">Default Price</label>
                    <input
                      type="number"
                      step="0.01"
                      value={itemPrice}
                      onChange={(e) => setItemPrice(e.target.value)}
                      placeholder="0.00"
                      className="w-full px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <button
                    type="submit"
                    className="px-3 py-1.5 text-xs font-medium rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 whitespace-nowrap shrink-0"
                  >
                    Add Item
                  </button>
                </form>
              )}

              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-xs text-slate-500">
                      <th className="pb-2 font-medium">Item</th>
                      <th className="pb-2 font-medium">Category</th>
                      <th className="pb-2 font-medium">Unit</th>
                      <th className="pb-2 font-medium text-right">Default Price</th>
                      {canEdit && <th className="pb-2 font-medium text-right">Action</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {items.map((it) => (
                      <tr key={it.id}>
                        <td className="py-2.5 font-medium text-slate-900 dark:text-slate-100">
                          {it.name}
                          {it.sku ? <span className="ml-2 text-xs font-mono text-slate-400">{it.sku}</span> : null}
                        </td>
                        <td className="py-2.5 text-xs text-slate-500">{it.categoryId ? catMap.get(it.categoryId) : '—'}</td>
                        <td className="py-2.5 text-xs text-slate-500">{it.unit}</td>
                        <td className="py-2.5 text-right font-mono tabular-nums">${it.defaultPrice.toFixed(2)}</td>
                        {canEdit && (
                          <td className="py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => handleDeleteItem(it.id)}
                              aria-label="Delete item"
                              className="p-1 text-slate-400 hover:text-red-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

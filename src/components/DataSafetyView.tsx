import React, { useEffect, useRef, useState } from 'react';
import { Download, RefreshCw, RotateCcw, ShieldCheck, Trash2, Upload } from 'lucide-react';
import { api } from '../lib/apiClient.ts';
import { localDb, type LocalMigrationRecord } from '../lib/localDb.ts';
import type {
  AuditLogEntry,
  Expense,
  IntegrityReport,
  SyncConflict,
  SyncOperation,
  WorkspaceRole,
} from '../types.ts';

interface DataSafetyViewProps {
  workspaceId: string;
  currentRole: WorkspaceRole;
  offlineSimulated: boolean;
  onToggleOffline: () => void;
  onSwitchRole: (role: WorkspaceRole) => Promise<void>;
  onFlushSync: () => Promise<void>;
  onSimulateAppUpdate: () => Promise<void>;
  onRefreshAll: () => Promise<void>;
}

export function DataSafetyView({
  workspaceId,
  currentRole,
  offlineSimulated,
  onToggleOffline,
  onSwitchRole,
  onFlushSync,
  onSimulateAppUpdate,
  onRefreshAll,
}: DataSafetyViewProps) {
  const [integrity, setIntegrity] = useState<IntegrityReport | null>(null);
  const [localMigrations, setLocalMigrations] = useState<LocalMigrationRecord[]>([]);
  const [pendingOps, setPendingOps] = useState<SyncOperation[]>([]);
  const [conflicts, setConflicts] = useState<SyncConflict[]>([]);
  const [trashExpenses, setTrashExpenses] = useState<Expense[]>([]);
  const [trashEntities, setTrashEntities] = useState<Array<{ id: string; name: string; templateType: string; deletedAt: string }>>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [feedback, setFeedback] = useState<string | null>(null);
  const importRef = useRef<HTMLInputElement>(null);

  async function loadSafetyState() {
    const [intRes, localInfo, ops, confs, trashRes, audits] = await Promise.all([
      api.getIntegrityReport().catch(() => null),
      localDb.ensureMigrated(),
      localDb.getPendingSyncOps(),
      localDb.getConflicts(),
      api.getTrash(workspaceId).catch(() => ({ expenses: [], entities: [] })),
      api.getAuditLogs(workspaceId).catch(() => []),
    ]);
    setIntegrity(intRes);
    setLocalMigrations(localInfo.history);
    setPendingOps(ops);
    setConflicts(confs);
    setTrashExpenses(trashRes.expenses);
    setTrashEntities(trashRes.entities);
    setAuditLogs(audits);
  }

  useEffect(() => {
    void loadSafetyState();
  }, [workspaceId]);

  async function handleExportBundle() {
    const bundle = await api.exportWorkspaceBundle(workspaceId);
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ledgerflow_backup_${workspaceId}_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setFeedback('Exported full workspace portability bundle (JSON).');
  }

  async function handleImportBundle(file: File | null) {
    if (!file) return;
    const text = await file.text();
    const json = JSON.parse(text);
    const res = await api.importWorkspaceBundle(workspaceId, json);
    setFeedback(`Imported ${res.importedEntities} entities and ${res.importedExpenses} expenses idempotently.`);
    await onRefreshAll();
    await loadSafetyState();
  }

  async function handleResolveConflict(conflict: SyncConflict, choice: 'mine' | 'server') {
    if (choice === 'mine') {
      const p = conflict.clientPayload as any;
      await api.updateExpense(workspaceId, conflict.aggregateId, {
        description: p.description,
        quantity: p.quantity,
        unitPrice: p.unitPrice,
      });
    }
    await localDb.resolveConflict(conflict.operationId);
    await loadSafetyState();
    await onRefreshAll();
  }

  return (
    <div className="space-y-6">
      {feedback && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-200">
          {feedback}
        </div>
      )}

      {/* Offline Sync & Safe App Update Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-semibold">Offline Sync Queue & Client Migrations</h3>
              <p className="text-xs text-slate-500">
                IndexedDB storage key pinned (`ledgerflow_client_db`) with forward-only local migrations.
              </p>
            </div>
            <button
              type="button"
              onClick={onToggleOffline}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg border whitespace-nowrap shrink-0 ${
                offlineSimulated
                  ? 'bg-amber-100 dark:bg-amber-950/60 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200'
                  : 'border-slate-200 dark:border-slate-700'
              }`}
            >
              {offlineSimulated ? 'Offline Mode Active' : 'Simulate Offline'}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-500">Pending Sync Ops</div>
              <div className="mt-1 text-lg font-mono font-bold tabular-nums">{pendingOps.length}</div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-500">Local Schema Version</div>
              <div className="mt-1 text-lg font-mono font-bold tabular-nums">
                v{localMigrations.at(-1)?.version ?? 3}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                await onFlushSync();
                await loadSafetyState();
                setFeedback('Sync queue flushed idempotently.');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Flush Sync Queue
            </button>
            <button
              type="button"
              onClick={async () => {
                await onSimulateAppUpdate();
                await loadSafetyState();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              Run Safe App Update Flow
            </button>
          </div>

          {conflicts.length > 0 && (
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <div className="text-xs font-semibold text-amber-600">Sync Conflicts Requiring Review ({conflicts.length})</div>
              {conflicts.map((c) => (
                <div key={c.operationId} className="p-3 rounded-lg border border-amber-200 dark:border-amber-800 text-xs space-y-2">
                  <div>Conflict on {c.aggregateType} ({c.aggregateId})</div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => handleResolveConflict(c, 'mine')}
                      className="px-2.5 py-1 rounded bg-blue-600 text-white"
                    >
                      Keep Mine
                    </button>
                    <button
                      type="button"
                      onClick={() => handleResolveConflict(c, 'server')}
                      className="px-2.5 py-1 rounded border border-slate-300"
                    >
                      Keep Server
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Server Schema Evolution, Integrity & Backups */}
        <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-semibold flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                Database Integrity & Backups
              </h3>
              <p className="text-xs text-slate-500">Forward-only migrations, FK checks, and pre-migration snapshots.</p>
            </div>
            <button
              type="button"
              onClick={async () => {
                await api.triggerBackupSnapshot();
                await loadSafetyState();
                setFeedback('Created verified database snapshot.');
              }}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              Create Snapshot
            </button>
          </div>

          {integrity && (
            <div className="grid grid-cols-3 gap-3 text-xs">
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500">DB Schema</div>
                <div className="mt-1 font-mono font-bold">v{integrity.schemaVersion} ({integrity.status})</div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500">Orphaned FKs</div>
                <div className="mt-1 font-mono font-bold tabular-nums">{integrity.orphanedForeignKeys}</div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500">Total Mismatches</div>
                <div className="mt-1 font-mono font-bold tabular-nums">{integrity.mismatchedTotals}</div>
              </div>
            </div>
          )}

          <div className="text-xs space-y-1">
            <div className="font-medium text-slate-700 dark:text-slate-300">Recent Backup Snapshots</div>
            {(integrity?.backupSnapshots ?? []).length === 0 ? (
              <div className="text-slate-500">No snapshots yet. Click Create Snapshot above.</div>
            ) : (
              integrity!.backupSnapshots.slice(0, 4).map((snap) => (
                <div key={snap.fileName} className="flex justify-between font-mono text-[11px] text-slate-500">
                  <span className="truncate pr-2">{snap.fileName}</span>
                  <span className="shrink-0">{Math.round(snap.sizeBytes / 1024)} KB</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* RBAC Role Switcher + Data Portability */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
          <h3 className="text-base font-semibold">Workspace RBAC Access Control</h3>
          <p className="text-xs text-slate-500">
            Test role-based enforcement across Owner, Member, and Viewer permissions.
          </p>
          <div className="flex items-center gap-2">
            {(['Owner', 'Member', 'Viewer'] as WorkspaceRole[]).map((role) => (
              <button
                key={role}
                type="button"
                onClick={async () => {
                  await onSwitchRole(role);
                  setFeedback(`Active workspace role switched to ${role}.`);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border whitespace-nowrap shrink-0 ${
                  currentRole === role
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'border-slate-200 dark:border-slate-700'
                }`}
              >
                {role}
              </button>
            ))}
          </div>
        </div>

        <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
          <h3 className="text-base font-semibold">Workspace Export & Import (Data Portability)</h3>
          <p className="text-xs text-slate-500">
            Export all entities, catalogs, expenses, budgets, and schedules as a portable JSON bundle (Owner required).
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={currentRole !== 'Owner'}
              onClick={handleExportBundle}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Export JSON Bundle
            </button>
            <input
              ref={importRef}
              type="file"
              accept="application/json"
              className="hidden"
              onChange={(e) => handleImportBundle(e.target.files?.[0] ?? null)}
            />
            <button
              type="button"
              disabled={currentRole !== 'Owner'}
              onClick={() => importRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
              Import JSON Bundle
            </button>
          </div>
        </div>
      </div>

      {/* Soft-Delete Trash & Restore */}
      <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold">Soft-Delete Trash & Recovery</h3>
            <p className="text-xs text-slate-500">Deleted entities and expenses remain recoverable before explicit Owner purge.</p>
          </div>
          {currentRole === 'Owner' && trashExpenses.length > 0 && (
            <button
              type="button"
              onClick={async () => {
                await api.purgeTrash(workspaceId);
                await loadSafetyState();
                setFeedback('Permanently purged soft-deleted expenses.');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-red-200 dark:border-red-900 text-red-600"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Purge Deleted Expenses
            </button>
          )}
        </div>

        {trashExpenses.length === 0 && trashEntities.length === 0 ? (
          <div className="text-xs text-slate-500">Trash is empty.</div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {trashEntities.map((ent) => (
              <div key={ent.id} className="py-2.5 flex items-center justify-between text-xs">
                <span>Entity: {ent.name} ({ent.templateType}) · Deleted {ent.deletedAt.slice(0, 10)}</span>
                <button
                  type="button"
                  onClick={async () => {
                    await api.restoreEntity(workspaceId, ent.id);
                    await onRefreshAll();
                    await loadSafetyState();
                  }}
                  className="inline-flex items-center gap-1 text-blue-600 hover:underline"
                >
                  <RotateCcw className="w-3 h-3" /> Restore
                </button>
              </div>
            ))}
            {trashExpenses.map((ex) => (
              <div key={ex.id} className="py-2.5 flex items-center justify-between text-xs">
                <span>
                  Expense: {ex.description} (${ex.totalAmount.toFixed(2)}) · Deleted {ex.deletedAt?.slice(0, 10)}
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    await api.restoreExpense(workspaceId, ex.id);
                    await onRefreshAll();
                    await loadSafetyState();
                  }}
                  className="inline-flex items-center gap-1 text-blue-600 hover:underline"
                >
                  <RotateCcw className="w-3 h-3" /> Restore
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Audit Log */}
      <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
        <h3 className="text-base font-semibold">Immutable Write Audit Log</h3>
        <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 text-xs">
          {auditLogs.slice(0, 20).map((log) => (
            <div key={log.id} className="py-2 flex items-center justify-between gap-4">
              <div>
                <span className="font-semibold">{log.action}</span> · {log.entityType} ({log.entityId})
              </div>
              <span className="font-mono text-slate-400 shrink-0">{log.timestamp.slice(0, 19).replace('T', ' ')}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

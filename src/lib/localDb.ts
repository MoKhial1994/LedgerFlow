import type { Expense, SyncConflict, SyncOperation, TrackedEntity } from '../types.ts';

const DB_NAME = 'ledgerflow_client_db'; // Pinned forever across app updates
const CURRENT_SCHEMA_VERSION = 3;

export interface LocalMigrationRecord {
  version: number;
  name: string;
  appliedAt: string;
}

function openRawDb(version: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, version);
    req.onupgradeneeded = (event) => {
      const db = req.result;
      const oldVersion = event.oldVersion;

      // Forward-only additive IndexedDB migrations (never deletes user stores)
      if (oldVersion < 1) {
        if (!db.objectStoreNames.contains('expenses')) {
          const exp = db.createObjectStore('expenses', { keyPath: 'id' });
          exp.createIndex('by_entity', 'entityId', { unique: false });
        }
        if (!db.objectStoreNames.contains('sync_queue')) {
          db.createObjectStore('sync_queue', { keyPath: 'operationId' });
        }
        if (!db.objectStoreNames.contains('local_meta')) {
          db.createObjectStore('local_meta', { keyPath: 'key' });
        }
      }

      if (oldVersion < 2) {
        if (!db.objectStoreNames.contains('entities')) {
          db.createObjectStore('entities', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('sync_conflicts')) {
          db.createObjectStore('sync_conflicts', { keyPath: 'operationId' });
        }
      }

      if (oldVersion < 3) {
        if (!db.objectStoreNames.contains('migration_history')) {
          db.createObjectStore('migration_history', { keyPath: 'version' });
        }
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function withStore<T>(
  storeName: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T> | void,
  version = CURRENT_SCHEMA_VERSION
): Promise<T> {
  const db = await openRawDb(version);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const req = fn(store);
    let result: any;
    if (req) {
      req.onsuccess = () => {
        result = req.result;
      };
    }
    tx.oncomplete = () => {
      db.close();
      resolve(result);
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export const localDb = {
  async ensureMigrated(): Promise<{ schemaVersion: number; history: LocalMigrationRecord[] }> {
    const db = await openRawDb(CURRENT_SCHEMA_VERSION);
    const version = db.version;
    db.close();

    const existing = await withStore<LocalMigrationRecord[]>('migration_history', 'readonly', (s) => s.getAll());
    const known = new Set((existing ?? []).map((m) => m.version));
    const names: Record<number, string> = {
      1: 'init_expenses_sync_queue_meta',
      2: 'add_entities_and_sync_conflicts',
      3: 'add_migration_history_audit',
    };
    for (let v = 1; v <= version; v++) {
      if (!known.has(v)) {
        await withStore('migration_history', 'readwrite', (s) =>
          s.put({ version: v, name: names[v] ?? `local_migration_v${v}`, appliedAt: new Date().toISOString() })
        );
      }
    }
    const updated = await withStore<LocalMigrationRecord[]>('migration_history', 'readonly', (s) => s.getAll());
    return { schemaVersion: version, history: updated ?? [] };
  },

  async getOrCreateDeviceId(): Promise<string> {
    const existing = await withStore<{ key: string; value: string } | undefined>('local_meta', 'readonly', (s) =>
      s.get('device_id')
    );
    if (existing?.value) return existing.value;
    const id = `dev_${crypto.randomUUID().slice(0, 12)}`;
    await withStore('local_meta', 'readwrite', (s) => s.put({ key: 'device_id', value: id }));
    return id;
  },

  async cacheEntities(entities: TrackedEntity[]): Promise<void> {
    const db = await openRawDb(CURRENT_SCHEMA_VERSION);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('entities', 'readwrite');
      const store = tx.objectStore('entities');
      for (const e of entities) store.put(e);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  },

  async getCachedEntities(): Promise<TrackedEntity[]> {
    return (await withStore<TrackedEntity[]>('entities', 'readonly', (s) => s.getAll())) ?? [];
  },

  async cacheExpenses(expenses: Expense[]): Promise<void> {
    const db = await openRawDb(CURRENT_SCHEMA_VERSION);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('expenses', 'readwrite');
      const store = tx.objectStore('expenses');
      for (const e of expenses) store.put(e);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  },

  async upsertLocalExpense(expense: Expense): Promise<void> {
    await withStore('expenses', 'readwrite', (s) => s.put(expense));
  },

  async getCachedExpenses(): Promise<Expense[]> {
    const rows = (await withStore<Expense[]>('expenses', 'readonly', (s) => s.getAll())) ?? [];
    return rows.filter((r) => !r.deletedAt).sort((a, b) => b.expenseDate.localeCompare(a.expenseDate));
  },

  async enqueueSyncOp(op: SyncOperation): Promise<void> {
    await withStore('sync_queue', 'readwrite', (s) => s.put(op));
  },

  async getPendingSyncOps(): Promise<SyncOperation[]> {
    const ops = (await withStore<SyncOperation[]>('sync_queue', 'readonly', (s) => s.getAll())) ?? [];
    return ops.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  },

  async removeSyncOps(operationIds: string[]): Promise<void> {
    if (operationIds.length === 0) return;
    const db = await openRawDb(CURRENT_SCHEMA_VERSION);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('sync_queue', 'readwrite');
      const store = tx.objectStore('sync_queue');
      for (const id of operationIds) store.delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  },

  async saveConflicts(conflicts: SyncConflict[]): Promise<void> {
    if (conflicts.length === 0) return;
    const db = await openRawDb(CURRENT_SCHEMA_VERSION);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('sync_conflicts', 'readwrite');
      const store = tx.objectStore('sync_conflicts');
      for (const c of conflicts) store.put(c);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  },

  async getConflicts(): Promise<SyncConflict[]> {
    return (await withStore<SyncConflict[]>('sync_conflicts', 'readonly', (s) => s.getAll())) ?? [];
  },

  async resolveConflict(operationId: string): Promise<void> {
    await withStore('sync_conflicts', 'readwrite', (s) => s.delete(operationId));
  },
};

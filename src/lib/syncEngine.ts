import { api } from './apiClient.ts';
import { localDb } from './localDb.ts';
import type { SyncOperation } from '../types.ts';

export async function flushSyncQueue(
  workspaceId: string,
  isOfflineSimulated: boolean
): Promise<{ flushed: number; remaining: number; conflictCount: number }> {
  if (isOfflineSimulated || !navigator.onLine) {
    const pending = await localDb.getPendingSyncOps();
    return { flushed: 0, remaining: pending.length, conflictCount: 0 };
  }

  const pending = await localDb.getPendingSyncOps();
  if (pending.length === 0) {
    return { flushed: 0, remaining: 0, conflictCount: 0 };
  }

  const deviceId = await localDb.getOrCreateDeviceId();
  let flushed = 0;
  let conflictCount = 0;

  // Batch FIFO processing
  for (let i = 0; i < pending.length; i += 25) {
    const batch: SyncOperation[] = pending.slice(i, i + 25);
    const res = await api.pushSync(workspaceId, deviceId, batch);

    if (res.appliedOperationIds.length > 0) {
      await localDb.removeSyncOps(res.appliedOperationIds);
      flushed += res.appliedOperationIds.length;
    }

    if (res.conflicts.length > 0) {
      await localDb.saveConflicts(res.conflicts);
      await localDb.removeSyncOps(res.conflicts.map((c) => c.operationId));
      conflictCount += res.conflicts.length;
    }
  }

  const remaining = (await localDb.getPendingSyncOps()).length;
  return { flushed, remaining, conflictCount };
}

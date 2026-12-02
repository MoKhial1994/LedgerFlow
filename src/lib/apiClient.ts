import type {
  AuditLogEntry,
  Budget,
  Category,
  EntityItem,
  EntityTemplate,
  Expense,
  IntegrityReport,
  Invoice,
  RecurringRule,
  ReportSummary,
  SyncConflict,
  SyncOperation,
  TrackedEntity,
  User,
  Workspace,
  WorkspaceRole,
} from '../types.ts';

const TOKEN_STORAGE_KEY = 'ledgerflow_auth_tokens';

interface StoredAuth {
  accessToken: string;
  refreshToken: string;
}

function getTokens(): StoredAuth | null {
  try {
    const raw = localStorage.getItem(TOKEN_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as StoredAuth) : null;
  } catch {
    return null;
  }
}

export function setTokens(tokens: StoredAuth | null): void {
  if (!tokens) localStorage.removeItem(TOKEN_STORAGE_KEY);
  else localStorage.setItem(TOKEN_STORAGE_KEY, JSON.stringify(tokens));
}

async function refreshAccessToken(): Promise<string | null> {
  const tokens = getTokens();
  if (!tokens?.refreshToken) return null;
  const res = await fetch('/api/v1/auth/refresh', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken: tokens.refreshToken }),
  });
  if (!res.ok) {
    setTokens(null);
    return null;
  }
  const data = (await res.json()) as StoredAuth;
  setTokens(data);
  return data.accessToken;
}

async function apiFetch<T>(url: string, init: RequestInit = {}, retry = true): Promise<T> {
  const tokens = getTokens();
  const headers = new Headers(init.headers ?? {});
  if (tokens?.accessToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${tokens.accessToken}`);
  }
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, { ...init, headers });
  if (res.status === 401 && retry) {
    const newAccess = await refreshAccessToken();
    if (newAccess) {
      headers.set('Authorization', `Bearer ${newAccess}`);
      return apiFetch<T>(url, { ...init, headers }, false);
    }
  }

  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const errBody = await res.json();
      detail = errBody.detail || errBody.title || detail;
    } catch {
      // ignore
    }
    throw new Error(detail);
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const api = {
  async demoAuth(): Promise<{ user: User; workspaces: Workspace[] }> {
    const data = await apiFetch<{ user: User; workspaces: Workspace[]; accessToken: string; refreshToken: string }>(
      '/api/v1/auth/demo',
      { method: 'POST' },
      false
    );
    setTokens({ accessToken: data.accessToken, refreshToken: data.refreshToken });
    return { user: data.user, workspaces: data.workspaces };
  },

  async login(email: string, password: string): Promise<{ user: User; workspaces: Workspace[] }> {
    const data = await apiFetch<{ user: User; workspaces: Workspace[]; accessToken: string; refreshToken: string }>(
      '/api/v1/auth/login',
      { method: 'POST', body: JSON.stringify({ email, password }) },
      false
    );
    setTokens({ accessToken: data.accessToken, refreshToken: data.refreshToken });
    return { user: data.user, workspaces: data.workspaces };
  },

  async register(name: string, email: string, password: string, preferredCurrency = 'USD'): Promise<{ user: User; workspaces: Workspace[] }> {
    const data = await apiFetch<{ user: User; workspaces: Workspace[]; accessToken: string; refreshToken: string }>(
      '/api/v1/auth/register',
      { method: 'POST', body: JSON.stringify({ name, email, password, preferredCurrency }) },
      false
    );
    setTokens({ accessToken: data.accessToken, refreshToken: data.refreshToken });
    return { user: data.user, workspaces: data.workspaces };
  },

  switchRole(wId: string, role: WorkspaceRole): Promise<{ role: WorkspaceRole }> {
    return apiFetch(`/api/v1/workspaces/${wId}/role-preview`, {
      method: 'POST',
      body: JSON.stringify({ role }),
    });
  },

  getTemplates(): Promise<EntityTemplate[]> {
    return apiFetch('/api/v1/templates');
  },

  getCategories(wId: string): Promise<Category[]> {
    return apiFetch(`/api/v1/workspaces/${wId}/categories`);
  },

  createCategory(wId: string, name: string): Promise<Category> {
    return apiFetch(`/api/v1/workspaces/${wId}/categories`, { method: 'POST', body: JSON.stringify({ name }) });
  },

  getEntities(wId: string): Promise<TrackedEntity[]> {
    return apiFetch(`/api/v1/workspaces/${wId}/entities`);
  },

  createEntity(wId: string, payload: Partial<TrackedEntity> & { seedTemplateItems?: boolean }): Promise<TrackedEntity> {
    return apiFetch(`/api/v1/workspaces/${wId}/entities`, { method: 'POST', body: JSON.stringify(payload) });
  },

  deleteEntity(wId: string, eId: string): Promise<void> {
    return apiFetch(`/api/v1/workspaces/${wId}/entities/${eId}`, { method: 'DELETE' });
  },

  restoreEntity(wId: string, eId: string): Promise<{ restored: boolean }> {
    return apiFetch(`/api/v1/workspaces/${wId}/entities/${eId}/restore`, { method: 'POST' });
  },

  getEntityItems(wId: string, eId: string): Promise<EntityItem[]> {
    return apiFetch(`/api/v1/workspaces/${wId}/entities/${eId}/items`);
  },

  createEntityItem(wId: string, eId: string, payload: Partial<EntityItem>): Promise<EntityItem> {
    return apiFetch(`/api/v1/workspaces/${wId}/entities/${eId}/items`, { method: 'POST', body: JSON.stringify(payload) });
  },

  deleteEntityItem(wId: string, itemId: string): Promise<void> {
    return apiFetch(`/api/v1/workspaces/${wId}/items/${itemId}`, { method: 'DELETE' });
  },

  getExpenses(wId: string, params: Record<string, string | undefined> = {}): Promise<{ items: Expense[]; totalCount: number }> {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v) qs.set(k, v);
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch(`/api/v1/workspaces/${wId}/expenses${suffix}`);
  },

  createExpense(wId: string, eId: string, payload: Record<string, unknown>): Promise<Expense> {
    return apiFetch(`/api/v1/workspaces/${wId}/entities/${eId}/expenses`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateExpense(wId: string, id: string, payload: Partial<Expense>): Promise<Expense> {
    return apiFetch(`/api/v1/workspaces/${wId}/expenses/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteExpense(wId: string, id: string): Promise<void> {
    return apiFetch(`/api/v1/workspaces/${wId}/expenses/${id}`, { method: 'DELETE' });
  },

  restoreExpense(wId: string, id: string): Promise<Expense> {
    return apiFetch(`/api/v1/workspaces/${wId}/expenses/${id}/restore`, { method: 'POST' });
  },

  getBudgets(wId: string): Promise<Budget[]> {
    return apiFetch(`/api/v1/workspaces/${wId}/budgets`);
  },

  createBudget(wId: string, payload: Partial<Budget>): Promise<Budget> {
    return apiFetch(`/api/v1/workspaces/${wId}/budgets`, { method: 'POST', body: JSON.stringify(payload) });
  },

  deleteBudget(wId: string, id: string): Promise<void> {
    return apiFetch(`/api/v1/workspaces/${wId}/budgets/${id}`, { method: 'DELETE' });
  },

  getRecurringRules(wId: string): Promise<RecurringRule[]> {
    return apiFetch(`/api/v1/workspaces/${wId}/recurring`);
  },

  createRecurringRule(wId: string, payload: Partial<RecurringRule>): Promise<RecurringRule> {
    return apiFetch(`/api/v1/workspaces/${wId}/recurring`, { method: 'POST', body: JSON.stringify(payload) });
  },

  processRecurring(wId: string, forceAll = false): Promise<{ generatedCount: number; generatedIds: string[] }> {
    return apiFetch(`/api/v1/workspaces/${wId}/recurring/process`, {
      method: 'POST',
      body: JSON.stringify({ forceAll }),
    });
  },

  deleteRecurringRule(wId: string, id: string): Promise<void> {
    return apiFetch(`/api/v1/workspaces/${wId}/recurring/${id}`, { method: 'DELETE' });
  },

  getInvoices(wId: string): Promise<Invoice[]> {
    return apiFetch(`/api/v1/workspaces/${wId}/invoices`);
  },

  getInvoice(wId: string, invoiceId: string): Promise<Invoice> {
    return apiFetch(`/api/v1/workspaces/${wId}/invoices/${invoiceId}`);
  },

  uploadInvoice(wId: string, eId: string, payload: { fileName: string; mimeType: string; fileDataUrl: string }): Promise<{ duplicate: boolean; invoice: Invoice }> {
    return apiFetch(`/api/v1/workspaces/${wId}/entities/${eId}/invoices`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  confirmInvoice(wId: string, invoiceId: string, payload: Record<string, unknown>): Promise<{ invoice: Invoice; createdExpenses: Expense[] }> {
    return apiFetch(`/api/v1/workspaces/${wId}/invoices/${invoiceId}/confirm`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getReportSummary(wId: string, params: Record<string, string | undefined> = {}): Promise<ReportSummary> {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v) qs.set(k, v);
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch(`/api/v1/workspaces/${wId}/reports/summary${suffix}`);
  },

  async downloadExport(wId: string, format: 'csv' | 'xlsx'): Promise<void> {
    const tokens = getTokens();
    const res = await fetch(`/api/v1/workspaces/${wId}/reports/export?format=${format}`, {
      headers: tokens?.accessToken ? { Authorization: `Bearer ${tokens.accessToken}` } : {},
    });
    if (!res.ok) throw new Error('Export download failed.');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ledgerflow_report.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  },

  pushSync(wId: string, deviceId: string, operations: SyncOperation[]): Promise<{
    appliedOperationIds: string[];
    conflicts: SyncConflict[];
    serverTimestamp: string;
  }> {
    return apiFetch(`/api/v1/workspaces/${wId}/sync/push`, {
      method: 'POST',
      body: JSON.stringify({ deviceId, operations }),
    });
  },

  getTrash(wId: string): Promise<{ expenses: Expense[]; entities: Array<{ id: string; name: string; templateType: string; deletedAt: string }> }> {
    return apiFetch(`/api/v1/workspaces/${wId}/trash`);
  },

  purgeTrash(wId: string): Promise<{ purgedExpenses: number }> {
    return apiFetch(`/api/v1/workspaces/${wId}/trash/purge`, { method: 'DELETE' });
  },

  exportWorkspaceBundle(wId: string): Promise<Record<string, unknown>> {
    return apiFetch(`/api/v1/workspaces/${wId}/data/export-bundle`);
  },

  importWorkspaceBundle(wId: string, bundle: unknown): Promise<{ importedEntities: number; importedExpenses: number }> {
    return apiFetch(`/api/v1/workspaces/${wId}/data/import-bundle`, {
      method: 'POST',
      body: JSON.stringify(bundle),
    });
  },

  getAuditLogs(wId: string): Promise<AuditLogEntry[]> {
    return apiFetch(`/api/v1/workspaces/${wId}/audit-logs`);
  },

  getIntegrityReport(): Promise<IntegrityReport> {
    return apiFetch('/api/v1/system/integrity');
  },

  triggerBackupSnapshot(): Promise<{ created: boolean; snapshots: IntegrityReport['backupSnapshots'] }> {
    return apiFetch('/api/v1/system/backup', { method: 'POST' });
  },
};

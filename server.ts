import 'dotenv/config';
import crypto from 'node:crypto';
import path from 'node:path';
import express from 'express';
import * as XLSX from 'xlsx';
import { createServer as createViteServer } from 'vite';
import { createBackupSnapshot, getDb, listBackupSnapshots } from './server/db.ts';
import { ENTITY_TEMPLATES, hashPassword, seedInitialData, verifyPassword } from './server/seed.ts';
import { extractInvoiceWithGemini, fuzzyMatchCatalogItem } from './server/ai.ts';
import {
  AuthenticatedRequest,
  issueRefreshToken,
  requireAuth,
  requireWorkspaceRole,
  signJwt,
} from './server/auth.ts';
import type {
  BudgetPeriod,
  EntityItem,
  RecurrenceFrequency,
  ReportSummary,
  SyncConflict,
  SyncOperation,
  WorkspaceRole,
} from './src/types.ts';

const db = getDb();
seedInitialData(db);

const app = express();
app.use(express.json({ limit: '20mb' }));

function writeAudit(
  workspaceId: string,
  userId: string,
  action: string,
  entityType: string,
  entityId: string,
  payload: unknown
): void {
  db.prepare(
    `INSERT INTO audit_logs (id, workspace_id, user_id, action, entity_type, entity_id, payload_json, timestamp)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    crypto.randomUUID(),
    workspaceId,
    userId,
    action,
    entityType,
    entityId,
    JSON.stringify(payload),
    new Date().toISOString()
  );
}

function advanceDate(dateStr: string, frequency: RecurrenceFrequency): string {
  const dt = new Date(`${dateStr.slice(0, 10)}T00:00:00Z`);
  if (frequency === 'Daily') dt.setUTCDate(dt.getUTCDate() + 1);
  else if (frequency === 'Weekly') dt.setUTCDate(dt.getUTCDate() + 7);
  else if (frequency === 'Monthly') dt.setUTCMonth(dt.getUTCMonth() + 1);
  else dt.setUTCFullYear(dt.getUTCFullYear() + 1);
  return dt.toISOString().slice(0, 10);
}

function mapExpenseRow(row: any) {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    entityId: row.entity_id,
    userId: row.user_id,
    itemId: row.item_id,
    categoryId: row.category_id,
    invoiceId: row.invoice_id,
    clientGeneratedId: row.client_generated_id,
    description: row.description,
    quantity: Number(row.quantity),
    unitPrice: Number(row.unit_price),
    discountAmount: Number(row.discount_amount),
    taxAmount: Number(row.tax_amount),
    totalAmount: Number(row.total_amount),
    currency: row.currency,
    expenseDate: row.expense_date,
    paymentMethod: row.payment_method,
    vendor: row.vendor,
    tags: JSON.parse(row.tags_json || '[]'),
    notes: row.notes,
    source: row.source,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    syncStatus: 'Synced' as const,
  };
}

// ---------------- AUTH & WORKSPACE ----------------

app.post('/api/v1/auth/register', (req, res) => {
  const { name, email, password, preferredCurrency = 'USD' } = req.body ?? {};
  if (!name || !email || !password || String(password).length < 6) {
    res.status(400).json({ title: 'Validation Failed', status: 400, detail: 'Name, valid email, and password (min 6 chars) required.' });
    return;
  }

  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(String(email).toLowerCase());
  if (existing) {
    res.status(409).json({ title: 'Conflict', status: 409, detail: 'An account with this email already exists.' });
    return;
  }

  const now = new Date().toISOString();
  const userId = `usr_${crypto.randomUUID().slice(0, 12)}`;
  const workspaceId = `ws_${crypto.randomUUID().slice(0, 12)}`;
  const normEmail = String(email).trim().toLowerCase();

  const createTx = db.transaction(() => {
    db.prepare(
      `INSERT INTO users (id, name, email, password_hash, preferred_currency, locale, timezone, created_at)
       VALUES (?, ?, ?, ?, ?, 'en', 'UTC', ?)`
    ).run(userId, String(name).trim(), normEmail, hashPassword(String(password)), preferredCurrency, now);

    db.prepare(`INSERT INTO workspaces (id, name, owner_id, created_at) VALUES (?, ?, ?, ?)`).run(
      workspaceId,
      `${String(name).trim()}'s Workspace`,
      userId,
      now
    );

    db.prepare(`INSERT INTO workspace_members (workspace_id, user_id, role, created_at) VALUES (?, ?, 'Owner', ?)`).run(
      workspaceId,
      userId,
      now
    );

    const starterCats = ['Fuel', 'Maintenance', 'Groceries', 'Dining', 'Utilities', 'Supplies'];
    for (const c of starterCats) {
      db.prepare(`INSERT INTO categories (id, workspace_id, parent_id, name, icon, deleted_at) VALUES (?, ?, NULL, ?, NULL, NULL)`).run(
        `cat_${crypto.randomUUID().slice(0, 8)}`,
        workspaceId,
        c
      );
    }
  });
  createTx();

  const accessToken = signJwt(userId, normEmail);
  const refreshToken = issueRefreshToken(db, userId);
  const user = db.prepare('SELECT id, name, email, preferred_currency as preferredCurrency, locale, timezone, created_at as createdAt FROM users WHERE id = ?').get(userId);
  res.status(201).json({
    user,
    workspaces: [{ id: workspaceId, name: `${String(name).trim()}'s Workspace`, ownerId: userId, role: 'Owner', createdAt: now }],
    accessToken,
    refreshToken,
  });
});

app.post('/api/v1/auth/login', (req, res) => {
  const { email, password } = req.body ?? {};
  const normEmail = String(email ?? '').trim().toLowerCase();
  const userRow = db.prepare('SELECT * FROM users WHERE email = ?').get(normEmail) as any;
  if (!userRow || !verifyPassword(String(password ?? ''), userRow.password_hash)) {
    res.status(401).json({ title: 'Unauthorized', status: 401, detail: 'Invalid email or password.' });
    return;
  }

  const workspaces = db
    .prepare(
      `SELECT w.id, w.name, w.owner_id as ownerId, wm.role, w.created_at as createdAt
       FROM workspaces w JOIN workspace_members wm ON w.id = wm.workspace_id
       WHERE wm.user_id = ?`
    )
    .all(userRow.id);

  res.json({
    user: {
      id: userRow.id,
      name: userRow.name,
      email: userRow.email,
      preferredCurrency: userRow.preferred_currency,
      locale: userRow.locale,
      timezone: userRow.timezone,
      createdAt: userRow.created_at,
    },
    workspaces,
    accessToken: signJwt(userRow.id, userRow.email),
    refreshToken: issueRefreshToken(db, userRow.id),
  });
});

app.post('/api/v1/auth/demo', (_req, res) => {
  const userRow = db.prepare('SELECT * FROM users WHERE email = ?').get('alex@ledgerflow.app') as any;
  if (!userRow) {
    res.status(404).json({ title: 'Not Found', status: 404, detail: 'Demo account unavailable.' });
    return;
  }
  const workspaces = db
    .prepare(
      `SELECT w.id, w.name, w.owner_id as ownerId, wm.role, w.created_at as createdAt
       FROM workspaces w JOIN workspace_members wm ON w.id = wm.workspace_id
       WHERE wm.user_id = ?`
    )
    .all(userRow.id);
  res.json({
    user: {
      id: userRow.id,
      name: userRow.name,
      email: userRow.email,
      preferredCurrency: userRow.preferred_currency,
      locale: userRow.locale,
      timezone: userRow.timezone,
      createdAt: userRow.created_at,
    },
    workspaces,
    accessToken: signJwt(userRow.id, userRow.email),
    refreshToken: issueRefreshToken(db, userRow.id),
  });
});

app.post('/api/v1/auth/refresh', (req, res) => {
  const { refreshToken } = req.body ?? {};
  if (!refreshToken) {
    res.status(400).json({ title: 'Bad Request', status: 400, detail: 'refreshToken is required.' });
    return;
  }
  const hash = crypto.createHash('sha256').update(String(refreshToken)).digest('hex');
  const tokenRow = db.prepare('SELECT * FROM refresh_tokens WHERE token_hash = ?').get(hash) as any;
  if (!tokenRow) {
    res.status(401).json({ title: 'Unauthorized', status: 401, detail: 'Invalid refresh token.' });
    return;
  }
  if (tokenRow.revoked_at) {
    // Token reuse detected -> revoke entire family
    db.prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE family_id = ? AND revoked_at IS NULL').run(
      new Date().toISOString(),
      tokenRow.family_id
    );
    res.status(401).json({ title: 'Unauthorized', status: 401, detail: 'Refresh token reuse detected. Session revoked.' });
    return;
  }
  if (tokenRow.expires_at < new Date().toISOString()) {
    res.status(401).json({ title: 'Unauthorized', status: 401, detail: 'Refresh token expired.' });
    return;
  }

  db.prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE id = ?').run(new Date().toISOString(), tokenRow.id);
  const user = db.prepare('SELECT id, email FROM users WHERE id = ?').get(tokenRow.user_id) as any;
  res.json({
    accessToken: signJwt(user.id, user.email),
    refreshToken: issueRefreshToken(db, user.id, tokenRow.family_id),
  });
});

app.post('/api/v1/workspaces/:wId/role-preview', requireAuth, (req: AuthenticatedRequest, res) => {
  const { role } = req.body as { role: WorkspaceRole };
  if (!['Owner', 'Member', 'Viewer'].includes(role)) {
    res.status(400).json({ title: 'Invalid role', status: 400 });
    return;
  }
  db.prepare('UPDATE workspace_members SET role = ? WHERE workspace_id = ? AND user_id = ?').run(
    role,
    req.params.wId,
    req.user!.id
  );
  writeAudit(req.params.wId, req.user!.id, 'RoleSwitch', 'WorkspaceMember', req.user!.id, { role });
  res.json({ role });
});

app.get('/api/v1/templates', (_req, res) => {
  res.json(ENTITY_TEMPLATES);
});

// ---------------- CATEGORIES ----------------

app.get('/api/v1/workspaces/:wId/categories', requireAuth, requireWorkspaceRole(db, 'Viewer'), (req, res) => {
  const rows = db
    .prepare(
      `SELECT id, workspace_id as workspaceId, parent_id as parentId, name, icon
       FROM categories WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY name ASC`
    )
    .all(req.params.wId);
  res.json(rows);
});

app.post('/api/v1/workspaces/:wId/categories', requireAuth, requireWorkspaceRole(db, 'Member'), (req: AuthenticatedRequest, res) => {
  const { name, parentId = null, icon = null } = req.body ?? {};
  if (!name?.trim()) {
    res.status(400).json({ title: 'Validation Failed', status: 400, detail: 'Category name is required.' });
    return;
  }
  const id = `cat_${crypto.randomUUID().slice(0, 10)}`;
  db.prepare(
    `INSERT INTO categories (id, workspace_id, parent_id, name, icon, deleted_at) VALUES (?, ?, ?, ?, ?, NULL)`
  ).run(id, req.params.wId, parentId, name.trim(), icon);
  res.status(201).json({ id, workspaceId: req.params.wId, parentId, name: name.trim(), icon });
});

// ---------------- ENTITIES & CATALOG ITEMS ----------------

app.get('/api/v1/workspaces/:wId/entities', requireAuth, requireWorkspaceRole(db, 'Viewer'), (req, res) => {
  const includeArchived = req.query.includeArchived === 'true';
  const rows = db
    .prepare(
      `SELECT id, workspace_id as workspaceId, user_id as userId, name, template_type as templateType,
              custom_type_label as customTypeLabel, icon, color_hex as colorHex, currency, notes,
              is_archived as isArchived, metadata_json as metadataJson, created_at as createdAt,
              updated_at as updatedAt, deleted_at as deletedAt
       FROM entities
       WHERE workspace_id = ? AND deleted_at IS NULL ${includeArchived ? '' : 'AND is_archived = 0'}
       ORDER BY created_at ASC`
    )
    .all(req.params.wId)
    .map((r: any) => ({ ...r, isArchived: Boolean(r.isArchived) }));
  res.json(rows);
});

app.post('/api/v1/workspaces/:wId/entities', requireAuth, requireWorkspaceRole(db, 'Member'), (req: AuthenticatedRequest, res) => {
  const {
    name,
    templateType = 'Custom',
    customTypeLabel = '',
    icon = 'layers',
    colorHex = '#2563EB',
    currency = 'USD',
    notes = null,
    seedTemplateItems = true,
  } = req.body ?? {};

  if (!name?.trim()) {
    res.status(400).json({ title: 'Validation Failed', status: 400, detail: 'Entity name is required.' });
    return;
  }

  const now = new Date().toISOString();
  const id = `ent_${crypto.randomUUID().slice(0, 12)}`;

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO entities (id, workspace_id, user_id, name, template_type, custom_type_label, icon, color_hex, currency, notes, is_archived, metadata_json, created_at, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?, NULL)`
    ).run(id, req.params.wId, req.user!.id, name.trim(), templateType, customTypeLabel, icon, colorHex, currency, notes, now, now);

    if (seedTemplateItems) {
      const tpl = ENTITY_TEMPLATES.find((t) => t.type === templateType);
      if (tpl) {
        const existingCats = db
          .prepare('SELECT id, name FROM categories WHERE workspace_id = ? AND deleted_at IS NULL')
          .all(req.params.wId) as Array<{ id: string; name: string }>;
        const catByName = new Map(existingCats.map((c) => [c.name.toLowerCase(), c.id]));

        for (const item of tpl.defaultItems) {
          let catId = catByName.get(item.categoryName.toLowerCase()) ?? null;
          if (!catId) {
            catId = `cat_${crypto.randomUUID().slice(0, 8)}`;
            db.prepare('INSERT INTO categories (id, workspace_id, parent_id, name, icon, deleted_at) VALUES (?, ?, NULL, ?, NULL, NULL)').run(
              catId,
              req.params.wId,
              item.categoryName
            );
            catByName.set(item.categoryName.toLowerCase(), catId);
          }
          db.prepare(
            `INSERT INTO entity_items (id, entity_id, category_id, name, unit, default_price, sku, notes, created_at, updated_at, deleted_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL)`
          ).run(`itm_${crypto.randomUUID().slice(0, 10)}`, id, catId, item.name, item.unit, item.defaultPrice, item.sku, now, now);
        }
      }
    }
    writeAudit(req.params.wId, req.user!.id, 'Create', 'Entity', id, { name, templateType });
  });
  tx();

  const created = db
    .prepare(
      `SELECT id, workspace_id as workspaceId, user_id as userId, name, template_type as templateType,
              custom_type_label as customTypeLabel, icon, color_hex as colorHex, currency, notes,
              is_archived as isArchived, metadata_json as metadataJson, created_at as createdAt,
              updated_at as updatedAt, deleted_at as deletedAt
       FROM entities WHERE id = ?`
    )
    .get(id) as any;
  res.status(201).json({ ...created, isArchived: Boolean(created.isArchived) });
});

app.delete('/api/v1/workspaces/:wId/entities/:eId', requireAuth, requireWorkspaceRole(db, 'Member'), (req: AuthenticatedRequest, res) => {
  const now = new Date().toISOString();
  db.prepare('UPDATE entities SET deleted_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ?').run(
    now,
    now,
    req.params.eId,
    req.params.wId
  );
  writeAudit(req.params.wId, req.user!.id, 'SoftDelete', 'Entity', req.params.eId, {});
  res.status(204).end();
});

app.get('/api/v1/workspaces/:wId/entities/:eId/items', requireAuth, requireWorkspaceRole(db, 'Viewer'), (req, res) => {
  const rows = db
    .prepare(
      `SELECT id, entity_id as entityId, category_id as categoryId, name, unit,
              default_price as defaultPrice, sku, notes, created_at as createdAt,
              updated_at as updatedAt, deleted_at as deletedAt
       FROM entity_items WHERE entity_id = ? AND deleted_at IS NULL ORDER BY name ASC`
    )
    .all(req.params.eId);
  res.json(rows);
});

app.post('/api/v1/workspaces/:wId/entities/:eId/items', requireAuth, requireWorkspaceRole(db, 'Member'), (req: AuthenticatedRequest, res) => {
  const { name, categoryId = null, unit = 'unit', defaultPrice = 0, sku = null, notes = null } = req.body ?? {};
  if (!name?.trim()) {
    res.status(400).json({ title: 'Validation Failed', status: 400, detail: 'Item name is required.' });
    return;
  }
  const now = new Date().toISOString();
  const id = `itm_${crypto.randomUUID().slice(0, 10)}`;
  db.prepare(
    `INSERT INTO entity_items (id, entity_id, category_id, name, unit, default_price, sku, notes, created_at, updated_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
  ).run(id, req.params.eId, categoryId, name.trim(), unit, Number(defaultPrice), sku, notes, now, now);
  writeAudit(req.params.wId, req.user!.id, 'Create', 'EntityItem', id, { name, defaultPrice });
  res.status(201).json({
    id,
    entityId: req.params.eId,
    categoryId,
    name: name.trim(),
    unit,
    defaultPrice: Number(defaultPrice),
    sku,
    notes,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  });
});

app.delete('/api/v1/workspaces/:wId/items/:itemId', requireAuth, requireWorkspaceRole(db, 'Member'), (req: AuthenticatedRequest, res) => {
  const now = new Date().toISOString();
  db.prepare('UPDATE entity_items SET deleted_at = ?, updated_at = ? WHERE id = ?').run(now, now, req.params.itemId);
  writeAudit(req.params.wId, req.user!.id, 'SoftDelete', 'EntityItem', req.params.itemId, {});
  res.status(204).end();
});

// ---------------- EXPENSES ----------------

app.get('/api/v1/workspaces/:wId/expenses', requireAuth, requireWorkspaceRole(db, 'Viewer'), (req, res) => {
  const { entityId, categoryId, from, to, q, tag, vendor } = req.query as Record<string, string | undefined>;
  const clauses = ['workspace_id = ?', 'deleted_at IS NULL'];
  const params: any[] = [req.params.wId];

  if (entityId) {
    clauses.push('entity_id = ?');
    params.push(entityId);
  }
  if (categoryId) {
    clauses.push('category_id = ?');
    params.push(categoryId);
  }
  if (from) {
    clauses.push('substr(expense_date, 1, 10) >= ?');
    params.push(from.slice(0, 10));
  }
  if (to) {
    clauses.push('substr(expense_date, 1, 10) <= ?');
    params.push(to.slice(0, 10));
  }
  if (vendor) {
    clauses.push('LOWER(vendor) = LOWER(?)');
    params.push(vendor);
  }
  if (q) {
    clauses.push('(LOWER(description) LIKE ? OR LOWER(COALESCE(vendor, \'\')) LIKE ? OR LOWER(tags_json) LIKE ?)');
    const like = `%${q.toLowerCase()}%`;
    params.push(like, like, like);
  }
  if (tag) {
    clauses.push('LOWER(tags_json) LIKE ?');
    params.push(`%"${tag.toLowerCase()}"%`);
  }

  const rows = db
    .prepare(`SELECT * FROM expenses WHERE ${clauses.join(' AND ')} ORDER BY expense_date DESC, created_at DESC`)
    .all(...params)
    .map(mapExpenseRow);

  res.json({ items: rows, totalCount: rows.length });
});

app.post('/api/v1/workspaces/:wId/entities/:eId/expenses', requireAuth, requireWorkspaceRole(db, 'Member'), (req: AuthenticatedRequest, res) => {
  const {
    clientGeneratedId = crypto.randomUUID(),
    itemId = null,
    categoryId = null,
    description,
    quantity = 1,
    unitPrice = 0,
    discountAmount = 0,
    taxAmount = 0,
    currency = 'USD',
    expenseDate = new Date().toISOString(),
    paymentMethod = 'Card',
    vendor = null,
    tags = [],
    notes = null,
    source = 'Manual',
  } = req.body ?? {};

  if (!description?.trim()) {
    res.status(400).json({ title: 'Validation Failed', status: 400, detail: 'Description is required.' });
    return;
  }

  // Idempotent replay check
  const existing = db
    .prepare('SELECT * FROM expenses WHERE workspace_id = ? AND client_generated_id = ?')
    .get(req.params.wId, clientGeneratedId);
  if (existing) {
    res.status(200).json(mapExpenseRow(existing));
    return;
  }

  const qty = Number(quantity);
  const price = Number(unitPrice);
  const discount = Number(discountAmount);
  const tax = Number(taxAmount);
  const totalAmount = Number(Math.max(0, qty * price - discount + tax).toFixed(2));
  const now = new Date().toISOString();
  const id = `exp_${crypto.randomUUID().slice(0, 12)}`;

  db.prepare(
    `INSERT INTO expenses (
      id, workspace_id, entity_id, user_id, item_id, category_id, invoice_id,
      client_generated_id, description, quantity, unit_price, discount_amount, tax_amount,
      total_amount, currency, expense_date, payment_method, vendor, tags_json, notes,
      source, created_at, updated_at, deleted_at
    ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
  ).run(
    id,
    req.params.wId,
    req.params.eId,
    req.user!.id,
    itemId,
    categoryId,
    clientGeneratedId,
    description.trim(),
    qty,
    price,
    discount,
    tax,
    totalAmount,
    currency,
    expenseDate,
    paymentMethod,
    vendor,
    JSON.stringify(Array.isArray(tags) ? tags : []),
    notes,
    source,
    now,
    now
  );

  writeAudit(req.params.wId, req.user!.id, 'Create', 'Expense', id, { description, totalAmount, source });
  const row = db.prepare('SELECT * FROM expenses WHERE id = ?').get(id);
  res.status(201).json(mapExpenseRow(row));
});

app.patch('/api/v1/workspaces/:wId/expenses/:id', requireAuth, requireWorkspaceRole(db, 'Member'), (req: AuthenticatedRequest, res) => {
  const existing = db.prepare('SELECT * FROM expenses WHERE id = ? AND workspace_id = ?').get(req.params.id, req.params.wId) as any;
  if (!existing) {
    res.status(404).json({ title: 'Not Found', status: 404 });
    return;
  }
  const {
    description = existing.description,
    quantity = existing.quantity,
    unitPrice = existing.unit_price,
    discountAmount = existing.discount_amount,
    taxAmount = existing.tax_amount,
    expenseDate = existing.expense_date,
    paymentMethod = existing.payment_method,
    vendor = existing.vendor,
    categoryId = existing.category_id,
    tags = JSON.parse(existing.tags_json || '[]'),
    notes = existing.notes,
  } = req.body ?? {};

  const totalAmount = Number(Math.max(0, Number(quantity) * Number(unitPrice) - Number(discountAmount) + Number(taxAmount)).toFixed(2));
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE expenses SET description = ?, quantity = ?, unit_price = ?, discount_amount = ?, tax_amount = ?,
     total_amount = ?, expense_date = ?, payment_method = ?, vendor = ?, category_id = ?, tags_json = ?, notes = ?, updated_at = ?
     WHERE id = ? AND workspace_id = ?`
  ).run(
    description,
    Number(quantity),
    Number(unitPrice),
    Number(discountAmount),
    Number(taxAmount),
    totalAmount,
    expenseDate,
    paymentMethod,
    vendor,
    categoryId,
    JSON.stringify(tags),
    notes,
    now,
    req.params.id,
    req.params.wId
  );

  writeAudit(req.params.wId, req.user!.id, 'Update', 'Expense', req.params.id, { totalAmount });
  const row = db.prepare('SELECT * FROM expenses WHERE id = ?').get(req.params.id);
  res.json(mapExpenseRow(row));
});

app.delete('/api/v1/workspaces/:wId/expenses/:id', requireAuth, requireWorkspaceRole(db, 'Member'), (req: AuthenticatedRequest, res) => {
  const now = new Date().toISOString();
  db.prepare('UPDATE expenses SET deleted_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ?').run(
    now,
    now,
    req.params.id,
    req.params.wId
  );
  writeAudit(req.params.wId, req.user!.id, 'SoftDelete', 'Expense', req.params.id, {});
  res.status(204).end();
});

app.post('/api/v1/workspaces/:wId/expenses/:id/restore', requireAuth, requireWorkspaceRole(db, 'Member'), (req: AuthenticatedRequest, res) => {
  const now = new Date().toISOString();
  db.prepare('UPDATE expenses SET deleted_at = NULL, updated_at = ? WHERE id = ? AND workspace_id = ?').run(
    now,
    req.params.id,
    req.params.wId
  );
  writeAudit(req.params.wId, req.user!.id, 'Restore', 'Expense', req.params.id, {});
  const row = db.prepare('SELECT * FROM expenses WHERE id = ?').get(req.params.id);
  res.json(mapExpenseRow(row));
});

// ---------------- BUDGETS & RECURRING ----------------

app.get('/api/v1/workspaces/:wId/budgets', requireAuth, requireWorkspaceRole(db, 'Viewer'), (req, res) => {
  const rows = db
    .prepare(
      `SELECT id, workspace_id as workspaceId, entity_id as entityId, category_id as categoryId,
              period, amount, alert_threshold_percent as alertThresholdPercent, created_at as createdAt, deleted_at as deletedAt
       FROM budgets WHERE workspace_id = ? AND deleted_at IS NULL`
    )
    .all(req.params.wId);
  res.json(rows);
});

app.post('/api/v1/workspaces/:wId/budgets', requireAuth, requireWorkspaceRole(db, 'Member'), (req: AuthenticatedRequest, res) => {
  const { entityId, categoryId = null, period = 'Monthly', amount, alertThresholdPercent = 80 } = req.body ?? {};
  if (!entityId || Number(amount) <= 0) {
    res.status(400).json({ title: 'Validation Failed', status: 400, detail: 'Entity and positive budget amount required.' });
    return;
  }
  const id = `bdg_${crypto.randomUUID().slice(0, 10)}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO budgets (id, workspace_id, entity_id, category_id, period, amount, alert_threshold_percent, created_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`
  ).run(id, req.params.wId, entityId, categoryId, period as BudgetPeriod, Number(amount), Number(alertThresholdPercent), now);
  writeAudit(req.params.wId, req.user!.id, 'Create', 'Budget', id, { entityId, period, amount });
  res.status(201).json({ id, workspaceId: req.params.wId, entityId, categoryId, period, amount: Number(amount), alertThresholdPercent: Number(alertThresholdPercent), createdAt: now, deletedAt: null });
});

app.delete('/api/v1/workspaces/:wId/budgets/:id', requireAuth, requireWorkspaceRole(db, 'Member'), (req: AuthenticatedRequest, res) => {
  db.prepare('UPDATE budgets SET deleted_at = ? WHERE id = ? AND workspace_id = ?').run(new Date().toISOString(), req.params.id, req.params.wId);
  res.status(204).end();
});

app.get('/api/v1/workspaces/:wId/recurring', requireAuth, requireWorkspaceRole(db, 'Viewer'), (req, res) => {
  const rows = db
    .prepare(
      `SELECT id, workspace_id as workspaceId, entity_id as entityId, item_id as itemId, category_id as categoryId,
              description, quantity, unit_price as unitPrice, currency, payment_method as paymentMethod,
              vendor, frequency, next_run_date as nextRunDate, last_run_date as lastRunDate, is_active as isActive,
              created_at as createdAt, deleted_at as deletedAt
       FROM recurring_rules WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY next_run_date ASC`
    )
    .all(req.params.wId)
    .map((r: any) => ({ ...r, isActive: Boolean(r.isActive) }));
  res.json(rows);
});

app.post('/api/v1/workspaces/:wId/recurring', requireAuth, requireWorkspaceRole(db, 'Member'), (req: AuthenticatedRequest, res) => {
  const {
    entityId,
    itemId = null,
    categoryId = null,
    description,
    quantity = 1,
    unitPrice = 0,
    currency = 'USD',
    paymentMethod = 'Auto-Debit',
    vendor = null,
    frequency = 'Monthly',
    nextRunDate = new Date().toISOString().slice(0, 10),
  } = req.body ?? {};
  if (!entityId || !description?.trim()) {
    res.status(400).json({ title: 'Validation Failed', status: 400, detail: 'Entity and description required.' });
    return;
  }
  const id = `rec_${crypto.randomUUID().slice(0, 10)}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO recurring_rules (id, workspace_id, entity_id, item_id, category_id, description, quantity, unit_price, currency, payment_method, vendor, frequency, next_run_date, last_run_date, is_active, created_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 1, ?, NULL)`
  ).run(id, req.params.wId, entityId, itemId, categoryId, description.trim(), Number(quantity), Number(unitPrice), currency, paymentMethod, vendor, frequency, nextRunDate.slice(0, 10), now);
  res.status(201).json({
    id, workspaceId: req.params.wId, entityId, itemId, categoryId, description: description.trim(),
    quantity: Number(quantity), unitPrice: Number(unitPrice), currency, paymentMethod, vendor,
    frequency, nextRunDate: nextRunDate.slice(0, 10), lastRunDate: null, isActive: true, createdAt: now, deletedAt: null,
  });
});

app.post('/api/v1/workspaces/:wId/recurring/process', requireAuth, requireWorkspaceRole(db, 'Member'), (req: AuthenticatedRequest, res) => {
  const today = new Date().toISOString().slice(0, 10);
  const dueOnly = req.body?.forceAll !== true;
  const rules = db
    .prepare(
      `SELECT * FROM recurring_rules WHERE workspace_id = ? AND deleted_at IS NULL AND is_active = 1 ${dueOnly ? 'AND next_run_date <= ?' : ''}`
    )
    .all(...(dueOnly ? [req.params.wId, today] : [req.params.wId])) as any[];

  const generatedIds: string[] = [];
  const now = new Date().toISOString();

  const tx = db.transaction(() => {
    for (const r of rules) {
      const expId = `exp_${crypto.randomUUID().slice(0, 12)}`;
      const total = Number((Number(r.quantity) * Number(r.unit_price)).toFixed(2));
      db.prepare(
        `INSERT INTO expenses (id, workspace_id, entity_id, user_id, item_id, category_id, invoice_id, client_generated_id, description, quantity, unit_price, discount_amount, tax_amount, total_amount, currency, expense_date, payment_method, vendor, tags_json, notes, source, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, '["recurring"]', 'Auto-generated from recurring schedule', 'Recurring', ?, ?, NULL)`
      ).run(
        expId, r.workspace_id, r.entity_id, req.user!.id, r.item_id, r.category_id,
        `rec_${r.id}_${today}_${crypto.randomUUID().slice(0, 6)}`,
        r.description, r.quantity, r.unit_price, total, r.currency, now, r.payment_method, r.vendor, now, now
      );
      const next = advanceDate(r.next_run_date, r.frequency as RecurrenceFrequency);
      db.prepare('UPDATE recurring_rules SET last_run_date = ?, next_run_date = ? WHERE id = ?').run(today, next, r.id);
      generatedIds.push(expId);
    }
  });
  tx();

  res.json({ generatedCount: generatedIds.length, generatedIds });
});

app.delete('/api/v1/workspaces/:wId/recurring/:id', requireAuth, requireWorkspaceRole(db, 'Member'), (req, res) => {
  db.prepare('UPDATE recurring_rules SET deleted_at = ? WHERE id = ? AND workspace_id = ?').run(new Date().toISOString(), req.params.id, req.params.wId);
  res.status(204).end();
});

// ---------------- AI INVOICE UPLOAD & EXTRACTION ----------------

function mapInvoiceRow(row: any) {
  const lineItems = db
    .prepare(
      `SELECT id, invoice_id as invoiceId, description, quantity, unit_price as unitPrice,
              line_total as lineTotal, matched_item_id as matchedItemId, confidence
       FROM invoice_line_items WHERE invoice_id = ?`
    )
    .all(row.id);

  return {
    id: row.id,
    workspaceId: row.workspace_id,
    entityId: row.entity_id,
    userId: row.user_id,
    fileName: row.file_name,
    mimeType: row.mime_type,
    fileDataUrl: row.file_data_url,
    fileHashSha256: row.file_hash_sha256,
    ocrStatus: row.ocr_status,
    rawText: row.raw_text,
    extractedJson: row.extracted_json ? JSON.parse(row.extracted_json) : null,
    overallConfidence: row.overall_confidence !== null ? Number(row.overall_confidence) : null,
    failureReason: row.failure_reason,
    confirmedAt: row.confirmed_at,
    createdAt: row.created_at,
    deletedAt: row.deleted_at,
    lineItems,
  };
}

app.get('/api/v1/workspaces/:wId/invoices', requireAuth, requireWorkspaceRole(db, 'Viewer'), (req, res) => {
  const rows = db
    .prepare('SELECT * FROM invoices WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY created_at DESC')
    .all(req.params.wId);
  res.json(rows.map(mapInvoiceRow));
});

app.get('/api/v1/workspaces/:wId/invoices/:invoiceId', requireAuth, requireWorkspaceRole(db, 'Viewer'), (req, res) => {
  const row = db.prepare('SELECT * FROM invoices WHERE id = ? AND workspace_id = ?').get(req.params.invoiceId, req.params.wId);
  if (!row) {
    res.status(404).json({ title: 'Not Found', status: 404 });
    return;
  }
  res.json(mapInvoiceRow(row));
});

app.post('/api/v1/workspaces/:wId/entities/:eId/invoices', requireAuth, requireWorkspaceRole(db, 'Member'), (req: AuthenticatedRequest, res) => {
  const { fileName, mimeType, fileDataUrl } = req.body ?? {};
  if (!fileName || !mimeType || !fileDataUrl) {
    res.status(400).json({ title: 'Validation Failed', status: 400, detail: 'fileName, mimeType, and fileDataUrl are required.' });
    return;
  }

  const allowedMimes = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'];
  if (!allowedMimes.includes(mimeType)) {
    res.status(400).json({ title: 'Unsupported File', status: 400, detail: 'Only PNG, JPEG, WEBP, and PDF invoices are supported.' });
    return;
  }

  const base64Data = String(fileDataUrl).includes(',') ? String(fileDataUrl).split(',')[1] : String(fileDataUrl);
  const fileHashSha256 = crypto.createHash('sha256').update(base64Data).digest('hex');

  // Idempotency: prevent duplicate invoice submissions in same entity
  const duplicate = db
    .prepare('SELECT * FROM invoices WHERE entity_id = ? AND file_hash_sha256 = ? AND deleted_at IS NULL')
    .get(req.params.eId, fileHashSha256);
  if (duplicate) {
    res.status(200).json({ duplicate: true, invoice: mapInvoiceRow(duplicate) });
    return;
  }

  const invoiceId = `inv_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO invoices (id, workspace_id, entity_id, user_id, file_name, mime_type, file_data_url, file_hash_sha256, ocr_status, raw_text, extracted_json, overall_confidence, failure_reason, confirmed_at, created_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Processing', NULL, NULL, NULL, NULL, NULL, ?, NULL)`
  ).run(invoiceId, req.params.wId, req.params.eId, req.user!.id, fileName, mimeType, fileDataUrl, fileHashSha256, now);

  writeAudit(req.params.wId, req.user!.id, 'Upload', 'Invoice', invoiceId, { fileName, fileHashSha256 });

  // Async background OCR + LLM extraction pipeline
  void (async () => {
    try {
      const catalog = db
        .prepare('SELECT * FROM entity_items WHERE entity_id = ? AND deleted_at IS NULL')
        .all(req.params.eId) as any[];
      const catalogItems: EntityItem[] = catalog.map((c) => ({
        id: c.id,
        entityId: c.entity_id,
        categoryId: c.category_id,
        name: c.name,
        unit: c.unit,
        defaultPrice: Number(c.default_price),
        sku: c.sku,
        notes: c.notes,
        createdAt: c.created_at,
        updatedAt: c.updated_at,
        deletedAt: c.deleted_at,
      }));

      const extracted = await extractInvoiceWithGemini(base64Data, mimeType, catalogItems);

      const updateTx = db.transaction(() => {
        db.prepare(
          `UPDATE invoices SET ocr_status = 'ReviewReady', raw_text = ?, extracted_json = ?, overall_confidence = ?
           WHERE id = ?`
        ).run(extracted.rawText, JSON.stringify(extracted), extracted.overallConfidence, invoiceId);

        for (const line of extracted.lineItems ?? []) {
          const match = fuzzyMatchCatalogItem(line.description, catalogItems);
          db.prepare(
            `INSERT INTO invoice_line_items (id, invoice_id, description, quantity, unit_price, line_total, matched_item_id, confidence)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            `ili_${crypto.randomUUID().slice(0, 10)}`,
            invoiceId,
            line.description,
            Number(line.quantity || 1),
            Number(line.unitPrice || 0),
            Number(line.lineTotal || 0),
            match?.itemId ?? null,
            Number(line.confidence ?? 0.8)
          );
        }
      });
      updateTx();
    } catch (err: any) {
      db.prepare(`UPDATE invoices SET ocr_status = 'Failed', failure_reason = ? WHERE id = ?`).run(
        err?.message ?? 'Extraction failed.',
        invoiceId
      );
    }
  })();

  const created = db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId);
  res.status(202).json({ duplicate: false, invoice: mapInvoiceRow(created) });
});

app.post('/api/v1/workspaces/:wId/invoices/:invoiceId/confirm', requireAuth, requireWorkspaceRole(db, 'Member'), (req: AuthenticatedRequest, res) => {
  const invoice = db.prepare('SELECT * FROM invoices WHERE id = ? AND workspace_id = ?').get(req.params.invoiceId, req.params.wId) as any;
  if (!invoice) {
    res.status(404).json({ title: 'Not Found', status: 404 });
    return;
  }
  if (invoice.ocr_status === 'Confirmed') {
    res.status(409).json({ title: 'Already Confirmed', status: 409, detail: 'This invoice has already been committed.' });
    return;
  }

  const { vendor, date, currency = 'USD', paymentMethod = 'Card', taxAmount = 0, discountAmount = 0, lineItems = [] } = req.body ?? {};
  const now = new Date().toISOString();
  const createdExpenses: any[] = [];

  const tx = db.transaction(() => {
    lineItems.forEach((line: any, idx: number) => {
      if (line.include === false) return;
      const qty = Number(line.quantity || 1);
      const unitPrice = Number(line.unitPrice || 0);
      const lineTax = idx === 0 ? Number(taxAmount || 0) : 0;
      const lineDisc = idx === 0 ? Number(discountAmount || 0) : 0;
      const total = Number(Math.max(0, qty * unitPrice - lineDisc + lineTax).toFixed(2));
      const expId = `exp_${crypto.randomUUID().slice(0, 12)}`;

      let categoryId = null;
      if (line.matchedItemId) {
        const matched = db.prepare('SELECT category_id FROM entity_items WHERE id = ?').get(line.matchedItemId) as any;
        categoryId = matched?.category_id ?? null;
      }

      db.prepare(
        `INSERT INTO expenses (id, workspace_id, entity_id, user_id, item_id, category_id, invoice_id, client_generated_id, description, quantity, unit_price, discount_amount, tax_amount, total_amount, currency, expense_date, payment_method, vendor, tags_json, notes, source, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '["invoice-ai"]', ?, 'Invoice-AI', ?, ?, NULL)`
      ).run(
        expId,
        req.params.wId,
        invoice.entity_id,
        req.user!.id,
        line.matchedItemId || null,
        categoryId,
        invoice.id,
        `inv_${invoice.id}_line_${idx}`,
        line.description || 'Invoice Line Item',
        qty,
        unitPrice,
        lineDisc,
        lineTax,
        total,
        currency,
        date ? new Date(date).toISOString() : now,
        paymentMethod,
        vendor || null,
        `Extracted from ${invoice.file_name}`,
        now,
        now
      );

      if (line.id) {
        db.prepare('UPDATE invoice_line_items SET matched_item_id = ?, description = ?, quantity = ?, unit_price = ?, line_total = ? WHERE id = ?').run(
          line.matchedItemId || null,
          line.description,
          qty,
          unitPrice,
          Number((qty * unitPrice).toFixed(2)),
          line.id
        );
      }

      createdExpenses.push(mapExpenseRow(db.prepare('SELECT * FROM expenses WHERE id = ?').get(expId)));
    });

    db.prepare(`UPDATE invoices SET ocr_status = 'Confirmed', confirmed_at = ? WHERE id = ?`).run(now, invoice.id);
    writeAudit(req.params.wId, req.user!.id, 'ConfirmInvoice', 'Invoice', invoice.id, {
      createdCount: createdExpenses.length,
      vendor,
    });
  });
  tx();

  res.status(201).json({ invoice: mapInvoiceRow(db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoice.id)), createdExpenses });
});

// ---------------- REPORTS & EXPORT ----------------

function buildReportSummary(workspaceId: string, query: Record<string, string | undefined>): ReportSummary {
  const { entityId, from, to, groupBy = 'month' } = query;
  const clauses = ['workspace_id = ?', 'deleted_at IS NULL'];
  const params: any[] = [workspaceId];
  if (entityId) {
    clauses.push('entity_id = ?');
    params.push(entityId);
  }
  if (from) {
    clauses.push('substr(expense_date, 1, 10) >= ?');
    params.push(from.slice(0, 10));
  }
  if (to) {
    clauses.push('substr(expense_date, 1, 10) <= ?');
    params.push(to.slice(0, 10));
  }

  const expenses = db.prepare(`SELECT * FROM expenses WHERE ${clauses.join(' AND ')} ORDER BY expense_date ASC`).all(...params) as any[];
  const entities = db.prepare('SELECT id, name, color_hex FROM entities WHERE workspace_id = ? AND deleted_at IS NULL').all(workspaceId) as any[];
  const categories = db.prepare('SELECT id, name FROM categories WHERE workspace_id = ? AND deleted_at IS NULL').all(workspaceId) as any[];
  const budgets = db.prepare('SELECT * FROM budgets WHERE workspace_id = ? AND deleted_at IS NULL').all(workspaceId) as any[];

  const entMap = new Map(entities.map((e) => [e.id, e]));
  const catMap = new Map(categories.map((c) => [c.id, c.name]));

  const totalSpent = Number(expenses.reduce((s, e) => s + Number(e.total_amount), 0).toFixed(2));

  // MoM comparison using current 30d vs previous 30d
  const nowMs = Date.now();
  const cur30 = expenses
    .filter((e) => nowMs - new Date(e.expense_date).getTime() <= 30 * 86400_000)
    .reduce((s, e) => s + Number(e.total_amount), 0);
  const prev30 = expenses
    .filter((e) => {
      const diff = nowMs - new Date(e.expense_date).getTime();
      return diff > 30 * 86400_000 && diff <= 60 * 86400_000;
    })
    .reduce((s, e) => s + Number(e.total_amount), 0);
  const momChangePercent = prev30 > 0 ? Number((((cur30 - prev30) / prev30) * 100).toFixed(1)) : 0;

  // Time series grouping
  const bucketMap = new Map<string, number>();
  for (const e of expenses) {
    const iso = String(e.expense_date).slice(0, 10);
    let label = iso.slice(0, 7); // month YYYY-MM
    if (groupBy === 'day') label = iso;
    else if (groupBy === 'week') {
      const d = new Date(`${iso}T00:00:00Z`);
      const day = d.getUTCDay();
      d.setUTCDate(d.getUTCDate() - day);
      label = d.toISOString().slice(0, 10);
    } else if (groupBy === 'year') {
      label = iso.slice(0, 4);
    }
    bucketMap.set(label, Number(((bucketMap.get(label) ?? 0) + Number(e.total_amount)).toFixed(2)));
  }

  const labels = Array.from(bucketMap.keys()).sort();
  const timeSeries = labels.map((label, idx) => {
    const window = labels.slice(Math.max(0, idx - 2), idx + 1).map((l) => bucketMap.get(l)!);
    const sma = window.length > 0 ? Number((window.reduce((a, b) => a + b, 0) / window.length).toFixed(2)) : null;
    return { label, amount: bucketMap.get(label)!, forecast: sma };
  });

  const lastThree = timeSeries.slice(-3).map((t) => t.amount);
  const forecastNextPeriod =
    lastThree.length > 0 ? Number((lastThree.reduce((a, b) => a + b, 0) / lastThree.length).toFixed(2)) : 0;

  // Aggregations
  const byEnt = new Map<string, { entityId: string; name: string; colorHex: string; total: number; count: number }>();
  const byCat = new Map<string, { categoryId: string | null; name: string; total: number; count: number }>();
  const byVendor = new Map<string, { vendor: string; total: number; count: number }>();
  const byMethod = new Map<string, { paymentMethod: string; total: number; count: number }>();
  const byTag = new Map<string, { tag: string; total: number; count: number }>();
  const bySource = new Map<string, { source: string; total: number; count: number }>();
  const topItemsMap = new Map<string, { name: string; total: number; quantity: number }>();
  const heatmapMap = new Map<string, { date: string; total: number; count: number }>();

  for (const e of expenses) {
    const amt = Number(e.total_amount);
    const ent = entMap.get(e.entity_id);
    const entEntry = byEnt.get(e.entity_id) ?? {
      entityId: e.entity_id,
      name: ent?.name ?? 'Unknown',
      colorHex: ent?.color_hex ?? '#475569',
      total: 0,
      count: 0,
    };
    entEntry.total = Number((entEntry.total + amt).toFixed(2));
    entEntry.count += 1;
    byEnt.set(e.entity_id, entEntry);

    const catKey = e.category_id ?? 'uncategorized';
    const catEntry = byCat.get(catKey) ?? {
      categoryId: e.category_id ?? null,
      name: e.category_id ? catMap.get(e.category_id) ?? 'Other' : 'Uncategorized',
      total: 0,
      count: 0,
    };
    catEntry.total = Number((catEntry.total + amt).toFixed(2));
    catEntry.count += 1;
    byCat.set(catKey, catEntry);

    const vName = e.vendor?.trim() || 'Unspecified Vendor';
    const vEntry = byVendor.get(vName) ?? { vendor: vName, total: 0, count: 0 };
    vEntry.total = Number((vEntry.total + amt).toFixed(2));
    vEntry.count += 1;
    byVendor.set(vName, vEntry);

    const pm = e.payment_method || 'Other';
    const pmEntry = byMethod.get(pm) ?? { paymentMethod: pm, total: 0, count: 0 };
    pmEntry.total = Number((pmEntry.total + amt).toFixed(2));
    pmEntry.count += 1;
    byMethod.set(pm, pmEntry);

    const src = e.source || 'Manual';
    const srcEntry = bySource.get(src) ?? { source: src, total: 0, count: 0 };
    srcEntry.total = Number((srcEntry.total + amt).toFixed(2));
    srcEntry.count += 1;
    bySource.set(src, srcEntry);

    const itemEntry = topItemsMap.get(e.description) ?? { name: e.description, total: 0, quantity: 0 };
    itemEntry.total = Number((itemEntry.total + amt).toFixed(2));
    itemEntry.quantity = Number((itemEntry.quantity + Number(e.quantity)).toFixed(2));
    topItemsMap.set(e.description, itemEntry);

    const tags: string[] = JSON.parse(e.tags_json || '[]');
    for (const t of tags) {
      const tEntry = byTag.get(t) ?? { tag: t, total: 0, count: 0 };
      tEntry.total = Number((tEntry.total + amt).toFixed(2));
      tEntry.count += 1;
      byTag.set(t, tEntry);
    }

    const dayKey = String(e.expense_date).slice(0, 10);
    const hEntry = heatmapMap.get(dayKey) ?? { date: dayKey, total: 0, count: 0 };
    hEntry.total = Number((hEntry.total + amt).toFixed(2));
    hEntry.count += 1;
    heatmapMap.set(dayKey, hEntry);
  }

  // Budget vs Actual (within current period window)
  const budgetVsActual = budgets.map((b) => {
    const periodDays = b.period === 'Daily' ? 1 : b.period === 'Weekly' ? 7 : b.period === 'Monthly' ? 30 : 365;
    const actualAmount = Number(
      expenses
        .filter((e) => {
          const matchEnt = e.entity_id === b.entity_id;
          const matchCat = b.category_id ? e.category_id === b.category_id : true;
          const withinPeriod = nowMs - new Date(e.expense_date).getTime() <= periodDays * 86400_000;
          return matchEnt && matchCat && withinPeriod;
        })
        .reduce((s, e) => s + Number(e.total_amount), 0)
        .toFixed(2)
    );
    const percentUsed = b.amount > 0 ? Number(((actualAmount / Number(b.amount)) * 100).toFixed(1)) : 0;
    const status: 'Nominal' | 'Warning' | 'Exceeded' =
      percentUsed >= 100 ? 'Exceeded' : percentUsed >= Number(b.alert_threshold_percent) ? 'Warning' : 'Nominal';
    return {
      budgetId: b.id,
      entityId: b.entity_id,
      entityName: entMap.get(b.entity_id)?.name ?? 'Entity',
      categoryName: b.category_id ? catMap.get(b.category_id) ?? null : null,
      period: b.period as BudgetPeriod,
      budgetAmount: Number(b.amount),
      actualAmount,
      percentUsed,
      status,
    };
  });

  return {
    currency: 'USD',
    totalSpent,
    previousPeriodSpent: Number(prev30.toFixed(2)),
    momChangePercent,
    forecastNextPeriod,
    transactionCount: expenses.length,
    averageExpense: expenses.length > 0 ? Number((totalSpent / expenses.length).toFixed(2)) : 0,
    timeSeries,
    byEntity: Array.from(byEnt.values()).sort((a, b) => b.total - a.total),
    byCategory: Array.from(byCat.values()).sort((a, b) => b.total - a.total),
    byVendor: Array.from(byVendor.values()).sort((a, b) => b.total - a.total).slice(0, 10),
    byPaymentMethod: Array.from(byMethod.values()).sort((a, b) => b.total - a.total),
    byTag: Array.from(byTag.values()).sort((a, b) => b.total - a.total).slice(0, 12),
    bySource: Array.from(bySource.values()),
    topItems: Array.from(topItemsMap.values()).sort((a, b) => b.total - a.total).slice(0, 8),
    budgetVsActual,
    dailyHeatmap: Array.from(heatmapMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
  };
}

app.get('/api/v1/workspaces/:wId/reports/summary', requireAuth, requireWorkspaceRole(db, 'Viewer'), (req, res) => {
  res.json(buildReportSummary(req.params.wId, req.query as Record<string, string | undefined>));
});

app.get('/api/v1/workspaces/:wId/reports/export', requireAuth, requireWorkspaceRole(db, 'Viewer'), (req, res) => {
  const format = String(req.query.format ?? 'csv').toLowerCase();
  const rows = db
    .prepare(
      `SELECT e.expense_date as Date, en.name as Entity, COALESCE(c.name, 'Uncategorized') as Category,
              e.description as Description, e.quantity as Qty, e.unit_price as UnitPrice,
              e.discount_amount as Discount, e.tax_amount as Tax, e.total_amount as Total,
              e.currency as Currency, e.payment_method as PaymentMethod, COALESCE(e.vendor, '') as Vendor,
              e.source as Source
       FROM expenses e
       JOIN entities en ON e.entity_id = en.id
       LEFT JOIN categories c ON e.category_id = c.id
       WHERE e.workspace_id = ? AND e.deleted_at IS NULL
       ORDER BY e.expense_date DESC`
    )
    .all(req.params.wId) as any[];

  if (format === 'xlsx') {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, 'Expenses');
    const summary = buildReportSummary(req.params.wId, {});
    const wsEntities = XLSX.utils.json_to_sheet(summary.byEntity);
    XLSX.utils.book_append_sheet(wb, wsEntities, 'By Entity');
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="ledgerflow_report.xlsx"');
    res.send(buf);
    return;
  }

  // CSV default
  const headers = rows.length > 0 ? Object.keys(rows[0]) : ['Date', 'Entity', 'Description', 'Total'];
  const csvLines = [
    headers.join(','),
    ...rows.map((r) => headers.map((h) => `"${String(r[h] ?? '').replace(/"/g, '""')}"`).join(',')),
  ];
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="ledgerflow_report.csv"');
  res.send(csvLines.join('\n'));
});

// ---------------- OFFLINE SYNC ENGINE ----------------

app.post('/api/v1/workspaces/:wId/sync/push', requireAuth, requireWorkspaceRole(db, 'Member'), (req: AuthenticatedRequest, res) => {
  const { deviceId = 'web-browser', operations = [] } = req.body as {
    deviceId: string;
    operations: SyncOperation[];
  };

  const appliedOperationIds: string[] = [];
  const conflicts: SyncConflict[] = [];
  const now = new Date().toISOString();

  const tx = db.transaction(() => {
    for (const op of operations) {
      const alreadyDone = db.prepare('SELECT operation_id FROM sync_operations WHERE operation_id = ?').get(op.operationId);
      if (alreadyDone) {
        appliedOperationIds.push(op.operationId);
        continue;
      }

      if (op.aggregateType === 'Expense') {
        if (op.action === 'CREATE') {
          const p = op.payload as any;
          const dup = db
            .prepare('SELECT id FROM expenses WHERE workspace_id = ? AND client_generated_id = ?')
            .get(req.params.wId, p.clientGeneratedId || op.aggregateId);
          if (!dup) {
            const qty = Number(p.quantity ?? 1);
            const price = Number(p.unitPrice ?? 0);
            const disc = Number(p.discountAmount ?? 0);
            const tax = Number(p.taxAmount ?? 0);
            const total = Number(Math.max(0, qty * price - disc + tax).toFixed(2));
            db.prepare(
              `INSERT INTO expenses (id, workspace_id, entity_id, user_id, item_id, category_id, invoice_id, client_generated_id, description, quantity, unit_price, discount_amount, tax_amount, total_amount, currency, expense_date, payment_method, vendor, tags_json, notes, source, created_at, updated_at, deleted_at)
               VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Manual', ?, ?, NULL)`
            ).run(
              op.aggregateId,
              req.params.wId,
              p.entityId,
              req.user!.id,
              p.itemId ?? null,
              p.categoryId ?? null,
              p.clientGeneratedId || op.aggregateId,
              p.description || 'Synced Expense',
              qty,
              price,
              disc,
              tax,
              total,
              p.currency || 'USD',
              p.expenseDate || now,
              p.paymentMethod || 'Card',
              p.vendor || null,
              JSON.stringify(p.tags ?? []),
              p.notes ?? null,
              op.createdAt || now,
              now
            );
          }
          db.prepare('INSERT INTO sync_operations (operation_id, user_id, device_id, processed_at) VALUES (?, ?, ?, ?)').run(
            op.operationId, req.user!.id, deviceId, now
          );
          appliedOperationIds.push(op.operationId);
        } else if (op.action === 'UPDATE') {
          const current = db.prepare('SELECT * FROM expenses WHERE id = ? AND workspace_id = ?').get(op.aggregateId, req.params.wId) as any;
          if (current && op.baseUpdatedAt && current.updated_at > op.baseUpdatedAt) {
            conflicts.push({
              operationId: op.operationId,
              aggregateType: 'Expense',
              aggregateId: op.aggregateId,
              clientPayload: op.payload,
              serverRecord: mapExpenseRow(current),
              detectedAt: now,
            });
          } else if (current) {
            const p = op.payload as any;
            const qty = Number(p.quantity ?? current.quantity);
            const price = Number(p.unitPrice ?? current.unit_price);
            const total = Number((qty * price).toFixed(2));
            db.prepare('UPDATE expenses SET description = ?, quantity = ?, unit_price = ?, total_amount = ?, updated_at = ? WHERE id = ?').run(
              p.description ?? current.description,
              qty,
              price,
              total,
              now,
              current.id
            );
            db.prepare('INSERT INTO sync_operations (operation_id, user_id, device_id, processed_at) VALUES (?, ?, ?, ?)').run(
              op.operationId, req.user!.id, deviceId, now
            );
            appliedOperationIds.push(op.operationId);
          }
        } else if (op.action === 'DELETE') {
          db.prepare('UPDATE expenses SET deleted_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ?').run(
            now, now, op.aggregateId, req.params.wId
          );
          db.prepare('INSERT INTO sync_operations (operation_id, user_id, device_id, processed_at) VALUES (?, ?, ?, ?)').run(
            op.operationId, req.user!.id, deviceId, now
          );
          appliedOperationIds.push(op.operationId);
        }
      }
    }
  });
  tx();

  res.json({ appliedOperationIds, conflicts, serverTimestamp: now });
});

// ---------------- DATA SAFETY: TRASH, EXPORT/IMPORT, AUDIT, INTEGRITY ----------------

app.get('/api/v1/workspaces/:wId/trash', requireAuth, requireWorkspaceRole(db, 'Viewer'), (req, res) => {
  const expenses = db
    .prepare('SELECT * FROM expenses WHERE workspace_id = ? AND deleted_at IS NOT NULL ORDER BY deleted_at DESC')
    .all(req.params.wId)
    .map(mapExpenseRow);
  const entities = db
    .prepare('SELECT id, name, template_type as templateType, deleted_at as deletedAt FROM entities WHERE workspace_id = ? AND deleted_at IS NOT NULL')
    .all(req.params.wId);
  res.json({ expenses, entities });
});

app.post('/api/v1/workspaces/:wId/entities/:eId/restore', requireAuth, requireWorkspaceRole(db, 'Member'), (req: AuthenticatedRequest, res) => {
  const now = new Date().toISOString();
  db.prepare('UPDATE entities SET deleted_at = NULL, updated_at = ? WHERE id = ? AND workspace_id = ?').run(now, req.params.eId, req.params.wId);
  writeAudit(req.params.wId, req.user!.id, 'Restore', 'Entity', req.params.eId, {});
  res.json({ restored: true });
});

app.delete('/api/v1/workspaces/:wId/trash/purge', requireAuth, requireWorkspaceRole(db, 'Owner'), (req: AuthenticatedRequest, res) => {
  const result = db.prepare('DELETE FROM expenses WHERE workspace_id = ? AND deleted_at IS NOT NULL').run(req.params.wId);
  writeAudit(req.params.wId, req.user!.id, 'PurgeTrash', 'Workspace', req.params.wId, { purgedExpenses: result.changes });
  res.json({ purgedExpenses: result.changes });
});

app.get('/api/v1/workspaces/:wId/data/export-bundle', requireAuth, requireWorkspaceRole(db, 'Owner'), (req: AuthenticatedRequest, res) => {
  const workspace = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(req.params.wId);
  const categories = db.prepare('SELECT * FROM categories WHERE workspace_id = ?').all(req.params.wId);
  const entities = db.prepare('SELECT * FROM entities WHERE workspace_id = ?').all(req.params.wId);
  const items = db
    .prepare('SELECT ei.* FROM entity_items ei JOIN entities e ON ei.entity_id = e.id WHERE e.workspace_id = ?')
    .all(req.params.wId);
  const expenses = db.prepare('SELECT * FROM expenses WHERE workspace_id = ?').all(req.params.wId);
  const budgets = db.prepare('SELECT * FROM budgets WHERE workspace_id = ?').all(req.params.wId);
  const recurringRules = db.prepare('SELECT * FROM recurring_rules WHERE workspace_id = ?').all(req.params.wId);

  writeAudit(req.params.wId, req.user!.id, 'ExportBundle', 'Workspace', req.params.wId, { expenseCount: expenses.length });
  res.json({
    manifest: { format: 'ledgerflow-bundle-v1', exportedAt: new Date().toISOString(), workspaceId: req.params.wId },
    workspace,
    categories,
    entities,
    items,
    expenses,
    budgets,
    recurringRules,
  });
});

app.post('/api/v1/workspaces/:wId/data/import-bundle', requireAuth, requireWorkspaceRole(db, 'Owner'), (req: AuthenticatedRequest, res) => {
  const bundle = req.body ?? {};
  if (bundle?.manifest?.format !== 'ledgerflow-bundle-v1') {
    res.status(400).json({ title: 'Invalid Bundle', status: 400, detail: 'Expected ledgerflow-bundle-v1 manifest.' });
    return;
  }

  let importedExpenses = 0;
  let importedEntities = 0;

  const tx = db.transaction(() => {
    for (const c of bundle.categories ?? []) {
      db.prepare(`INSERT OR IGNORE INTO categories (id, workspace_id, parent_id, name, icon, deleted_at) VALUES (?, ?, ?, ?, ?, ?)`).run(
        c.id, req.params.wId, c.parent_id ?? null, c.name, c.icon ?? null, c.deleted_at ?? null
      );
    }
    for (const ent of bundle.entities ?? []) {
      const r = db
        .prepare(
          `INSERT OR IGNORE INTO entities (id, workspace_id, user_id, name, template_type, custom_type_label, icon, color_hex, currency, notes, is_archived, metadata_json, created_at, updated_at, deleted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          ent.id, req.params.wId, req.user!.id, ent.name, ent.template_type, ent.custom_type_label ?? '',
          ent.icon ?? 'layers', ent.color_hex ?? '#2563EB', ent.currency ?? 'USD', ent.notes ?? null,
          ent.is_archived ?? 0, ent.metadata_json ?? null, ent.created_at, ent.updated_at, ent.deleted_at ?? null
        );
      importedEntities += r.changes;
    }
    for (const it of bundle.items ?? []) {
      db.prepare(
        `INSERT OR IGNORE INTO entity_items (id, entity_id, category_id, name, unit, default_price, sku, notes, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(it.id, it.entity_id, it.category_id ?? null, it.name, it.unit, it.default_price, it.sku ?? null, it.notes ?? null, it.created_at, it.updated_at, it.deleted_at ?? null);
    }
    for (const ex of bundle.expenses ?? []) {
      const r = db
        .prepare(
          `INSERT OR IGNORE INTO expenses (id, workspace_id, entity_id, user_id, item_id, category_id, invoice_id, client_generated_id, description, quantity, unit_price, discount_amount, tax_amount, total_amount, currency, expense_date, payment_method, vendor, tags_json, notes, source, created_at, updated_at, deleted_at)
           VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Import', ?, ?, ?)`
        )
        .run(
          ex.id, req.params.wId, ex.entity_id, req.user!.id, ex.item_id ?? null, ex.category_id ?? null,
          ex.client_generated_id || ex.id, ex.description, ex.quantity, ex.unit_price, ex.discount_amount ?? 0,
          ex.tax_amount ?? 0, ex.total_amount, ex.currency ?? 'USD', ex.expense_date, ex.payment_method ?? 'Card',
          ex.vendor ?? null, ex.tags_json ?? '[]', ex.notes ?? null, ex.created_at, ex.updated_at, ex.deleted_at ?? null
        );
      importedExpenses += r.changes;
    }
    writeAudit(req.params.wId, req.user!.id, 'ImportBundle', 'Workspace', req.params.wId, { importedEntities, importedExpenses });
  });
  tx();

  res.json({ importedEntities, importedExpenses });
});

app.get('/api/v1/workspaces/:wId/audit-logs', requireAuth, requireWorkspaceRole(db, 'Viewer'), (req, res) => {
  const rows = db
    .prepare(
      `SELECT id, workspace_id as workspaceId, user_id as userId, action, entity_type as entityType,
              entity_id as entityId, payload_json as payloadJson, timestamp
       FROM audit_logs WHERE workspace_id = ? ORDER BY timestamp DESC LIMIT 100`
    )
    .all(req.params.wId);
  res.json(rows);
});

app.get('/api/v1/system/integrity', requireAuth, (_req, res) => {
  const migrations = db
    .prepare('SELECT version, name, applied_at as appliedAt FROM schema_migrations ORDER BY version ASC')
    .all() as any[];
  const orphanedFks = (
    db.prepare(`SELECT COUNT(*) as c FROM expenses WHERE entity_id NOT IN (SELECT id FROM entities)`).get() as { c: number }
  ).c;
  const mismatchedTotals = (
    db
      .prepare(
        `SELECT COUNT(*) as c FROM expenses
         WHERE ABS(total_amount - MAX(0, ROUND((quantity * unit_price) - discount_amount + tax_amount, 2))) > 0.02`
      )
      .get() as { c: number }
  ).c;
  const totalActiveExpenses = (db.prepare(`SELECT COUNT(*) as c FROM expenses WHERE deleted_at IS NULL`).get() as { c: number }).c;
  const totalSoftDeleted = (db.prepare(`SELECT COUNT(*) as c FROM expenses WHERE deleted_at IS NOT NULL`).get() as { c: number }).c;

  res.json({
    checkedAt: new Date().toISOString(),
    schemaVersion: migrations.at(-1)?.version ?? 0,
    appliedMigrations: migrations,
    backupSnapshots: listBackupSnapshots(),
    orphanedForeignKeys: orphanedFks,
    mismatchedTotals,
    totalActiveExpenses,
    totalSoftDeleted,
    status: orphanedFks === 0 && mismatchedTotals === 0 ? 'Healthy' : 'AttentionNeeded',
  });
});

app.post('/api/v1/system/backup', requireAuth, (req: AuthenticatedRequest, res) => {
  const createdPath = createBackupSnapshot('manual');
  res.json({ created: Boolean(createdPath), snapshots: listBackupSnapshots() });
});

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

// ---------------- VITE / STATIC ENTRY ----------------

async function startServer() {
  const port = Number(process.env.PORT || 3000);
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`LedgerFlow server running on http://0.0.0.0:${port}`);
  });
}

void startServer();

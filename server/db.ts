import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
export const DB_PATH = path.join(DATA_DIR, 'ledgerflow.db');

export interface DbMigration {
  version: number;
  name: string;
  up(db: Database.Database): void;
}

// Forward-only additive migrations (Expand -> Migrate -> Contract safe)
const MIGRATIONS: DbMigration[] = [
  {
    version: 1,
    name: '0001_initial_core_schema',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          email TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          preferred_currency TEXT NOT NULL DEFAULT 'USD',
          locale TEXT NOT NULL DEFAULT 'en',
          timezone TEXT NOT NULL DEFAULT 'UTC',
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS workspaces (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          owner_id TEXT NOT NULL REFERENCES users(id),
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS workspace_members (
          workspace_id TEXT NOT NULL REFERENCES workspaces(id),
          user_id TEXT NOT NULL REFERENCES users(id),
          role TEXT NOT NULL CHECK(role IN ('Owner', 'Member', 'Viewer')),
          created_at TEXT NOT NULL,
          PRIMARY KEY (workspace_id, user_id)
        );

        CREATE TABLE IF NOT EXISTS refresh_tokens (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id),
          token_hash TEXT NOT NULL,
          family_id TEXT NOT NULL,
          expires_at TEXT NOT NULL,
          revoked_at TEXT
        );

        CREATE TABLE IF NOT EXISTS categories (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL REFERENCES workspaces(id),
          parent_id TEXT REFERENCES categories(id),
          name TEXT NOT NULL,
          icon TEXT,
          deleted_at TEXT
        );

        CREATE TABLE IF NOT EXISTS entities (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL REFERENCES workspaces(id),
          user_id TEXT NOT NULL REFERENCES users(id),
          name TEXT NOT NULL,
          template_type TEXT NOT NULL,
          custom_type_label TEXT NOT NULL DEFAULT '',
          icon TEXT NOT NULL DEFAULT 'folder',
          color_hex TEXT NOT NULL DEFAULT '#2563EB',
          currency TEXT NOT NULL DEFAULT 'USD',
          notes TEXT,
          is_archived INTEGER NOT NULL DEFAULT 0,
          metadata_json TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          deleted_at TEXT
        );

        CREATE TABLE IF NOT EXISTS entity_items (
          id TEXT PRIMARY KEY,
          entity_id TEXT NOT NULL REFERENCES entities(id),
          category_id TEXT REFERENCES categories(id),
          name TEXT NOT NULL,
          unit TEXT NOT NULL DEFAULT 'unit',
          default_price REAL NOT NULL DEFAULT 0,
          sku TEXT,
          notes TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          deleted_at TEXT
        );

        CREATE TABLE IF NOT EXISTS invoices (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL REFERENCES workspaces(id),
          entity_id TEXT NOT NULL REFERENCES entities(id),
          user_id TEXT NOT NULL REFERENCES users(id),
          file_name TEXT NOT NULL,
          mime_type TEXT NOT NULL,
          file_data_url TEXT,
          file_hash_sha256 TEXT NOT NULL,
          ocr_status TEXT NOT NULL,
          raw_text TEXT,
          extracted_json TEXT,
          overall_confidence REAL,
          failure_reason TEXT,
          confirmed_at TEXT,
          created_at TEXT NOT NULL,
          deleted_at TEXT
        );

        CREATE TABLE IF NOT EXISTS invoice_line_items (
          id TEXT PRIMARY KEY,
          invoice_id TEXT NOT NULL REFERENCES invoices(id),
          description TEXT NOT NULL,
          quantity REAL NOT NULL,
          unit_price REAL NOT NULL,
          line_total REAL NOT NULL,
          matched_item_id TEXT REFERENCES entity_items(id),
          confidence REAL NOT NULL DEFAULT 0.8
        );

        CREATE TABLE IF NOT EXISTS expenses (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL REFERENCES workspaces(id),
          entity_id TEXT NOT NULL REFERENCES entities(id),
          user_id TEXT NOT NULL REFERENCES users(id),
          item_id TEXT REFERENCES entity_items(id),
          category_id TEXT REFERENCES categories(id),
          invoice_id TEXT REFERENCES invoices(id),
          client_generated_id TEXT NOT NULL,
          description TEXT NOT NULL,
          quantity REAL NOT NULL DEFAULT 1,
          unit_price REAL NOT NULL DEFAULT 0,
          discount_amount REAL NOT NULL DEFAULT 0,
          tax_amount REAL NOT NULL DEFAULT 0,
          total_amount REAL NOT NULL DEFAULT 0,
          currency TEXT NOT NULL DEFAULT 'USD',
          expense_date TEXT NOT NULL,
          payment_method TEXT NOT NULL DEFAULT 'Card',
          vendor TEXT,
          tags_json TEXT NOT NULL DEFAULT '[]',
          notes TEXT,
          source TEXT NOT NULL DEFAULT 'Manual',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          deleted_at TEXT
        );

        CREATE UNIQUE INDEX IF NOT EXISTS idx_expenses_idempotency
          ON expenses(workspace_id, client_generated_id);
        CREATE INDEX IF NOT EXISTS idx_expenses_entity_date
          ON expenses(entity_id, expense_date);
      `);
    },
  },
  {
    version: 2,
    name: '0002_budgets_recurring_audit_sync',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS budgets (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL REFERENCES workspaces(id),
          entity_id TEXT NOT NULL REFERENCES entities(id),
          category_id TEXT REFERENCES categories(id),
          period TEXT NOT NULL CHECK(period IN ('Daily', 'Weekly', 'Monthly', 'Yearly')),
          amount REAL NOT NULL,
          alert_threshold_percent REAL NOT NULL DEFAULT 80,
          created_at TEXT NOT NULL,
          deleted_at TEXT
        );

        CREATE TABLE IF NOT EXISTS recurring_rules (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL REFERENCES workspaces(id),
          entity_id TEXT NOT NULL REFERENCES entities(id),
          item_id TEXT REFERENCES entity_items(id),
          category_id TEXT REFERENCES categories(id),
          description TEXT NOT NULL,
          quantity REAL NOT NULL DEFAULT 1,
          unit_price REAL NOT NULL DEFAULT 0,
          currency TEXT NOT NULL DEFAULT 'USD',
          payment_method TEXT NOT NULL DEFAULT 'Card',
          vendor TEXT,
          frequency TEXT NOT NULL CHECK(frequency IN ('Daily', 'Weekly', 'Monthly', 'Yearly')),
          next_run_date TEXT NOT NULL,
          last_run_date TEXT,
          is_active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL,
          deleted_at TEXT
        );

        CREATE TABLE IF NOT EXISTS audit_logs (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          action TEXT NOT NULL,
          entity_type TEXT NOT NULL,
          entity_id TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          timestamp TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sync_operations (
          operation_id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          device_id TEXT NOT NULL,
          processed_at TEXT NOT NULL
        );
      `);
    },
  },
];

let dbInstance: Database.Database | null = null;

export function createBackupSnapshot(reason = 'pre_migration'): string | null {
  if (!fs.existsSync(DB_PATH)) return null;
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(BACKUP_DIR, `ledgerflow_${reason}_${stamp}.db`);
  fs.copyFileSync(DB_PATH, dest);
  return dest;
}

export function listBackupSnapshots(): Array<{ fileName: string; sizeBytes: number; createdAt: string }> {
  if (!fs.existsSync(BACKUP_DIR)) return [];
  return fs
    .readdirSync(BACKUP_DIR)
    .filter((f) => f.endsWith('.db'))
    .map((fileName) => {
      const stat = fs.statSync(path.join(BACKUP_DIR, fileName));
      return {
        fileName,
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 10);
}

export function getDb(): Database.Database {
  if (dbInstance) return dbInstance;

  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(BACKUP_DIR, { recursive: true });

  const db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = db
    .prepare('SELECT version FROM schema_migrations')
    .all() as Array<{ version: number }>;
  const appliedSet = new Set(appliedRows.map((r) => r.version));
  const pending = MIGRATIONS.filter((m) => !appliedSet.has(m.version));

  if (pending.length > 0 && appliedSet.size > 0) {
    createBackupSnapshot('pre_migration');
  }

  for (const migration of pending) {
    const run = db.transaction(() => {
      migration.up(db);
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        migration.version,
        migration.name,
        new Date().toISOString()
      );
    });
    run();
  }

  dbInstance = db;
  return db;
}

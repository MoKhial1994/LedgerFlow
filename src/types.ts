export type WorkspaceRole = 'Owner' | 'Member' | 'Viewer';

export type EntityTemplateType =
  | 'Car'
  | 'Food'
  | 'Farm'
  | 'Home'
  | 'Business'
  | 'Travel'
  | 'Custom';

export type ExpenseSource = 'Manual' | 'Invoice-AI' | 'Recurring' | 'Import';

export type OcrStatus =
  | 'Pending'
  | 'Processing'
  | 'ReviewReady'
  | 'Confirmed'
  | 'Failed';

export type BudgetPeriod = 'Daily' | 'Weekly' | 'Monthly' | 'Yearly';

export type RecurrenceFrequency = 'Daily' | 'Weekly' | 'Monthly' | 'Yearly';

export interface User {
  id: string;
  name: string;
  email: string;
  preferredCurrency: string;
  locale: string;
  timezone: string;
  createdAt: string;
}

export interface Workspace {
  id: string;
  name: string;
  ownerId: string;
  role: WorkspaceRole;
  createdAt: string;
}

export interface Category {
  id: string;
  workspaceId: string;
  parentId: string | null;
  name: string;
  icon: string | null;
}

export interface TrackedEntity {
  id: string;
  workspaceId: string;
  userId: string;
  name: string;
  templateType: EntityTemplateType;
  customTypeLabel: string;
  icon: string;
  colorHex: string;
  currency: string;
  notes: string | null;
  isArchived: boolean;
  metadataJson: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface EntityItem {
  id: string;
  entityId: string;
  categoryId: string | null;
  name: string;
  unit: string;
  defaultPrice: number;
  sku: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface Expense {
  id: string;
  workspaceId: string;
  entityId: string;
  userId: string;
  itemId: string | null;
  categoryId: string | null;
  invoiceId: string | null;
  clientGeneratedId: string;
  description: string;
  quantity: number;
  unitPrice: number;
  discountAmount: number;
  taxAmount: number;
  totalAmount: number;
  currency: string;
  expenseDate: string;
  paymentMethod: string;
  vendor: string | null;
  tags: string[];
  notes: string | null;
  source: ExpenseSource;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  syncStatus?: 'Synced' | 'Pending' | 'Conflict';
}

export interface InvoiceLineItem {
  id: string;
  invoiceId: string;
  description: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  matchedItemId: string | null;
  confidence: number;
}

export interface ExtractedInvoiceData {
  vendor: string;
  vendorConfidence: number;
  date: string;
  dateConfidence: number;
  currency: string;
  currencyConfidence: number;
  paymentMethod: string;
  subtotal: number;
  taxAmount: number;
  discountAmount: number;
  grandTotal: number;
  totalConfidence: number;
  overallConfidence: number;
  rawText: string;
  lineItems: Array<{
    description: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
    confidence: number;
  }>;
}

export interface Invoice {
  id: string;
  workspaceId: string;
  entityId: string;
  userId: string;
  fileName: string;
  mimeType: string;
  fileDataUrl: string | null;
  fileHashSha256: string;
  ocrStatus: OcrStatus;
  rawText: string | null;
  extractedJson: ExtractedInvoiceData | null;
  overallConfidence: number | null;
  failureReason: string | null;
  confirmedAt: string | null;
  createdAt: string;
  deletedAt: string | null;
  lineItems: InvoiceLineItem[];
}

export interface Budget {
  id: string;
  workspaceId: string;
  entityId: string;
  categoryId: string | null;
  period: BudgetPeriod;
  amount: number;
  alertThresholdPercent: number;
  createdAt: string;
  deletedAt: string | null;
}

export interface RecurringRule {
  id: string;
  workspaceId: string;
  entityId: string;
  itemId: string | null;
  categoryId: string | null;
  description: string;
  quantity: number;
  unitPrice: number;
  currency: string;
  paymentMethod: string;
  vendor: string | null;
  frequency: RecurrenceFrequency;
  nextRunDate: string;
  lastRunDate: string | null;
  isActive: boolean;
  createdAt: string;
  deletedAt: string | null;
}

export interface AuditLogEntry {
  id: string;
  workspaceId: string;
  userId: string;
  action: string;
  entityType: string;
  entityId: string;
  payloadJson: string;
  timestamp: string;
}

export interface EntityTemplate {
  type: EntityTemplateType;
  label: string;
  icon: string;
  colorHex: string;
  defaultItems: Array<{
    name: string;
    categoryName: string;
    unit: string;
    defaultPrice: number;
    sku: string;
  }>;
}

export interface ReportSummary {
  currency: string;
  totalSpent: number;
  previousPeriodSpent: number;
  momChangePercent: number;
  forecastNextPeriod: number;
  transactionCount: number;
  averageExpense: number;
  timeSeries: Array<{ label: string; amount: number; forecast: number | null }>;
  byEntity: Array<{ entityId: string; name: string; colorHex: string; total: number; count: number }>;
  byCategory: Array<{ categoryId: string | null; name: string; total: number; count: number }>;
  byVendor: Array<{ vendor: string; total: number; count: number }>;
  byPaymentMethod: Array<{ paymentMethod: string; total: number; count: number }>;
  byTag: Array<{ tag: string; total: number; count: number }>;
  bySource: Array<{ source: string; total: number; count: number }>;
  topItems: Array<{ name: string; total: number; quantity: number }>;
  budgetVsActual: Array<{
    budgetId: string;
    entityId: string;
    entityName: string;
    categoryName: string | null;
    period: BudgetPeriod;
    budgetAmount: number;
    actualAmount: number;
    percentUsed: number;
    status: 'Nominal' | 'Warning' | 'Exceeded';
  }>;
  dailyHeatmap: Array<{ date: string; total: number; count: number }>;
}

export interface SyncOperation {
  operationId: string;
  aggregateType: 'Expense' | 'Entity' | 'EntityItem';
  aggregateId: string;
  action: 'CREATE' | 'UPDATE' | 'DELETE';
  payload: Record<string, unknown>;
  baseUpdatedAt?: string;
  createdAt: string;
}

export interface SyncConflict {
  operationId: string;
  aggregateType: string;
  aggregateId: string;
  clientPayload: Record<string, unknown>;
  serverRecord: Record<string, unknown>;
  detectedAt: string;
}

export interface IntegrityReport {
  checkedAt: string;
  schemaVersion: number;
  appliedMigrations: Array<{ version: number; name: string; appliedAt: string }>;
  backupSnapshots: Array<{ fileName: string; sizeBytes: number; createdAt: string }>;
  orphanedForeignKeys: number;
  mismatchedTotals: number;
  totalActiveExpenses: number;
  totalSoftDeleted: number;
  status: 'Healthy' | 'AttentionNeeded';
}

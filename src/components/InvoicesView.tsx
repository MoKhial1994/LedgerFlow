import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileText, Upload } from 'lucide-react';
import { api } from '../lib/apiClient.ts';
import type { EntityItem, Invoice, TrackedEntity } from '../types.ts';

interface InvoicesViewProps {
  workspaceId: string;
  entities: TrackedEntity[];
  canEdit: boolean;
  onConfirmed: () => Promise<void>;
}

interface ReviewLine {
  id: string;
  description: string;
  quantity: number;
  unitPrice: number;
  matchedItemId: string;
  confidence: number;
  include: boolean;
}

export function InvoicesView({ workspaceId, entities, canEdit, onConfirmed }: InvoicesViewProps) {
  const [entityId, setEntityId] = useState(entities[0]?.id ?? '');
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
  const [catalogItems, setCatalogItems] = useState<EntityItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Editable review state
  const [vendor, setVendor] = useState('');
  const [date, setDate] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [paymentMethod, setPaymentMethod] = useState('Card');
  const [taxAmount, setTaxAmount] = useState('0');
  const [discountAmount, setDiscountAmount] = useState('0');
  const [reviewLines, setReviewLines] = useState<ReviewLine[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  async function loadInvoices() {
    const list = await api.getInvoices(workspaceId);
    setInvoices(list);
    return list;
  }

  useEffect(() => {
    void loadInvoices();
  }, [workspaceId]);

  useEffect(() => {
    if (!selectedInvoice) return;
    api
      .getEntityItems(workspaceId, selectedInvoice.entityId)
      .then(setCatalogItems)
      .catch(() => setCatalogItems([]));

    const ex = selectedInvoice.extractedJson;
    setVendor(ex?.vendor ?? '');
    setDate((ex?.date ?? new Date().toISOString()).slice(0, 10));
    setCurrency(ex?.currency ?? 'USD');
    setPaymentMethod(ex?.paymentMethod ?? 'Card');
    setTaxAmount(String(ex?.taxAmount ?? 0));
    setDiscountAmount(String(ex?.discountAmount ?? 0));
    setReviewLines(
      selectedInvoice.lineItems.map((l) => ({
        id: l.id,
        description: l.description,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        matchedItemId: l.matchedItemId ?? '',
        confidence: l.confidence,
        include: true,
      }))
    );
  }, [selectedInvoice, workspaceId]);

  // Poll while processing
  useEffect(() => {
    if (!selectedInvoice || selectedInvoice.ocrStatus !== 'Processing') return;
    const timer = setInterval(async () => {
      try {
        const updated = await api.getInvoice(workspaceId, selectedInvoice.id);
        if (updated.ocrStatus !== 'Processing') {
          setSelectedInvoice(updated);
          await loadInvoices();
        }
      } catch {
        // ignore polling error
      }
    }, 1500);
    return () => clearInterval(timer);
  }, [selectedInvoice, workspaceId]);

  async function handleFileSelect(file: File | null) {
    if (!file || !entityId) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setUploading(true);

    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });

      const res = await api.uploadInvoice(workspaceId, entityId, {
        fileName: file.name,
        mimeType: file.type || 'image/png',
        fileDataUrl: dataUrl,
      });

      if (res.duplicate) {
        setStatusMsg('Duplicate invoice detected via SHA-256 checksum; opened existing record.');
      } else {
        setStatusMsg('Invoice uploaded. Gemini OCR & structured extraction running...');
      }

      await loadInvoices();
      setSelectedInvoice(res.invoice);
    } catch (err: any) {
      setErrorMsg(err?.message ?? 'Invoice upload failed.');
    } finally {
      setUploading(false);
    }
  }

  async function handleConfirm() {
    if (!selectedInvoice) return;
    setErrorMsg(null);
    try {
      const res = await api.confirmInvoice(workspaceId, selectedInvoice.id, {
        vendor,
        date,
        currency,
        paymentMethod,
        taxAmount: Number(taxAmount) || 0,
        discountAmount: Number(discountAmount) || 0,
        lineItems: reviewLines,
      });
      setSelectedInvoice(res.invoice);
      setStatusMsg(`Confirmed and created ${res.createdExpenses.length} expense entries.`);
      await loadInvoices();
      await onConfirmed();
    } catch (err: any) {
      setErrorMsg(err?.message ?? 'Failed to confirm invoice.');
    }
  }

  const ex = selectedInvoice?.extractedJson;

  return (
    <div className="space-y-6">
      <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">AI Invoice Extraction Pipeline</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Upload PNG, JPEG, or PDF invoices. AI extracts line items with confidence scoring and never creates expenses without your confirmation.
            </p>
          </div>
          {canEdit && (
            <div className="flex items-center gap-2">
              <select
                value={entityId}
                onChange={(e) => setEntityId(e.target.value)}
                className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {entities.map((ent) => (
                  <option key={ent.id} value={ent.id}>
                    {ent.name}
                  </option>
                ))}
              </select>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,application/pdf"
                className="hidden"
                onChange={(e) => handleFileSelect(e.target.files?.[0] ?? null)}
              />
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <Upload className="w-4 h-4" />
                {uploading ? 'Uploading...' : 'Upload Invoice'}
              </button>
            </div>
          )}
        </div>

        {statusMsg && (
          <div className="p-3 rounded-lg bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900 text-xs text-blue-800 dark:text-blue-200">
            {statusMsg}
          </div>
        )}
        {errorMsg && (
          <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
            {errorMsg}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Uploaded Invoices Queue */}
        <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Invoice History ({invoices.length})</h3>
          {invoices.length === 0 ? (
            <p className="text-xs text-slate-500 py-6">No invoices uploaded yet. Upload a receipt or invoice above to run extraction.</p>
          ) : (
            <div className="space-y-2">
              {invoices.map((inv) => (
                <button
                  key={inv.id}
                  type="button"
                  onClick={() => setSelectedInvoice(inv)}
                  className={`w-full text-left p-3 rounded-lg border transition-colors ${
                    selectedInvoice?.id === inv.id
                      ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-medium">
                    <span className="truncate flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5 shrink-0" />
                      {inv.fileName}
                    </span>
                    <span className="font-mono shrink-0">{inv.ocrStatus}</span>
                  </div>
                  <div className="mt-1 text-[11px] opacity-75">
                    {inv.createdAt.slice(0, 10)} · Confidence:{' '}
                    {inv.overallConfidence !== null ? `${Math.round(inv.overallConfidence * 100)}%` : 'Pending'}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Review & Confirm Screen */}
        <div className="lg:col-span-2 p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          {!selectedInvoice ? (
            <div className="py-16 text-center text-sm text-slate-500">
              Select an invoice from the list or upload a new file to review extracted fields.
            </div>
          ) : selectedInvoice.ocrStatus === 'Processing' ? (
            <div className="py-16 text-center space-y-2">
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">Extracting invoice fields with Gemini...</div>
              <div className="text-xs text-slate-500">Running OCR, structured line-item parsing, and fuzzy catalog matching.</div>
            </div>
          ) : selectedInvoice.ocrStatus === 'Failed' ? (
            <div className="p-4 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300">
              Extraction failed: {selectedInvoice.failureReason || 'Unknown error.'}
            </div>
          ) : (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    Review Extracted Invoice: {selectedInvoice.fileName}
                  </h3>
                  <p className="text-xs text-slate-500">
                    SHA-256: <span className="font-mono">{selectedInvoice.fileHashSha256.slice(0, 16)}...</span> · Status:{' '}
                    {selectedInvoice.ocrStatus}
                  </p>
                </div>
                {selectedInvoice.ocrStatus === 'Confirmed' && (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 className="w-4 h-4" />
                    Committed to Ledger
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    <span>Vendor</span>
                    {ex && ex.vendorConfidence < 0.75 && (
                      <span className="inline-flex items-center gap-1 text-amber-600">
                        <AlertTriangle className="w-3 h-3" /> Low ({Math.round(ex.vendorConfidence * 100)}%)
                      </span>
                    )}
                  </label>
                  <input
                    type="text"
                    value={vendor}
                    onChange={(e) => setVendor(e.target.value)}
                    disabled={selectedInvoice.ocrStatus === 'Confirmed'}
                    className={`w-full px-3 py-1.5 text-sm rounded-lg border bg-white dark:bg-slate-950 ${
                      ex && ex.vendorConfidence < 0.75
                        ? 'border-amber-400 dark:border-amber-600'
                        : 'border-slate-200 dark:border-slate-700'
                    }`}
                  />
                </div>

                <div>
                  <label className="flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    <span>Invoice Date</span>
                    {ex && ex.dateConfidence < 0.75 && (
                      <span className="text-amber-600">Low ({Math.round(ex.dateConfidence * 100)}%)</span>
                    )}
                  </label>
                  <input
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    disabled={selectedInvoice.ocrStatus === 'Confirmed'}
                    className="w-full px-3 py-1.5 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Payment Method</label>
                  <input
                    type="text"
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value)}
                    disabled={selectedInvoice.ocrStatus === 'Confirmed'}
                    className="w-full px-3 py-1.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">Extracted Line Items & Catalog Matching</div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-slate-500">
                        <th className="pb-2">Include</th>
                        <th className="pb-2">Description</th>
                        <th className="pb-2">Catalog Match</th>
                        <th className="pb-2 text-right">Qty</th>
                        <th className="pb-2 text-right">Unit Price</th>
                        <th className="pb-2 text-right">Conf.</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {reviewLines.map((line, idx) => (
                        <tr key={line.id} className={line.confidence < 0.75 ? 'bg-amber-50/60 dark:bg-amber-950/20' : ''}>
                          <td className="py-2">
                            <input
                              type="checkbox"
                              checked={line.include}
                              disabled={selectedInvoice.ocrStatus === 'Confirmed'}
                              onChange={(e) => {
                                const next = [...reviewLines];
                                next[idx] = { ...line, include: e.target.checked };
                                setReviewLines(next);
                              }}
                            />
                          </td>
                          <td className="py-2 pr-2">
                            <input
                              type="text"
                              value={line.description}
                              disabled={selectedInvoice.ocrStatus === 'Confirmed'}
                              onChange={(e) => {
                                const next = [...reviewLines];
                                next[idx] = { ...line, description: e.target.value };
                                setReviewLines(next);
                              }}
                              className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                            />
                          </td>
                          <td className="py-2 pr-2">
                            <select
                              value={line.matchedItemId}
                              disabled={selectedInvoice.ocrStatus === 'Confirmed'}
                              onChange={(e) => {
                                const next = [...reviewLines];
                                next[idx] = { ...line, matchedItemId: e.target.value };
                                setReviewLines(next);
                              }}
                              className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                            >
                              <option value="">Free-form (No Catalog Link)</option>
                              {catalogItems.map((ci) => (
                                <option key={ci.id} value={ci.id}>
                                  {ci.name} (${ci.defaultPrice})
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="py-2 pr-2 text-right">
                            <input
                              type="number"
                              step="0.01"
                              value={line.quantity}
                              disabled={selectedInvoice.ocrStatus === 'Confirmed'}
                              onChange={(e) => {
                                const next = [...reviewLines];
                                next[idx] = { ...line, quantity: Number(e.target.value) };
                                setReviewLines(next);
                              }}
                              className="w-16 px-2 py-1 text-right font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                            />
                          </td>
                          <td className="py-2 pr-2 text-right">
                            <input
                              type="number"
                              step="0.01"
                              value={line.unitPrice}
                              disabled={selectedInvoice.ocrStatus === 'Confirmed'}
                              onChange={(e) => {
                                const next = [...reviewLines];
                                next[idx] = { ...line, unitPrice: Number(e.target.value) };
                                setReviewLines(next);
                              }}
                              className="w-20 px-2 py-1 text-right font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                            />
                          </td>
                          <td className="py-2 text-right font-mono">
                            <span className={line.confidence < 0.75 ? 'text-amber-600 font-semibold' : 'text-slate-500'}>
                              {Math.round(line.confidence * 100)}%
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {selectedInvoice.rawText && (
                <details className="text-xs text-slate-500">
                  <summary className="cursor-pointer font-medium">View Raw OCR Audit Text</summary>
                  <pre className="mt-2 p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 whitespace-pre-wrap font-mono text-[11px]">
                    {selectedInvoice.rawText}
                  </pre>
                </details>
              )}

              {selectedInvoice.ocrStatus === 'ReviewReady' && canEdit && (
                <div className="flex items-center justify-end pt-3 border-t border-slate-200 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={handleConfirm}
                    className="px-5 py-2 text-sm font-medium rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white whitespace-nowrap shrink-0"
                  >
                    Confirm & Create Expenses
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

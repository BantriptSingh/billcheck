import { useEffect, useState, type FormEvent } from 'react';
import { Plus, X } from 'lucide-react';
import type { InvoiceLineItemV2, InvoiceRecord } from '../types/invoice';
import { paiseToRupeesString, rupeesToPaise } from '../lib/verification';

export interface EditedInvoicePayload {
  supplierName: string;
  supplierGstin: string;
  invoiceNumber: string;
  invoiceDate: string;
  dueDate: string;
  poNumber: string;
  subtotalPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  taxPaise: number;
  taxRate: number;
  totalPaise: number;
  lineItems: InvoiceLineItemV2[];
}

interface DraftLine {
  key: string;
  description: string;
  qty: string;
  unitPriceRupees: string;
  lineTotalRupees: string;
  gstRate: string;
}

interface EditInvoiceSheetProps {
  open: boolean;
  invoice: InvoiceRecord;
  onClose: () => void;
  onSave: (edits: EditedInvoicePayload) => Promise<void>;
}

export function EditInvoiceSheet({ open, invoice, onClose, onSave }: EditInvoiceSheetProps) {
  const [supplierName, setSupplierName] = useState(invoice.supplierName || '');
  const [supplierGstin, setSupplierGstin] = useState(invoice.supplierGstin || '');
  const [invoiceNumber, setInvoiceNumber] = useState(invoice.invoiceNumber || '');
  const [poNumber, setPoNumber] = useState(invoice.poNumber || '');
  const [invoiceDate, setInvoiceDate] = useState(invoice.invoiceDate || '');
  const [dueDate, setDueDate] = useState(invoice.dueDate || '');

  const [subtotalRupees, setSubtotalRupees] = useState(paiseToRupeesString(invoice.subtotalPaise));
  const [cgstRupees, setCgstRupees] = useState(paiseToRupeesString(invoice.cgstPaise));
  const [sgstRupees, setSgstRupees] = useState(paiseToRupeesString(invoice.sgstPaise));
  const [igstRupees, setIgstRupees] = useState(paiseToRupeesString(invoice.igstPaise));
  const [taxRate, setTaxRate] = useState(String(invoice.taxRate ?? 0));
  const [totalRupees, setTotalRupees] = useState(paiseToRupeesString(invoice.totalPaise));

  const [lines, setLines] = useState<DraftLine[]>(() =>
    (invoice.lineItems || []).map((li, idx) => ({
      key: `line-${idx + 1}`,
      description: li.description || '',
      qty: li.qty || '1',
      unitPriceRupees: paiseToRupeesString(li.unitPricePaise),
      lineTotalRupees: paiseToRupeesString(li.amountPaise),
      gstRate: String(li.gstRate ?? invoice.taxRate ?? 0),
    }))
  );

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const updateLine = (idx: number, patch: Partial<DraftLine>) => {
    setLines((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  };

  const addLine = () => {
    setLines((prev) => [
      ...prev,
      {
        key: `line-${Date.now()}-${prev.length + 1}`,
        description: '',
        qty: '1',
        unitPriceRupees: '',
        lineTotalRupees: '',
        gstRate: taxRate || '18',
      },
    ]);
  };

  const removeLine = (idx: number) => {
    setLines((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanSupplier = supplierName.trim();
    if (!cleanSupplier) {
      setError('Enter the supplier name shown on the invoice.');
      return;
    }

    const cgstPaise = Math.max(0, rupeesToPaise(cgstRupees));
    const sgstPaise = Math.max(0, rupeesToPaise(sgstRupees));
    const igstPaise = Math.max(0, rupeesToPaise(igstRupees));
    const subtotalPaise = Math.max(0, rupeesToPaise(subtotalRupees));
    const totalPaise = Math.max(0, rupeesToPaise(totalRupees));
    const taxPaise = cgstPaise + sgstPaise + igstPaise;

    const mappedLines: InvoiceLineItemV2[] = lines
      .filter((l) => l.description.trim().length > 0)
      .map((l) => ({
        description: l.description.trim().slice(0, 200),
        qty: String(Math.max(0, Number(l.qty) || 0)),
        unitPricePaise: Math.max(0, rupeesToPaise(l.unitPriceRupees)),
        amountPaise: Math.max(0, rupeesToPaise(l.lineTotalRupees)),
        gstRate: Math.max(0, Math.min(50, Number(l.gstRate) || 0)),
      }));

    setSaving(true);
    setError(null);
    try {
      await onSave({
        supplierName: cleanSupplier,
        supplierGstin: supplierGstin.trim().toUpperCase(),
        invoiceNumber: invoiceNumber.trim(),
        invoiceDate: invoiceDate.trim(),
        dueDate: dueDate.trim(),
        poNumber: poNumber.trim(),
        subtotalPaise,
        cgstPaise,
        sgstPaise,
        igstPaise,
        taxPaise,
        taxRate: Math.max(0, Math.min(50, Number(taxRate) || 0)),
        totalPaise,
        lineItems: mappedLines,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save changes. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex items-end md:flex-row md:justify-end">
      <div
        className="fixed inset-0 bg-on-background/40 animate-fade-in"
        onClick={onClose}
        aria-hidden="true"
      />
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-invoice-title"
        className="relative z-50 w-full md:w-[520px] md:h-full max-h-[92vh] md:max-h-full overflow-y-auto bg-surface border-t-2 md:border-t-0 md:border-l-2 border-outline rounded-t-xl md:rounded-none p-lg md:p-xl flex flex-col gap-md animate-sheet-up md:animate-panel-in"
      >
        <div className="flex items-center justify-between gap-md">
          <h2 id="edit-invoice-title" className="font-headline text-title-lg text-on-surface">
            Edit read details
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close edit sheet"
            className="inline-flex items-center justify-center w-11 h-11 rounded-full border border-outline-subtle text-on-surface hover:bg-surface-container shrink-0"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <p className="font-body text-body-md text-on-surface-variant">
          Fix any misread field from the invoice paper. BillCheck will re-run all checks automatically.
        </p>

        <form onSubmit={handleSubmit} className="flex flex-col gap-md">
          <div className="flex flex-col gap-xs">
            <label htmlFor="edit-sup-name" className="font-label text-label-sm text-on-surface">
              Supplier name
            </label>
            <input
              id="edit-sup-name"
              type="text"
              required
              value={supplierName}
              onChange={(e) => setSupplierName(e.target.value)}
              className="w-full min-h-[48px] rounded-md bg-background mode-frame px-md font-body text-[16px] text-on-background"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-sm">
            <div className="flex flex-col gap-xs">
              <label htmlFor="edit-sup-gstin" className="font-label text-label-sm text-on-surface">
                Supplier GSTIN
              </label>
              <input
                id="edit-sup-gstin"
                type="text"
                maxLength={15}
                value={supplierGstin}
                onChange={(e) => setSupplierGstin(e.target.value.toUpperCase())}
                className="w-full min-h-[48px] rounded-md bg-background mode-frame px-md font-body text-[16px] text-on-background uppercase"
              />
            </div>

            <div className="flex flex-col gap-xs">
              <label htmlFor="edit-inv-no" className="font-label text-label-sm text-on-surface">
                Invoice number
              </label>
              <input
                id="edit-inv-no"
                type="text"
                value={invoiceNumber}
                onChange={(e) => setInvoiceNumber(e.target.value)}
                className="w-full min-h-[48px] rounded-md bg-background mode-frame px-md font-body text-[16px] text-on-background"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-sm">
            <div className="flex flex-col gap-xs">
              <label htmlFor="edit-inv-date" className="font-label text-label-sm text-on-surface">
                Invoice date
              </label>
              <input
                id="edit-inv-date"
                type="date"
                value={invoiceDate}
                onChange={(e) => setInvoiceDate(e.target.value)}
                className="w-full min-h-[48px] rounded-md bg-background mode-frame px-md font-body text-[16px] text-on-background tabular-nums"
              />
            </div>

            <div className="flex flex-col gap-xs">
              <label htmlFor="edit-due-date" className="font-label text-label-sm text-on-surface">
                Payment due date
              </label>
              <input
                id="edit-due-date"
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full min-h-[48px] rounded-md bg-background mode-frame px-md font-body text-[16px] text-on-background tabular-nums"
              />
            </div>
          </div>

          <div className="flex flex-col gap-xs">
            <label htmlFor="edit-po-no" className="font-label text-label-sm text-on-surface">
              Order (PO) number
            </label>
            <input
              id="edit-po-no"
              type="text"
              value={poNumber}
              onChange={(e) => setPoNumber(e.target.value)}
              className="w-full min-h-[48px] rounded-md bg-background mode-frame px-md font-body text-[16px] text-on-background"
            />
          </div>

          {/* Totals section */}
          <div className="pt-sm border-t border-outline-subtle flex flex-col gap-sm">
            <h3 className="font-headline text-title-md text-on-surface">
              Amounts ({invoice.currencySymbol || '₹'})
            </h3>

            <div className="grid grid-cols-2 gap-sm">
              <div className="flex flex-col gap-xs">
                <label htmlFor="edit-subtotal" className="font-label text-label-sm text-on-surface-variant">
                  Subtotal
                </label>
                <input
                  id="edit-subtotal"
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0"
                  value={subtotalRupees}
                  onChange={(e) => setSubtotalRupees(e.target.value)}
                  className="w-full min-h-[48px] rounded-md bg-background mode-frame px-md font-body text-[16px] text-on-background tabular-nums"
                />
              </div>

              <div className="flex flex-col gap-xs">
                <label htmlFor="edit-total" className="font-label text-label-sm text-on-surface-variant">
                  Grand total
                </label>
                <input
                  id="edit-total"
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0"
                  value={totalRupees}
                  onChange={(e) => setTotalRupees(e.target.value)}
                  className="w-full min-h-[48px] rounded-md bg-background mode-frame px-md font-body text-[16px] text-on-background tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-sm">
              <div className="flex flex-col gap-xs">
                <label htmlFor="edit-cgst" className="font-label text-label-sm text-on-surface-variant">
                  CGST
                </label>
                <input
                  id="edit-cgst"
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0"
                  value={cgstRupees}
                  onChange={(e) => setCgstRupees(e.target.value)}
                  className="w-full min-h-[48px] rounded-md bg-background mode-frame px-sm font-body text-[16px] text-on-background tabular-nums"
                />
              </div>

              <div className="flex flex-col gap-xs">
                <label htmlFor="edit-sgst" className="font-label text-label-sm text-on-surface-variant">
                  SGST
                </label>
                <input
                  id="edit-sgst"
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0"
                  value={sgstRupees}
                  onChange={(e) => setSgstRupees(e.target.value)}
                  className="w-full min-h-[48px] rounded-md bg-background mode-frame px-sm font-body text-[16px] text-on-background tabular-nums"
                />
              </div>

              <div className="flex flex-col gap-xs">
                <label htmlFor="edit-igst" className="font-label text-label-sm text-on-surface-variant">
                  IGST
                </label>
                <input
                  id="edit-igst"
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0"
                  value={igstRupees}
                  onChange={(e) => setIgstRupees(e.target.value)}
                  className="w-full min-h-[48px] rounded-md bg-background mode-frame px-sm font-body text-[16px] text-on-background tabular-nums"
                />
              </div>

              <div className="flex flex-col gap-xs">
                <label htmlFor="edit-tax-rate" className="font-label text-label-sm text-on-surface-variant">
                  GST %
                </label>
                <input
                  id="edit-tax-rate"
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0"
                  max="50"
                  value={taxRate}
                  onChange={(e) => setTaxRate(e.target.value)}
                  className="w-full min-h-[48px] rounded-md bg-background mode-frame px-sm font-body text-[16px] text-on-background tabular-nums"
                />
              </div>
            </div>
          </div>

          {/* Line items */}
          <div className="pt-sm border-t border-outline-subtle flex flex-col gap-sm">
            <h3 className="font-headline text-title-md text-on-surface">
              Line items ({lines.length})
            </h3>
            <div className="flex flex-col divide-y divide-outline-subtle">
              {lines.map((line, idx) => (
                <div key={line.key} className="py-sm flex flex-col gap-sm">
                  <div className="flex items-center justify-between gap-sm">
                    <span className="font-label text-label-sm text-on-surface-variant">
                      Item {idx + 1}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeLine(idx)}
                      className="min-h-[44px] font-label text-label-sm text-status-serious underline underline-offset-4"
                    >
                      Remove
                    </button>
                  </div>

                  <input
                    type="text"
                    aria-label={`Line item ${idx + 1} description`}
                    value={line.description}
                    onChange={(e) => updateLine(idx, { description: e.target.value })}
                    placeholder="Item description"
                    className="w-full min-h-[48px] rounded-md bg-background mode-frame px-md font-body text-[16px] text-on-background"
                  />

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-xs">
                    <div className="flex flex-col gap-xs">
                      <label className="font-label text-[12px] text-on-surface-variant">Qty</label>
                      <input
                        type="number"
                        inputMode="decimal"
                        step="any"
                        min="0"
                        value={line.qty}
                        onChange={(e) => updateLine(idx, { qty: e.target.value })}
                        className="w-full min-h-[44px] rounded-md bg-background mode-frame px-sm font-body text-[16px] text-on-background tabular-nums"
                      />
                    </div>
                    <div className="flex flex-col gap-xs">
                      <label className="font-label text-[12px] text-on-surface-variant">Rate</label>
                      <input
                        type="number"
                        inputMode="decimal"
                        step="0.01"
                        min="0"
                        value={line.unitPriceRupees}
                        onChange={(e) => updateLine(idx, { unitPriceRupees: e.target.value })}
                        className="w-full min-h-[44px] rounded-md bg-background mode-frame px-sm font-body text-[16px] text-on-background tabular-nums"
                      />
                    </div>
                    <div className="flex flex-col gap-xs">
                      <label className="font-label text-[12px] text-on-surface-variant">Amount</label>
                      <input
                        type="number"
                        inputMode="decimal"
                        step="0.01"
                        min="0"
                        value={line.lineTotalRupees}
                        onChange={(e) => updateLine(idx, { lineTotalRupees: e.target.value })}
                        className="w-full min-h-[44px] rounded-md bg-background mode-frame px-sm font-body text-[16px] text-on-background tabular-nums"
                      />
                    </div>
                    <div className="flex flex-col gap-xs">
                      <label className="font-label text-[12px] text-on-surface-variant">GST %</label>
                      <input
                        type="number"
                        inputMode="decimal"
                        step="any"
                        min="0"
                        max="50"
                        value={line.gstRate}
                        onChange={(e) => updateLine(idx, { gstRate: e.target.value })}
                        className="w-full min-h-[44px] rounded-md bg-background mode-frame px-sm font-body text-[16px] text-on-background tabular-nums"
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <button
              type="button"
              onClick={addLine}
              className="self-start min-h-[44px] inline-flex items-center gap-xs font-label text-label-sm text-on-surface underline underline-offset-4"
            >
              <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Add line item</span>
            </button>
          </div>

          {error && (
            <p role="alert" className="font-body text-label-sm text-status-serious">
              {error}
            </p>
          )}

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-md pt-sm">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center justify-center min-h-[52px] px-xl rounded-full bg-primary text-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-60 btn-pop"
            >
              {saving ? 'Re-checking...' : 'Save and re-check'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center justify-center min-h-[52px] px-lg rounded-full bg-surface text-on-surface mode-frame font-label text-label-lg hover:bg-surface-container"
            >
              Cancel
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

import { useEffect, useState, type FormEvent } from 'react';
import { Plus, X } from 'lucide-react';
import type { InvoiceRecord, SupplierV2 } from '../types/invoice';
import { paiseToRupeesString, rupeesToPaise } from '../lib/verification';

interface DraftOrderItem {
  itemId: string;
  description: string;
  orderedQty: string;
  deliveredQty: string;
  unitPriceRupees: string;
  gstRate: string;
}

export interface SaveOrderInput {
  poNumber: string;
  supplierName: string;
  supplierGstin: string;
  items: Array<{
    itemId: string;
    description: string;
    orderedQty: string;
    unitPricePaise: number;
    gstRate: number;
  }>;
  deliveredItems: Array<{
    itemId: string;
    deliveredQty: string;
  }>;
}

interface AddOrderModalProps {
  open: boolean;
  invoice: InvoiceRecord | null;
  suppliers?: SupplierV2[];
  defaultGstRate: number;
  onClose: () => void;
  onSave: (input: SaveOrderInput) => Promise<void>;
}

export function AddOrderModal({
  open,
  invoice,
  suppliers = [],
  defaultGstRate,
  onClose,
  onSave,
}: AddOrderModalProps) {
  const initialItems: DraftOrderItem[] =
    invoice && invoice.lineItems.length > 0
      ? invoice.lineItems.map((li, idx) => ({
          itemId: `item-${idx + 1}`,
          description: li.description || '',
          orderedQty: li.qty || '',
          deliveredQty: li.qty || '',
          unitPriceRupees: li.unitPricePaise > 0 ? paiseToRupeesString(li.unitPricePaise) : '',
          gstRate: String(li.gstRate || invoice.taxRate || defaultGstRate || 18),
        }))
      : [
          {
            itemId: 'item-1',
            description: '',
            orderedQty: '',
            deliveredQty: '',
            unitPriceRupees: '',
            gstRate: String(invoice?.taxRate || defaultGstRate || 18),
          },
        ];

  const [supplierName, setSupplierName] = useState(invoice?.supplierName || '');
  const [supplierGstin, setSupplierGstin] = useState(invoice?.supplierGstin || '');
  const [poNumber, setPoNumber] = useState(invoice?.poNumber || '');
  const [items, setItems] = useState<DraftOrderItem[]>(initialItems);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeSuppliers = suppliers.filter((s) => !s.mergedIntoSupplierId);
  const currencySymbol = invoice?.currencySymbol || '₹';

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleSelectSavedSupplier = (supId: string) => {
    const found = activeSuppliers.find((s) => s.id === supId);
    if (!found) return;
    setSupplierName(found.name);
    if (found.gstin) setSupplierGstin(found.gstin);
  };

  const updateItem = (idx: number, patch: Partial<DraftOrderItem>) => {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  };

  const addRow = () => {
    setItems((prev) => [
      ...prev,
      {
        itemId: `item-${prev.length + 1}`,
        description: '',
        orderedQty: '',
        deliveredQty: '',
        unitPriceRupees: '',
        gstRate: String(invoice?.taxRate || defaultGstRate || 18),
      },
    ]);
  };

  const removeRow = (idx: number) => {
    setItems((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanSupplier = supplierName.trim();
    if (!cleanSupplier) {
      setError('Enter the supplier name for this order.');
      return;
    }
    if (items.length === 0 || items.some((i) => !i.description.trim())) {
      setError('Every order item needs a name.');
      return;
    }

    const mappedItems = items.map((it, idx) => ({
      itemId: it.itemId || `item-${idx + 1}`,
      description: it.description.trim(),
      orderedQty: String(Math.max(0, Number(it.orderedQty) || 0)),
      unitPricePaise: Math.max(0, rupeesToPaise(it.unitPriceRupees)),
      gstRate: Math.max(0, Math.min(50, Number(it.gstRate) || 0)),
    }));

    const deliveredItems = items
      .map((it, idx) => ({
        itemId: it.itemId || `item-${idx + 1}`,
        deliveredQty: String(Math.max(0, Number(it.deliveredQty) || 0)),
      }))
      .filter((d) => Number(d.deliveredQty) > 0);

    setSaving(true);
    setError(null);
    try {
      await onSave({
        poNumber: poNumber.trim(),
        supplierName: cleanSupplier,
        supplierGstin: supplierGstin.trim().toUpperCase(),
        items: mappedItems,
        deliveredItems,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the order. Please try again.');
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
        aria-labelledby="add-order-title"
        className="relative z-50 w-full md:w-[480px] md:h-full max-h-[92vh] md:max-h-full overflow-y-auto bg-surface border-t-2 md:border-t-0 md:border-l-2 border-outline rounded-t-xl md:rounded-none p-lg md:p-xl flex flex-col gap-md animate-sheet-up md:animate-panel-in"
      >
        <div className="flex items-center justify-between gap-md">
          <h2 id="add-order-title" className="font-headline text-title-lg text-on-surface">
            {invoice ? 'Add the order' : 'New purchase order'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex items-center justify-center w-11 h-11 rounded-full border border-outline-subtle text-on-surface hover:bg-surface-container shrink-0"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <p className="font-body text-body-md text-on-surface-variant">
          {invoice
            ? `For ${invoice.supplierName || 'this supplier'}. Saves the order and received quantities, then re-checks this invoice.`
            : 'Save agreed prices and quantities ahead of time. You can record partial deliveries anytime.'}
        </p>

        <form onSubmit={handleSubmit} className="flex flex-col gap-md">
          {!invoice && (
            <>
              {activeSuppliers.length > 0 && (
                <div className="flex flex-col gap-xs">
                  <label htmlFor="po-saved-supplier" className="font-label text-label-sm text-on-surface">
                    Pick saved supplier (optional)
                  </label>
                  <select
                    id="po-saved-supplier"
                    defaultValue=""
                    onChange={(e) => handleSelectSavedSupplier(e.target.value)}
                    className="w-full min-h-[48px] rounded-md bg-background mode-frame px-md font-body text-[16px] text-on-background"
                  >
                    <option value="">Choose a saved supplier...</option>
                    {activeSuppliers.map((sup) => (
                      <option key={sup.id} value={sup.id}>
                        {sup.name} {sup.gstin ? `(${sup.gstin})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="flex flex-col gap-xs">
                <label htmlFor="po-supplier-name" className="font-label text-label-sm text-on-surface">
                  Supplier name
                </label>
                <input
                  id="po-supplier-name"
                  type="text"
                  required
                  value={supplierName}
                  onChange={(e) => setSupplierName(e.target.value)}
                  placeholder="Supplier business name"
                  className="w-full min-h-[48px] rounded-md bg-background mode-frame px-md font-body text-[16px] text-on-background"
                />
              </div>

              <div className="flex flex-col gap-xs">
                <label htmlFor="po-supplier-gstin" className="font-label text-label-sm text-on-surface">
                  Supplier GSTIN (optional)
                </label>
                <input
                  id="po-supplier-gstin"
                  type="text"
                  maxLength={15}
                  value={supplierGstin}
                  onChange={(e) => setSupplierGstin(e.target.value.toUpperCase())}
                  placeholder="15-character GSTIN"
                  className="w-full min-h-[48px] rounded-md bg-background mode-frame px-md font-body text-[16px] text-on-background uppercase"
                />
              </div>
            </>
          )}

          <div className="flex flex-col gap-xs">
            <label htmlFor="po-number" className="font-label text-label-sm text-on-surface">
              Order number (optional)
            </label>
            <input
              id="po-number"
              type="text"
              value={poNumber}
              onChange={(e) => setPoNumber(e.target.value)}
              placeholder="Order number on your PO"
              className="w-full min-h-[48px] rounded-md bg-background mode-frame px-md font-body text-[16px] text-on-background"
            />
          </div>

          <div className="flex flex-col divide-y divide-outline-subtle border-t border-outline-subtle">
            {items.map((item, idx) => (
              <div key={item.itemId} className="py-md flex flex-col gap-sm">
                <div className="flex items-center justify-between gap-sm">
                  <span className="font-label text-label-sm text-on-surface">
                    Item {idx + 1}
                  </span>
                  {items.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeRow(idx)}
                      className="min-h-[44px] font-label text-label-sm text-status-serious underline underline-offset-4"
                    >
                      Remove
                    </button>
                  )}
                </div>

                <input
                  type="text"
                  required
                  aria-label={`Item ${idx + 1} name`}
                  value={item.description}
                  onChange={(e) => updateItem(idx, { description: e.target.value })}
                  placeholder="Item name"
                  className="w-full min-h-[48px] rounded-md bg-background mode-frame px-md font-body text-[16px] text-on-background"
                />

                <div className="grid grid-cols-2 gap-sm">
                  <div className="flex flex-col gap-xs">
                    <label className="font-label text-label-sm text-on-surface-variant">
                      Ordered qty
                    </label>
                    <input
                      type="number"
                      inputMode="decimal"
                      min="0"
                      step="any"
                      required
                      value={item.orderedQty}
                      onChange={(e) => updateItem(idx, { orderedQty: e.target.value })}
                      className="w-full min-h-[48px] rounded-md bg-background mode-frame px-md font-body text-[16px] text-on-background tabular-nums"
                    />
                  </div>

                  <div className="flex flex-col gap-xs">
                    <label className="font-label text-label-sm text-on-surface-variant">
                      Received so far
                    </label>
                    <input
                      type="number"
                      inputMode="decimal"
                      min="0"
                      step="any"
                      value={item.deliveredQty}
                      onChange={(e) => updateItem(idx, { deliveredQty: e.target.value })}
                      className="w-full min-h-[48px] rounded-md bg-background mode-frame px-md font-body text-[16px] text-on-background tabular-nums"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-sm">
                  <div className="flex flex-col gap-xs">
                    <label className="font-label text-label-sm text-on-surface-variant">
                      Agreed price each ({currencySymbol})
                    </label>
                    <input
                      type="number"
                      inputMode="decimal"
                      min="0"
                      step="0.01"
                      required
                      value={item.unitPriceRupees}
                      onChange={(e) => updateItem(idx, { unitPriceRupees: e.target.value })}
                      className="w-full min-h-[48px] rounded-md bg-background mode-frame px-md font-body text-[16px] text-on-background tabular-nums"
                    />
                  </div>

                  <div className="flex flex-col gap-xs">
                    <label className="font-label text-label-sm text-on-surface-variant">
                      GST rate (%)
                    </label>
                    <input
                      type="number"
                      inputMode="decimal"
                      min="0"
                      max="50"
                      step="any"
                      value={item.gstRate}
                      onChange={(e) => updateItem(idx, { gstRate: e.target.value })}
                      className="w-full min-h-[48px] rounded-md bg-background mode-frame px-md font-body text-[16px] text-on-background tabular-nums"
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={addRow}
            className="self-start min-h-[44px] inline-flex items-center gap-xs font-label text-label-sm text-on-surface underline underline-offset-4"
          >
            <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Add another item</span>
          </button>

          {error && (
            <p role="alert" className="font-body text-label-sm text-status-serious">
              {error}
            </p>
          )}

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-md pt-xs">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center justify-center min-h-[52px] px-xl rounded-full bg-primary text-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-60 btn-pop"
            >
              {saving ? 'Saving...' : invoice ? 'Save and re-check' : 'Save order'}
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

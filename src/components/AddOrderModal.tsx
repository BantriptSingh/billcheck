import { useState, type FormEvent } from 'react';
import type { InvoiceRecord } from '../types/invoice';

interface AddOrderModalProps {
  open: boolean;
  invoice: InvoiceRecord;
  defaultGstRate: number;
  onClose: () => void;
  onSave: (order: {
    poNumber: string;
    supplierName: string;
    itemDescription: string;
    orderedQty: number;
    receivedQty: number;
    unitPrice: number;
    gstRate: number;
  }) => Promise<void>;
}

export function AddOrderModal({
  open,
  invoice,
  defaultGstRate,
  onClose,
  onSave,
}: AddOrderModalProps) {
  const firstItem = invoice.lineItems[0];
  const [poNumber, setPoNumber] = useState(invoice.poNumber || '');
  const [itemDescription, setItemDescription] = useState(firstItem?.description || '');
  const [orderedQty, setOrderedQty] = useState(firstItem?.numericQty ? String(firstItem.numericQty) : '');
  const [receivedQty, setReceivedQty] = useState(firstItem?.numericQty ? String(firstItem.numericQty) : '');
  const [unitPrice, setUnitPrice] = useState(firstItem?.numericRate ? String(firstItem.numericRate) : '');
  const [gstRate, setGstRate] = useState(String(invoice.taxRate || defaultGstRate || 18));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!itemDescription.trim()) {
      setError('Please enter what you ordered.');
      return;
    }
    const oq = Number(orderedQty);
    const rq = Number(receivedQty);
    const up = Number(unitPrice);
    const gr = Number(gstRate);
    if (!Number.isFinite(oq) || oq < 0 || !Number.isFinite(rq) || rq < 0 || !Number.isFinite(up) || up < 0) {
      setError('Quantities and price must be zero or positive numbers.');
      return;
    }
    if (!Number.isFinite(gr) || gr < 0 || gr > 28) {
      setError('GST rate must be between 0% and 28%.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await onSave({
        poNumber: poNumber.trim(),
        supplierName: invoice.supplierName,
        itemDescription: itemDescription.trim(),
        orderedQty: oq,
        receivedQty: rq,
        unitPrice: up,
        gstRate: gr,
      });
      onClose();
    } catch {
      setError('Could not save the order. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex items-end md:items-center justify-center">
      <div
        className="fixed inset-0 bg-primary/40 animate-fade-in"
        onClick={onClose}
        aria-hidden="true"
      />
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-order-title"
        className="relative z-50 w-full md:max-w-[32rem] max-h-[90vh] overflow-y-auto bg-surface border-t-2 md:border border-outline rounded-t-xl md:rounded-lg p-lg md:p-xl flex flex-col gap-md card-pop animate-sheet-up md:animate-fade-in"
      >
        <div className="flex items-center justify-between gap-md">
          <h2 id="add-order-title" className="font-headline text-title-lg text-on-surface">
            Add the order
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-surface text-on-surface border border-outline-subtle hover:bg-surface-container shrink-0"
          >
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
              close
            </span>
          </button>
        </div>

        <p className="font-body text-body-md text-on-surface-variant">
          For {invoice.supplierName}. We will re-check price and quantity right away.
        </p>

        <form onSubmit={handleSubmit} className="flex flex-col gap-md">
          <div className="flex flex-col gap-xs">
            <label htmlFor="po-number" className="font-label text-label-sm text-on-surface">
              Order number (optional)
            </label>
            <input
              id="po-number"
              type="text"
              value={poNumber}
              onChange={(e) => setPoNumber(e.target.value)}
              placeholder="e.g. PO-1042"
              className="w-full min-h-[44px] rounded-md bg-background border border-outline px-md font-body text-body-md text-on-background"
            />
          </div>

          <div className="flex flex-col gap-xs">
            <label htmlFor="item-desc" className="font-label text-label-sm text-on-surface">
              Item name
            </label>
            <input
              id="item-desc"
              type="text"
              required
              value={itemDescription}
              onChange={(e) => setItemDescription(e.target.value)}
              placeholder="e.g. Steel brackets"
              className="w-full min-h-[44px] rounded-md bg-background border border-outline px-md font-body text-body-md text-on-background"
            />
          </div>

          <div className="grid grid-cols-2 gap-md">
            <div className="flex flex-col gap-xs">
              <label htmlFor="ordered-qty" className="font-label text-label-sm text-on-surface">
                Ordered qty
              </label>
              <input
                id="ordered-qty"
                type="number"
                min="0"
                step="any"
                required
                value={orderedQty}
                onChange={(e) => setOrderedQty(e.target.value)}
                className="w-full min-h-[44px] rounded-md bg-background border border-outline px-md font-body text-body-md text-on-background tabular-nums"
              />
            </div>

            <div className="flex flex-col gap-xs">
              <label htmlFor="received-qty" className="font-label text-label-sm text-on-surface">
                Received qty
              </label>
              <input
                id="received-qty"
                type="number"
                min="0"
                step="any"
                required
                value={receivedQty}
                onChange={(e) => setReceivedQty(e.target.value)}
                className="w-full min-h-[44px] rounded-md bg-background border border-outline px-md font-body text-body-md text-on-background tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-md">
            <div className="flex flex-col gap-xs">
              <label htmlFor="unit-price" className="font-label text-label-sm text-on-surface">
                Agreed price each ({invoice.currencySymbol})
              </label>
              <input
                id="unit-price"
                type="number"
                min="0"
                step="any"
                required
                value={unitPrice}
                onChange={(e) => setUnitPrice(e.target.value)}
                className="w-full min-h-[44px] rounded-md bg-background border border-outline px-md font-body text-body-md text-on-background tabular-nums"
              />
            </div>

            <div className="flex flex-col gap-xs">
              <label htmlFor="order-gst" className="font-label text-label-sm text-on-surface">
                GST rate (%)
              </label>
              <input
                id="order-gst"
                type="number"
                min="0"
                max="28"
                step="any"
                value={gstRate}
                onChange={(e) => setGstRate(e.target.value)}
                className="w-full min-h-[44px] rounded-md bg-background border border-outline px-md font-body text-body-md text-on-background tabular-nums"
              />
            </div>
          </div>

          {error && (
            <p role="alert" className="font-body text-label-sm text-status-serious">
              {error}
            </p>
          )}

          <div className="flex items-center gap-md pt-xs">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center justify-center min-h-[48px] px-xl rounded-full bg-primary text-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-60 btn-pop"
            >
              {saving ? 'Checking...' : 'Save and re-check'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center justify-center min-h-[48px] px-lg rounded-full bg-surface text-on-surface border border-outline font-label text-label-md hover:bg-surface-container"
            >
              Cancel
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

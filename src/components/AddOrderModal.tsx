import { useState, type FormEvent } from 'react';
import type { InvoiceRecord } from '../types/invoice';
import { paiseToRupeesString, rupeesToPaise } from '../lib/verification';

interface DraftOrderItem {
  itemId: string;
  description: string;
  orderedQty: string;
  deliveredQty: string;
  unitPriceRupees: string;
  gstRate: string;
}

interface AddOrderModalProps {
  open: boolean;
  invoice: InvoiceRecord;
  defaultGstRate: number;
  onClose: () => void;
  onSave: (input: {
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
  }) => Promise<void>;
}

export function AddOrderModal({
  open,
  invoice,
  defaultGstRate,
  onClose,
  onSave,
}: AddOrderModalProps) {
  const initialItems: DraftOrderItem[] =
    invoice.lineItems.length > 0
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
            gstRate: String(invoice.taxRate || defaultGstRate || 18),
          },
        ];

  const [poNumber, setPoNumber] = useState(invoice.poNumber || '');
  const [items, setItems] = useState<DraftOrderItem[]>(initialItems);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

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
        gstRate: String(invoice.taxRate || defaultGstRate || 18),
      },
    ]);
  };

  const removeRow = (idx: number) => {
    setItems((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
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
        supplierName: invoice.supplierName,
        supplierGstin: invoice.supplierGstin,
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
        className="relative z-50 w-full md:max-w-[36rem] max-h-[90vh] overflow-y-auto bg-surface border-t-2 md:border border-outline rounded-t-xl md:rounded-lg p-lg md:p-xl flex flex-col gap-md card-pop animate-sheet-up md:animate-fade-in"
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
          For {invoice.supplierName || 'this supplier'}. The server will save the order and delivery, then re-check this invoice.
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
              placeholder="Order number on your PO"
              className="w-full min-h-[44px] rounded-md bg-background border border-outline px-md font-body text-body-md text-on-background"
            />
          </div>

          <div className="flex flex-col gap-md">
            {items.map((item, idx) => (
              <div
                key={item.itemId}
                className="border border-outline-subtle rounded-md p-md flex flex-col gap-sm bg-background/40"
              >
                <div className="flex items-center justify-between gap-sm">
                  <span className="font-label text-label-sm text-on-surface">
                    Item {idx + 1}
                  </span>
                  {items.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeRow(idx)}
                      className="font-label text-label-sm text-status-serious underline underline-offset-4"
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
                  className="w-full min-h-[44px] rounded-md bg-background border border-outline px-md font-body text-body-md text-on-background"
                />

                <div className="grid grid-cols-2 gap-sm">
                  <div className="flex flex-col gap-xs">
                    <label className="font-label text-label-sm text-on-surface-variant">
                      Ordered qty
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      required
                      value={item.orderedQty}
                      onChange={(e) => updateItem(idx, { orderedQty: e.target.value })}
                      className="w-full min-h-[44px] rounded-md bg-background border border-outline px-md font-body text-body-md text-on-background tabular-nums"
                    />
                  </div>

                  <div className="flex flex-col gap-xs">
                    <label className="font-label text-label-sm text-on-surface-variant">
                      Received qty
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={item.deliveredQty}
                      onChange={(e) => updateItem(idx, { deliveredQty: e.target.value })}
                      className="w-full min-h-[44px] rounded-md bg-background border border-outline px-md font-body text-body-md text-on-background tabular-nums"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-sm">
                  <div className="flex flex-col gap-xs">
                    <label className="font-label text-label-sm text-on-surface-variant">
                      Agreed price each ({invoice.currencySymbol})
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      required
                      value={item.unitPriceRupees}
                      onChange={(e) => updateItem(idx, { unitPriceRupees: e.target.value })}
                      className="w-full min-h-[44px] rounded-md bg-background border border-outline px-md font-body text-body-md text-on-background tabular-nums"
                    />
                  </div>

                  <div className="flex flex-col gap-xs">
                    <label className="font-label text-label-sm text-on-surface-variant">
                      GST rate (%)
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="50"
                      step="any"
                      value={item.gstRate}
                      onChange={(e) => updateItem(idx, { gstRate: e.target.value })}
                      className="w-full min-h-[44px] rounded-md bg-background border border-outline px-md font-body text-body-md text-on-background tabular-nums"
                    />
                  </div>
                </div>
              </div>
            ))}

            <button
              type="button"
              onClick={addRow}
              className="self-start inline-flex items-center gap-xs font-label text-label-sm text-on-surface underline underline-offset-4"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                add
              </span>
              <span>Add another item</span>
            </button>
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

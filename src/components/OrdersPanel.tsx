import { useEffect, useState, type FormEvent } from 'react';
import Decimal from 'decimal.js';
import { PackageCheck, Plus, X } from 'lucide-react';
import type { MemberRole, OrderDeliveryV2, OrderV2 } from '../types/invoice';
import { formatDisplayDate, formatPaise } from '../lib/verification';

interface OrdersPanelProps {
  orders: OrderV2[];
  deliveries: OrderDeliveryV2[];
  userRole: MemberRole;
  onOpenNewOrder: () => void;
  onRecordDelivery: (input: {
    orderId: string;
    receivedDate: string;
    items: Array<{ itemId: string; deliveredQty: string }>;
  }) => Promise<void>;
}

function getTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function getDeliveredByItem(orderId: string, deliveries: OrderDeliveryV2[]): Record<string, Decimal> {
  const map: Record<string, Decimal> = {};
  for (const del of deliveries) {
    if (del.orderId !== orderId) continue;
    for (const item of del.items || []) {
      const prev = map[item.itemId] || new Decimal(0);
      map[item.itemId] = prev.plus(new Decimal(item.deliveredQty || '0'));
    }
  }
  return map;
}

export function OrdersPanel({
  orders,
  deliveries,
  userRole,
  onOpenNewOrder,
  onRecordDelivery,
}: OrdersPanelProps) {
  const [deliveryOrder, setDeliveryOrder] = useState<OrderV2 | null>(null);
  const [receivedDate, setReceivedDate] = useState(getTodayIso());
  const [qtyInputs, setQtyInputs] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canWrite = userRole === 'owner' || userRole === 'reviewer';

  useEffect(() => {
    if (!deliveryOrder) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDeliveryOrder(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [deliveryOrder]);

  const openDeliverySheet = (order: OrderV2) => {
    const deliveredMap = getDeliveredByItem(order.id, deliveries);
    const initial: Record<string, string> = {};
    for (const item of order.items) {
      const ordered = new Decimal(item.orderedQty || '0');
      const already = deliveredMap[item.itemId] || new Decimal(0);
      const remaining = Decimal.max(0, ordered.minus(already));
      initial[item.itemId] = remaining.gt(0) ? remaining.toString() : '';
    }
    setDeliveryOrder(order);
    setReceivedDate(getTodayIso());
    setQtyInputs(initial);
    setError(null);
  };

  const handleSubmitDelivery = async (e: FormEvent) => {
    e.preventDefault();
    if (!deliveryOrder) return;

    const payloadItems = deliveryOrder.items
      .map((item) => ({
        itemId: item.itemId,
        deliveredQty: String(Math.max(0, Number(qtyInputs[item.itemId]) || 0)),
      }))
      .filter((it) => Number(it.deliveredQty) > 0);

    if (payloadItems.length === 0) {
      setError('Enter a received quantity greater than zero for at least one item.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await onRecordDelivery({
        orderId: deliveryOrder.id,
        receivedDate: receivedDate || getTodayIso(),
        items: payloadItems,
      });
      setDeliveryOrder(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save delivery.');
    } finally {
      setSaving(false);
    }
  };

  if (orders.length === 0) {
    return (
      <section className="py-lg border-y border-outline flex flex-col items-start gap-md max-w-[40rem]">
        <h2 className="font-headline text-title-lg text-on-background">
          No purchase orders saved yet
        </h2>
        <p className="font-body text-body-md text-on-surface-variant">
          Save purchase orders to check supplier prices, delivered quantities, and partial shipments automatically against every invoice.
        </p>
        {canWrite ? (
          <button
            type="button"
            onClick={onOpenNewOrder}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-sm min-h-[52px] px-xl rounded-full bg-primary text-on-primary font-label text-label-lg hover:opacity-90 btn-pop"
          >
            <Plus className="w-5 h-5 shrink-0" aria-hidden="true" />
            <span>New order</span>
          </button>
        ) : (
          <p className="font-body text-label-sm text-on-surface-variant">
            You have viewer access. Ask an owner or reviewer to add a purchase order.
          </p>
        )}
      </section>
    );
  }

  return (
    <>
      <div className="flex flex-col gap-md">
        <div className="flex flex-wrap items-center justify-between gap-sm">
          <p className="font-body text-body-md text-on-surface-variant">
            {orders.length} saved {orders.length === 1 ? 'order' : 'orders'} · {deliveries.length}{' '}
            {deliveries.length === 1 ? 'delivery' : 'deliveries'} recorded
          </p>
          {canWrite && (
            <button
              type="button"
              onClick={onOpenNewOrder}
              className="inline-flex items-center justify-center gap-xs min-h-[44px] px-lg rounded-full bg-primary text-on-primary font-label text-label-sm hover:opacity-90 btn-pop"
            >
              <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>New order</span>
            </button>
          )}
        </div>

        <section
          className="flex flex-col divide-y divide-outline-subtle border-y border-outline"
          aria-label="Purchase orders and deliveries"
        >
          {orders.map((order) => {
            const orderDeliveries = deliveries.filter((d) => d.orderId === order.id);
            const deliveredMap = getDeliveredByItem(order.id, deliveries);

            return (
              <article key={order.id} className="py-md flex flex-col gap-md">
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-sm">
                  <div className="flex flex-col gap-xs min-w-0">
                    <h2 className="font-title text-title-md text-on-surface break-words">
                      {order.poNumber ? `PO ${order.poNumber}` : 'Purchase order'} · {order.supplierName}
                    </h2>
                    <p className="font-body text-label-sm text-on-surface-variant tabular-nums">
                      {order.items.length} {order.items.length === 1 ? 'item' : 'items'} ·{' '}
                      {orderDeliveries.length}{' '}
                      {orderDeliveries.length === 1 ? 'delivery' : 'deliveries'}
                      {orderDeliveries.length > 0 && orderDeliveries[0].receivedDate
                        ? ` · Last received ${formatDisplayDate(orderDeliveries[0].receivedDate)}`
                        : ''}
                    </p>
                  </div>

                  {canWrite && (
                    <button
                      type="button"
                      onClick={() => openDeliverySheet(order)}
                      className="self-start inline-flex items-center justify-center gap-xs min-h-[44px] px-md rounded-full bg-surface text-on-surface mode-frame font-label text-label-sm hover:bg-surface-container shrink-0"
                    >
                      <PackageCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>Record delivery</span>
                    </button>
                  )}
                </div>

                {/* Per-item Ordered / Received / Billed breakdown — simple ruled rows on phone */}
                <div className="flex flex-col divide-y divide-outline-subtle border-t border-outline-subtle">
                  {order.items.map((item) => {
                    const deliveredQty = (deliveredMap[item.itemId] || new Decimal(0)).toString();
                    return (
                      <div
                        key={item.itemId}
                        className="py-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-xs"
                      >
                        <div className="flex flex-col gap-0.5 min-w-0">
                          <span className="font-body text-body-md text-on-surface break-words">
                            {item.description}
                          </span>
                          <span className="font-body text-label-sm text-on-surface-variant tabular-nums">
                            {formatPaise(item.unitPricePaise)} each · GST {item.gstRate}%
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-md gap-y-xs font-label text-label-sm text-on-surface tabular-nums shrink-0">
                          <span>Ordered {item.orderedQty}</span>
                          <span>Received {deliveredQty}</span>
                          <span>Billed {item.billedQty || '0'}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </article>
            );
          })}
        </section>
      </div>

      {/* Record Partial Delivery Sheet / Panel */}
      {deliveryOrder && (
        <div className="fixed inset-0 z-40 flex items-end md:flex-row md:justify-end">
          <div
            className="fixed inset-0 bg-on-background/40 animate-fade-in"
            onClick={() => setDeliveryOrder(null)}
            aria-hidden="true"
          />
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="record-delivery-title"
            className="relative z-50 w-full md:w-[460px] md:h-full max-h-[90vh] md:max-h-full overflow-y-auto bg-surface border-t-2 md:border-t-0 md:border-l-2 border-outline rounded-t-xl md:rounded-none p-lg md:p-xl flex flex-col gap-md animate-sheet-up md:animate-panel-in"
          >
            <div className="flex items-start justify-between gap-md">
              <div className="flex flex-col gap-xs min-w-0">
                <h2 id="record-delivery-title" className="font-headline text-title-lg text-on-surface">
                  Record delivery
                </h2>
                <p className="font-body text-label-sm text-on-surface-variant break-words">
                  {deliveryOrder.poNumber ? `PO ${deliveryOrder.poNumber} · ` : ''}
                  {deliveryOrder.supplierName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDeliveryOrder(null)}
                aria-label="Close"
                className="inline-flex items-center justify-center w-11 h-11 rounded-full border border-outline-subtle text-on-surface hover:bg-surface-container shrink-0"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleSubmitDelivery} className="flex flex-col gap-md">
              <div className="flex flex-col gap-xs">
                <label htmlFor="delivery-date" className="font-label text-label-sm text-on-surface">
                  Date received
                </label>
                <input
                  id="delivery-date"
                  type="date"
                  required
                  value={receivedDate}
                  onChange={(e) => setReceivedDate(e.target.value)}
                  className="w-full min-h-[48px] rounded-md bg-background mode-frame px-md font-body text-[16px] text-on-background tabular-nums"
                />
              </div>

              <div className="flex flex-col divide-y divide-outline-subtle border-y border-outline-subtle">
                {deliveryOrder.items.map((item) => {
                  const deliveredMap = getDeliveredByItem(deliveryOrder.id, deliveries);
                  const already = (deliveredMap[item.itemId] || new Decimal(0)).toString();
                  return (
                    <div key={item.itemId} className="py-sm flex flex-col gap-xs">
                      <span className="font-body text-body-md font-bold text-on-surface break-words">
                        {item.description}
                      </span>
                      <span className="font-body text-label-sm text-on-surface-variant tabular-nums">
                        Ordered {item.orderedQty} · Already received {already}
                      </span>
                      <input
                        type="number"
                        inputMode="decimal"
                        min="0"
                        step="any"
                        aria-label={`Quantity received now for ${item.description}`}
                        value={qtyInputs[item.itemId] ?? ''}
                        onChange={(e) =>
                          setQtyInputs((prev) => ({ ...prev, [item.itemId]: e.target.value }))
                        }
                        placeholder="Quantity received in this delivery"
                        className="w-full min-h-[48px] rounded-md bg-background mode-frame px-md font-body text-[16px] text-on-background tabular-nums"
                      />
                    </div>
                  );
                })}
              </div>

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
                  {saving ? 'Saving...' : 'Save delivery'}
                </button>
                <button
                  type="button"
                  onClick={() => setDeliveryOrder(null)}
                  className="inline-flex items-center justify-center min-h-[52px] px-lg rounded-full bg-surface text-on-surface mode-frame font-label text-label-lg hover:bg-surface-container"
                >
                  Cancel
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </>
  );
}

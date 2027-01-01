import { useState } from 'react';
import { Plus, ShieldCheck, X } from 'lucide-react';
import type { InvoiceRecord, MemberRole, SupplierV2 } from '../types/invoice';
import { formatPaise } from '../lib/verification';

interface SuppliersScreenProps {
  suppliers: SupplierV2[];
  invoices: InvoiceRecord[];
  userRole: MemberRole;
  onOpenAdd: () => void;
}

export function SuppliersScreen({
  suppliers,
  invoices,
  userRole,
  onOpenAdd,
}: SuppliersScreenProps) {
  const [selectedSupplier, setSelectedSupplier] = useState<SupplierV2 | null>(null);
  const canWrite = userRole === 'owner' || userRole === 'reviewer';

  const getSupplierInvoices = (sup: SupplierV2) =>
    invoices.filter(
      (inv) =>
        inv.supplierId === sup.id ||
        (Boolean(sup.gstin) && inv.supplierGstin === sup.gstin) ||
        (Boolean(sup.normalizedName) && inv.normalizedSupplier === sup.normalizedName)
    );

  if (suppliers.length === 0) {
    return (
      <main className="flex-1 px-md md:px-2xl pt-lg md:pt-xl pb-2xl max-w-[40rem] w-full flex flex-col justify-center gap-lg">
        <div className="flex flex-col items-start gap-md py-lg border-y border-outline">
          <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg text-on-background text-balance">
            No suppliers saved yet
          </h1>
          <p className="font-body text-body-md text-on-surface-variant">
            Suppliers are saved automatically when you confirm their bank account or approve their first invoice.
          </p>
          {canWrite ? (
            <div className="pt-sm w-full sm:w-auto">
              <button
                type="button"
                onClick={onOpenAdd}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-sm min-h-[52px] px-xl rounded-full bg-primary text-on-primary font-label text-label-lg hover:opacity-90 btn-pop"
              >
                <Plus className="w-5 h-5 shrink-0" aria-hidden="true" />
                <span>Add invoice</span>
              </button>
            </div>
          ) : (
            <p className="font-body text-label-sm text-on-surface-variant">
              You have viewer access. Ask an owner or reviewer to add the first invoice.
            </p>
          )}
        </div>
      </main>
    );
  }

  const selectedInvoices = selectedSupplier ? getSupplierInvoices(selectedSupplier) : [];

  return (
    <>
      <main className="flex-1 px-md md:px-2xl pt-sm md:pt-md pb-2xl max-w-4xl w-full flex flex-col gap-lg">
        <div className="flex flex-col gap-xs pb-md border-b border-outline">
          <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg text-on-background">
            Suppliers
          </h1>
          <p className="font-body text-body-md text-on-surface-variant">
            {suppliers.length} saved {suppliers.length === 1 ? 'supplier' : 'suppliers'}
          </p>
        </div>

        <section className="flex flex-col divide-y divide-outline-subtle border-b border-outline" aria-label="Saved suppliers">
          {suppliers.map((sup) => {
            const supInvoices = getSupplierInvoices(sup);
            return (
              <button
                key={sup.id}
                type="button"
                onClick={() => setSelectedSupplier(sup)}
                className="w-full text-left py-md flex flex-col sm:flex-row sm:items-center sm:justify-between gap-sm hover:bg-surface/60 transition-colors px-xs -mx-xs rounded-md"
              >
                <div className="flex flex-col gap-xs min-w-0 flex-1">
                  <span className="font-title text-title-md text-on-surface break-words">
                    {sup.name}
                  </span>
                  <span className="font-body text-label-sm text-on-surface-variant flex flex-wrap items-center gap-x-sm gap-y-xs">
                    <span>{sup.gstin ? `GSTIN ${sup.gstin}` : 'No GSTIN saved'}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      {supInvoices.length} {supInvoices.length === 1 ? 'invoice' : 'invoices'}
                    </span>
                  </span>
                </div>

                <div className="flex items-center gap-sm shrink-0">
                  {sup.bankAccountLast4 ? (
                    <span className="inline-flex items-center gap-xs font-label text-label-sm text-status-ok tabular-nums">
                      <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>Bank •••• {sup.bankAccountLast4}</span>
                    </span>
                  ) : (
                    <span className="font-body text-label-sm text-on-surface-variant">
                      Bank not verified yet
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </section>
      </main>

      {selectedSupplier && (
        <div className="fixed inset-0 z-40 flex flex-col justify-end md:flex-row md:justify-end">
          <div
            className="fixed inset-0 bg-on-background/40 animate-fade-in"
            onClick={() => setSelectedSupplier(null)}
            aria-hidden="true"
          />
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="supplier-detail-title"
            className="relative z-50 w-full md:w-[440px] md:h-full max-h-[85vh] md:max-h-full overflow-y-auto bg-surface border-t-2 md:border-t-0 md:border-l-2 border-outline rounded-t-xl md:rounded-none p-lg md:p-xl flex flex-col gap-lg animate-sheet-up md:animate-panel-in"
          >
            <div className="flex items-start justify-between gap-md">
              <div className="flex flex-col gap-xs min-w-0">
                <h2 id="supplier-detail-title" className="font-headline text-title-lg text-on-surface break-words">
                  {selectedSupplier.name}
                </h2>
                <p className="font-body text-label-sm text-on-surface-variant">
                  {selectedSupplier.gstin ? `GSTIN ${selectedSupplier.gstin}` : 'No GSTIN on file'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSupplier(null)}
                aria-label="Close supplier details"
                className="inline-flex items-center justify-center w-11 h-11 rounded-full border border-outline-subtle text-on-surface hover:bg-surface-container shrink-0"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <div className="flex flex-col divide-y divide-outline-subtle border-y border-outline-subtle">
              <div className="py-md flex items-center justify-between gap-md">
                <span className="font-body text-body-md text-on-surface-variant">Verified bank</span>
                <span className="font-label text-label-md text-on-surface tabular-nums text-right">
                  {selectedSupplier.bankAccountLast4
                    ? `${selectedSupplier.bankName || 'Account'} •••• ${selectedSupplier.bankAccountLast4}`
                    : 'Not verified yet'}
                </span>
              </div>
              {selectedSupplier.bankIfsc && (
                <div className="py-md flex items-center justify-between gap-md">
                  <span className="font-body text-body-md text-on-surface-variant">IFSC</span>
                  <span className="font-label text-label-md text-on-surface tabular-nums">
                    {selectedSupplier.bankIfsc}
                  </span>
                </div>
              )}
              <div className="py-md flex items-center justify-between gap-md">
                <span className="font-body text-body-md text-on-surface-variant">Total checked</span>
                <span className="font-label text-label-md text-on-surface tabular-nums">
                  {formatPaise(selectedInvoices.reduce((s, i) => s + (i.totalPaise || 0), 0))}
                </span>
              </div>
            </div>

            <div className="flex flex-col gap-xs">
              <h3 className="font-label text-label-sm text-on-surface-variant">
                Recent invoices ({selectedInvoices.length})
              </h3>
              {selectedInvoices.length === 0 ? (
                <p className="font-body text-body-md text-on-surface-variant">
                  Not enough data yet.
                </p>
              ) : (
                <div className="flex flex-col divide-y divide-outline-subtle border-t border-outline-subtle">
                  {selectedInvoices.slice(0, 8).map((inv) => (
                    <div key={inv.id} className="py-sm flex items-center justify-between gap-md">
                      <span className="font-body text-body-md text-on-surface truncate">
                        {inv.invoiceNumber || inv.invoiceDate || 'Invoice'}
                      </span>
                      <span className="font-label text-label-md text-on-surface tabular-nums shrink-0">
                        {formatPaise(inv.totalPaise, inv.currencySymbol)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>
      )}
    </>
  );
}

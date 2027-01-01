import { ArrowRight, CheckCircle2 } from 'lucide-react';
import type { InvoiceRecord } from '../types/invoice';
import { formatPaise } from '../lib/verification';

interface PaymentsScreenProps {
  approvedInvoices: InvoiceRecord[];
  onSelectInvoice: (invoice: InvoiceRecord) => void;
  onGoToInvoices: () => void;
}

export function PaymentsScreen({
  approvedInvoices,
  onSelectInvoice,
  onGoToInvoices,
}: PaymentsScreenProps) {
  const totalApprovedPaise = approvedInvoices.reduce(
    (sum, inv) => sum + (Number(inv.totalPaise) || 0),
    0
  );

  if (approvedInvoices.length === 0) {
    return (
      <main className="flex-1 px-md md:px-2xl pt-lg md:pt-xl pb-2xl max-w-[40rem] w-full flex flex-col justify-center gap-lg">
        <div className="flex flex-col items-start gap-md py-lg border-y border-outline">
          <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg text-on-background text-balance">
            No approved invoices to pay yet
          </h1>
          <p className="font-body text-body-md text-on-surface-variant">
            When your team approves a checked invoice, it appears here with its verified total.
          </p>
          <div className="pt-sm w-full sm:w-auto">
            <button
              type="button"
              onClick={onGoToInvoices}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-sm min-h-[52px] px-xl rounded-full bg-primary text-on-primary font-label text-label-lg hover:opacity-90 btn-pop"
            >
              <span>Go to invoices</span>
              <ArrowRight className="w-5 h-5 shrink-0" aria-hidden="true" />
            </button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="flex-1 px-md md:px-2xl pt-sm md:pt-md pb-2xl max-w-4xl w-full flex flex-col gap-lg">
      <div className="flex flex-col gap-xs pb-md border-b border-outline">
        <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg text-on-background">
          Payments
        </h1>
        <p className="font-display text-[clamp(1.75rem,5vw,2.5rem)] leading-tight text-on-background tabular-nums break-words">
          {formatPaise(totalApprovedPaise)}
        </p>
        <p className="font-body text-body-md text-on-surface-variant">
          {approvedInvoices.length} approved {approvedInvoices.length === 1 ? 'invoice' : 'invoices'}
        </p>
      </div>

      <section className="flex flex-col divide-y divide-outline-subtle border-b border-outline" aria-label="Approved invoices for payment">
        {approvedInvoices.map((inv) => (
          <button
            key={inv.id}
            type="button"
            onClick={() => onSelectInvoice(inv)}
            className="w-full text-left py-md flex flex-col sm:flex-row sm:items-center sm:justify-between gap-sm hover:bg-surface/60 transition-colors px-xs -mx-xs rounded-md"
          >
            <div className="flex flex-col gap-xs min-w-0 flex-1">
              <span className="font-title text-title-md text-on-surface break-words">
                {inv.supplierName || 'Missing supplier name'}
              </span>
              <span className="font-body text-label-sm text-on-surface-variant flex flex-wrap items-center gap-x-sm gap-y-xs">
                <span>{inv.invoiceNumber || 'No invoice number'}</span>
                {inv.invoiceDate && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{inv.invoiceDate}</span>
                  </>
                )}
                {inv.bankAccountLast4 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">Bank •••• {inv.bankAccountLast4}</span>
                  </>
                )}
              </span>
            </div>

            <div className="flex items-center justify-between sm:justify-end gap-md shrink-0 min-w-0 max-w-full">
              <span className="inline-flex items-center gap-xs font-label text-label-sm text-status-ok whitespace-nowrap">
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Approved</span>
              </span>
              <span className="font-headline text-[clamp(1.125rem,4vw,1.375rem)] leading-tight text-on-surface tabular-nums text-right max-w-full break-words">
                {formatPaise(inv.totalPaise, inv.currencySymbol)}
              </span>
            </div>
          </button>
        ))}
      </section>
    </main>
  );
}

import { useState } from 'react';
import { ChevronDown, Plus, ReceiptText } from 'lucide-react';
import type { InvoiceRecord, MemberRole, Severity, ThemeMode } from '../types/invoice';
import { formatPaise } from '../lib/verification';
import { StatusBadge } from './StatusBadge';

interface InvoicesScreenProps {
  totalInvoiceCount: number;
  openInvoices: InvoiceRecord[];
  approvedInvoices: InvoiceRecord[];
  sentBackInvoices: InvoiceRecord[];
  userRole: MemberRole;
  theme: ThemeMode;
  onSelectInvoice: (invoice: InvoiceRecord) => void;
  onOpenAdd: () => void;
  hasMoreInvoices?: boolean;
  loadingMoreInvoices?: boolean;
  onLoadMoreInvoices?: () => void;
}

function getInvoiceSeverity(inv: InvoiceRecord): Severity {
  if (inv.status === 'checking') return 'check';
  if (inv.headline === 'Could not finish checking') return 'serious';
  if (inv.problems?.some((p) => p.severity === 'serious')) return 'serious';
  if (inv.problems && inv.problems.length > 0) return 'check';
  return 'ok';
}

export function InvoicesScreen({
  totalInvoiceCount,
  openInvoices,
  approvedInvoices,
  sentBackInvoices,
  userRole,
  theme,
  onSelectInvoice,
  onOpenAdd,
  hasMoreInvoices = false,
  loadingMoreInvoices = false,
  onLoadMoreInvoices,
}: InvoicesScreenProps) {
  const [showApproved, setShowApproved] = useState(false);
  const [showSentBack, setShowSentBack] = useState(false);
  const canWrite = userRole === 'owner' || userRole === 'reviewer';

  // Brand-new company: zero invoices
  if (totalInvoiceCount === 0) {
    return (
      <main className="flex-1 px-md md:px-2xl pt-lg md:pt-2xl pb-2xl max-w-[40rem] w-full flex flex-col justify-center gap-lg">
        <section className="py-lg border-y border-outline flex flex-col items-start gap-md">
          <ReceiptText className="w-9 h-9 text-on-background" aria-hidden="true" />
          <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg text-on-background text-balance">
            No invoices yet
          </h1>
          <p className="font-body text-body-md md:text-body-lg text-on-surface-variant">
            BillCheck checks GST, totals, duplicates, and bank changes — even if you do not have purchase orders saved.
          </p>

          {canWrite ? (
            <div className="pt-sm w-full sm:w-auto">
              <button
                type="button"
                onClick={onOpenAdd}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-sm min-h-[52px] px-xl rounded-full bg-primary text-on-primary font-label text-label-lg hover:opacity-90 btn-pop"
              >
                <Plus className="w-5 h-5 shrink-0" aria-hidden="true" />
                <span>Add your first invoice</span>
              </button>
            </div>
          ) : (
            <p className="font-body text-label-sm text-on-surface-variant">
              You have viewer access. Ask an owner or reviewer to add the first invoice.
            </p>
          )}
        </section>
      </main>
    );
  }

  // All Done state (invoices exist, 0 open)
  if (openInvoices.length === 0) {
    return (
      <main className="flex-1 px-md md:px-2xl pt-lg md:pt-xl pb-2xl max-w-[42rem] w-full flex flex-col justify-center gap-lg">
        <section className="py-lg border-y border-outline flex flex-col items-start gap-md">
          <StatusBadge severity="ok" theme={theme} />
          <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg text-on-background text-balance">
            All done. Nothing needs you.
          </h1>
          <p className="font-body text-body-md md:text-body-lg text-on-surface-variant">
            {approvedInvoices.length} approved
            {sentBackInvoices.length > 0 ? ` · ${sentBackInvoices.length} sent back` : ''}
          </p>

          {canWrite && (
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
          )}
        </section>

        {sentBackInvoices.length > 0 && (
          <CollapsibleHistory
            label={`${sentBackInvoices.length} sent back`}
            expanded={showSentBack}
            onToggle={() => setShowSentBack((p) => !p)}
            invoices={sentBackInvoices}
            statusText="Sent back"
            onSelectInvoice={onSelectInvoice}
          />
        )}

        {approvedInvoices.length > 0 && (
          <CollapsibleHistory
            label={`${approvedInvoices.length} approved`}
            expanded={showApproved}
            onToggle={() => setShowApproved((p) => !p)}
            invoices={approvedInvoices}
            statusText="Approved"
            onSelectInvoice={onSelectInvoice}
          />
        )}

        {hasMoreInvoices && onLoadMoreInvoices && (
          <div className="pt-xs">
            <button
              type="button"
              disabled={loadingMoreInvoices}
              onClick={onLoadMoreInvoices}
              className="inline-flex items-center justify-center min-h-[44px] px-lg rounded-full bg-surface text-on-surface mode-frame font-label text-label-sm hover:bg-surface-container disabled:opacity-60"
            >
              {loadingMoreInvoices ? 'Loading...' : 'Load older invoices'}
            </button>
          </div>
        )}
      </main>
    );
  }

  const count = openInvoices.length;
  const headingText = count === 1 ? '1 invoice needs you' : `${count} invoices need you`;

  return (
    <main className="flex-1 px-md md:px-2xl pt-sm md:pt-md pb-2xl max-w-4xl w-full flex flex-col gap-lg">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-md pb-md border-b border-outline">
        <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg text-on-background text-balance">
          {headingText}
        </h1>

        {canWrite && (
          <button
            type="button"
            onClick={onOpenAdd}
            className="hidden md:inline-flex items-center justify-center gap-sm min-h-[52px] px-xl rounded-full bg-primary text-on-primary font-label text-label-lg hover:opacity-90 shrink-0 btn-pop"
          >
            <Plus className="w-5 h-5 shrink-0" aria-hidden="true" />
            <span>Add invoice</span>
          </button>
        )}
      </div>

      {/* Ruled Invoice Rows — size, spacing and lines instead of nested cards */}
      <section
        className="flex flex-col divide-y divide-outline-subtle border-b border-outline"
        aria-label="Invoices needing attention"
      >
        {openInvoices.map((inv) => {
          const sev = getInvoiceSeverity(inv);
          const badgeOverride =
            inv.status === 'checking'
              ? 'Checking'
              : inv.status === 'waiting_approval' && sev === 'ok'
                ? 'Ready'
                : undefined;

          return (
            <button
              key={inv.id}
              type="button"
              onClick={() => onSelectInvoice(inv)}
              className="w-full text-left py-md flex flex-col sm:flex-row sm:items-center sm:justify-between gap-sm hover:bg-surface/70 transition-colors px-xs -mx-xs rounded-md"
            >
              <div className="flex flex-col gap-xs min-w-0 flex-1">
                <h2 className="font-title text-title-md text-on-surface break-words">
                  {inv.supplierName || 'Missing supplier name'}
                </h2>
                <p className="font-body text-body-md text-on-surface-variant break-words">
                  {inv.shortSummary || inv.headline}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-between sm:justify-end gap-sm sm:gap-lg shrink-0 min-w-0 max-w-full">
                <StatusBadge severity={sev} theme={theme} labelOverride={badgeOverride} />
                <span className="font-headline text-[clamp(1.125rem,4vw,1.375rem)] leading-tight text-on-surface tabular-nums text-right max-w-full break-words">
                  {formatPaise(inv.totalPaise, inv.currencySymbol)}
                </span>
              </div>
            </button>
          );
        })}
      </section>

      {sentBackInvoices.length > 0 && (
        <CollapsibleHistory
          label={`${sentBackInvoices.length} sent back`}
          expanded={showSentBack}
          onToggle={() => setShowSentBack((p) => !p)}
          invoices={sentBackInvoices}
          statusText="Sent back"
          onSelectInvoice={onSelectInvoice}
        />
      )}

      {approvedInvoices.length > 0 && (
        <CollapsibleHistory
          label={`${approvedInvoices.length} approved`}
          expanded={showApproved}
          onToggle={() => setShowApproved((p) => !p)}
          invoices={approvedInvoices}
          statusText="Approved"
          onSelectInvoice={onSelectInvoice}
        />
      )}

      {hasMoreInvoices && onLoadMoreInvoices && (
        <div className="pt-xs">
          <button
            type="button"
            disabled={loadingMoreInvoices}
            onClick={onLoadMoreInvoices}
            className="inline-flex items-center justify-center min-h-[44px] px-lg rounded-full bg-surface text-on-surface mode-frame font-label text-label-sm hover:bg-surface-container disabled:opacity-60"
          >
            {loadingMoreInvoices ? 'Loading...' : 'Load older invoices'}
          </button>
        </div>
      )}

      {/* Phone thumb-zone CTA in document flow (above bottom bar, never covering content) */}
      {canWrite && (
        <div className="md:hidden pt-sm">
          <button
            type="button"
            onClick={onOpenAdd}
            className="w-full inline-flex items-center justify-center gap-sm min-h-[52px] px-xl rounded-full bg-primary text-on-primary font-label text-label-lg hover:opacity-90 btn-pop"
          >
            <Plus className="w-5 h-5 shrink-0" aria-hidden="true" />
            <span>Add invoice</span>
          </button>
        </div>
      )}
    </main>
  );
}

interface CollapsibleHistoryProps {
  label: string;
  expanded: boolean;
  onToggle: () => void;
  invoices: InvoiceRecord[];
  statusText: string;
  onSelectInvoice: (inv: InvoiceRecord) => void;
}

function CollapsibleHistory({
  label,
  expanded,
  onToggle,
  invoices,
  statusText,
  onSelectInvoice,
}: CollapsibleHistoryProps) {
  return (
    <div className="flex flex-col border-b border-outline-subtle">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className="w-full min-h-[48px] py-sm flex items-center justify-between gap-md text-left hover:opacity-80"
      >
        <span className="font-label text-label-md text-on-surface-variant">{label}</span>
        <ChevronDown
          className={`w-5 h-5 text-on-surface-variant transition-transform duration-150 ${
            expanded ? 'rotate-180' : ''
          }`}
          aria-hidden="true"
        />
      </button>

      {expanded && (
        <div className="flex flex-col divide-y divide-outline-subtle border-t border-outline-subtle">
          {invoices.map((inv) => (
            <button
              key={inv.id}
              type="button"
              onClick={() => onSelectInvoice(inv)}
              className="w-full text-left py-md flex flex-col sm:flex-row sm:items-center sm:justify-between gap-xs sm:gap-md hover:opacity-80"
            >
              <div className="flex flex-col gap-xs min-w-0">
                <span className="font-title text-body-md font-bold text-on-surface break-words">
                  {inv.supplierName || 'Missing supplier name'}
                </span>
                <span className="text-label-sm text-on-surface-variant">
                  {inv.invoiceNumber || inv.invoiceDate || statusText} · {statusText}
                </span>
              </div>
              <span className="font-headline text-title-md text-on-surface tabular-nums max-w-full break-words shrink-0">
                {formatPaise(inv.totalPaise, inv.currencySymbol)}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

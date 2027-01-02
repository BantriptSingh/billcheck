import { useMemo, useState } from 'react';
import { ChevronDown, Plus, ReceiptText, Search, X } from 'lucide-react';
import type { InvoiceRecord, MemberRole, Severity, ThemeMode } from '../types/invoice';
import { formatDisplayDate, formatPaise } from '../lib/verification';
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

type InvoiceFilter = 'open' | 'serious' | 'approved' | 'sent_back' | 'all';

function getInvoiceSeverity(inv: InvoiceRecord): Severity {
  if (inv.status === 'checking') return 'check';
  if (inv.headline === 'Could not finish checking') return 'serious';
  if (inv.problems?.some((p) => p.severity === 'serious')) return 'serious';
  if (inv.problems && inv.problems.length > 0) return 'check';
  return 'ok';
}

function getTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function matchesSearch(inv: InvoiceRecord, query: string): boolean {
  if (!query) return true;
  const hay = [
    inv.supplierName,
    inv.invoiceNumber,
    inv.poNumber,
    inv.supplierGstin,
    inv.headline,
    inv.shortSummary,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return hay.includes(query);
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
  const [activeFilter, setActiveFilter] = useState<InvoiceFilter>('open');
  const [searchText, setSearchText] = useState('');

  const canWrite = userRole === 'owner' || userRole === 'reviewer';
  const todayIso = getTodayIso();
  const normalizedQuery = searchText.trim().toLowerCase();

  const allInvoices = useMemo(
    () => [...openInvoices, ...approvedInvoices, ...sentBackInvoices],
    [openInvoices, approvedInvoices, sentBackInvoices]
  );

  const seriousOpenCount = useMemo(
    () => openInvoices.filter((inv) => getInvoiceSeverity(inv) === 'serious').length,
    [openInvoices]
  );

  const filteredList = useMemo(() => {
    let base: InvoiceRecord[];
    switch (activeFilter) {
      case 'open':
        base = openInvoices;
        break;
      case 'serious':
        base = openInvoices.filter((inv) => getInvoiceSeverity(inv) === 'serious');
        break;
      case 'approved':
        base = approvedInvoices;
        break;
      case 'sent_back':
        base = sentBackInvoices;
        break;
      case 'all':
        base = allInvoices;
        break;
    }
    if (!normalizedQuery) return base;
    return base.filter((inv) => matchesSearch(inv, normalizedQuery));
  }, [activeFilter, openInvoices, approvedInvoices, sentBackInvoices, allInvoices, normalizedQuery]);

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

  const isDefaultOpenView = activeFilter === 'open' && !normalizedQuery;
  const openCount = openInvoices.length;
  const headingText =
    openCount === 0
      ? 'All done. Nothing needs you.'
      : openCount === 1
        ? '1 invoice needs you'
        : `${openCount} invoices need you`;

  const filterButtons: Array<{ id: InvoiceFilter; label: string; count: number }> = [
    { id: 'open', label: 'Needs you', count: openInvoices.length },
    { id: 'serious', label: 'Serious', count: seriousOpenCount },
    { id: 'approved', label: 'Approved', count: approvedInvoices.length },
    { id: 'sent_back', label: 'Sent back', count: sentBackInvoices.length },
    { id: 'all', label: 'All', count: allInvoices.length },
  ];

  const renderMetaLine = (inv: InvoiceRecord) => {
    const parts: string[] = [];
    if (inv.invoiceNumber) parts.push(inv.invoiceNumber);
    if (inv.poNumber) parts.push(`PO ${inv.poNumber}`);
    if (inv.paidAt) {
      parts.push(`Paid ${formatDisplayDate(inv.paidAt)}`);
    } else if (inv.dueDate) {
      parts.push(
        inv.dueDate < todayIso
          ? `Overdue ${formatDisplayDate(inv.dueDate)}`
          : `Due ${formatDisplayDate(inv.dueDate)}`
      );
    }
    return parts.join(' · ');
  };

  return (
    <main className="flex-1 px-md md:px-2xl pt-sm md:pt-md pb-2xl max-w-4xl w-full flex flex-col gap-lg">
      {/* 1st: Main count headline + Desktop primary CTA */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-md pb-md border-b border-outline">
        <div className="flex flex-col gap-xs min-w-0">
          <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg text-on-background text-balance">
            {headingText}
          </h1>
          {openCount === 0 && (
            <p className="font-body text-body-md text-on-surface-variant">
              {approvedInvoices.length} approved
              {sentBackInvoices.length > 0 ? ` · ${sentBackInvoices.length} sent back` : ''}
            </p>
          )}
        </div>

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

      {/* Search & Status Filters */}
      <section className="flex flex-col gap-sm" aria-label="Search and filter invoices">
        <div className="relative flex items-center">
          <Search
            className="w-5 h-5 text-on-surface-variant absolute left-md pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchText}
            onChange={(e) => {
              const next = e.target.value;
              setSearchText(next);
              if (next.trim() && activeFilter === 'open' && openInvoices.length === 0) {
                setActiveFilter('all');
              }
            }}
            aria-label="Search invoices by supplier, invoice number, or PO number"
            placeholder="Search supplier, invoice number, or PO"
            className="w-full min-h-[48px] rounded-md bg-surface mode-frame pl-11 pr-11 font-body text-[16px] text-on-surface"
          />
          {searchText && (
            <button
              type="button"
              onClick={() => setSearchText('')}
              aria-label="Clear search"
              className="absolute right-xs inline-flex items-center justify-center w-10 h-10 rounded-full text-on-surface-variant hover:text-on-surface"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-xs overflow-x-auto pb-xs" role="tablist" aria-label="Invoice status filter">
          {filterButtons.map((btn) => {
            const active = activeFilter === btn.id;
            return (
              <button
                key={btn.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveFilter(btn.id)}
                className={`min-h-[44px] px-md rounded-full font-label text-label-sm whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-primary text-on-primary'
                    : 'bg-surface text-on-surface mode-frame hover:bg-surface-container'
                }`}
              >
                {btn.label} ({btn.count})
              </button>
            );
          })}
        </div>
      </section>

      {/* 2nd: Ruled Invoice Rows */}
      {filteredList.length > 0 ? (
        <section
          className="flex flex-col divide-y divide-outline-subtle border-y border-outline"
          aria-label="Invoices list"
        >
          {filteredList.map((inv) => {
            const sev = getInvoiceSeverity(inv);
            const badgeOverride =
              inv.status === 'checking'
                ? 'Checking'
                : inv.status === 'approved'
                  ? inv.paidAt
                    ? 'Paid'
                    : 'Approved'
                  : inv.status === 'sent_back'
                    ? 'Sent back'
                    : inv.status === 'waiting_approval' && sev === 'ok'
                      ? 'Ready'
                      : undefined;
            const badgeSeverity: Severity =
              inv.status === 'approved' ? 'ok' : inv.status === 'sent_back' ? 'check' : sev;
            const meta = renderMetaLine(inv);
            const isOverdue = !inv.paidAt && Boolean(inv.dueDate) && inv.dueDate < todayIso;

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
                  {meta && (
                    <p
                      className={`font-body text-label-sm tabular-nums break-words ${
                        isOverdue ? 'text-status-serious font-bold' : 'text-on-surface-variant'
                      }`}
                    >
                      {meta}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center justify-between sm:justify-end gap-sm sm:gap-lg shrink-0 min-w-0 max-w-full">
                  <StatusBadge severity={badgeSeverity} theme={theme} labelOverride={badgeOverride} />
                  <span className="font-headline text-[clamp(1.125rem,4vw,1.375rem)] leading-tight text-on-surface tabular-nums text-right max-w-full break-words">
                    {formatPaise(inv.totalPaise, inv.currencySymbol)}
                  </span>
                </div>
              </button>
            );
          })}
        </section>
      ) : (
        <section className="py-lg border-y border-outline flex flex-col items-start gap-sm">
          {isDefaultOpenView ? (
            <>
              <StatusBadge severity="ok" theme={theme} />
              <p className="font-body text-body-md text-on-surface-variant">
                Every uploaded invoice has been decided. Review history below or add a new bill.
              </p>
            </>
          ) : (
            <>
              <p className="font-title text-title-md text-on-background">No matching invoices</p>
              <p className="font-body text-body-md text-on-surface-variant">
                Try clearing the search text or switching the status filter.
              </p>
              {(normalizedQuery || activeFilter !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchText('');
                    setActiveFilter('all');
                  }}
                  className="inline-flex items-center justify-center min-h-[44px] px-lg rounded-full bg-surface text-on-surface mode-frame font-label text-label-sm hover:bg-surface-container"
                >
                  Show all invoices
                </button>
              )}
            </>
          )}
        </section>
      )}

      {/* Collapsible history only shown on the default Needs You view */}
      {isDefaultOpenView && sentBackInvoices.length > 0 && (
        <CollapsibleHistory
          label={`${sentBackInvoices.length} sent back`}
          expanded={showSentBack}
          onToggle={() => setShowSentBack((p) => !p)}
          invoices={sentBackInvoices}
          statusText="Sent back"
          onSelectInvoice={onSelectInvoice}
        />
      )}

      {isDefaultOpenView && approvedInvoices.length > 0 && (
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

      {/* 3rd: Phone thumb-zone CTA in document flow (above bottom bar, never covering content) */}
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
                  {inv.invoiceNumber || formatDisplayDate(inv.invoiceDate) || statusText} ·{' '}
                  {inv.paidAt ? `Paid ${formatDisplayDate(inv.paidAt)}` : statusText}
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

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { ArrowRight, Calendar, CheckCircle2, Download, X } from 'lucide-react';
import type { InvoiceRecord, MemberRole, SupplierV2 } from '../types/invoice';
import { buildNeftPayoutCsv, formatDisplayDate, formatPaise } from '../lib/verification';

interface PaymentsScreenProps {
  approvedInvoices: InvoiceRecord[];
  suppliers: SupplierV2[];
  userRole: MemberRole;
  onSelectInvoice: (invoice: InvoiceRecord) => void;
  onGoToInvoices: () => void;
  onMarkPaid: (input: {
    invoiceId: string;
    paidAt: string;
    paymentReference: string;
    dueDate?: string;
  }) => Promise<void>;
  onUpdateDueDate: (invoiceId: string, dueDate: string) => Promise<void>;
}

type PaymentFilter = 'to_pay' | 'overdue' | 'paid' | 'all';

function getTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function PaymentsScreen({
  approvedInvoices,
  suppliers,
  userRole,
  onSelectInvoice,
  onGoToInvoices,
  onMarkPaid,
  onUpdateDueDate,
}: PaymentsScreenProps) {
  const [filter, setFilter] = useState<PaymentFilter>('to_pay');
  const [paySheetInvoice, setPaySheetInvoice] = useState<InvoiceRecord | null>(null);
  const [dueSheetInvoice, setDueSheetInvoice] = useState<InvoiceRecord | null>(null);

  const [paidAt, setPaidAt] = useState(getTodayIso());
  const [paymentRef, setPaymentRef] = useState('');
  const [dueDateInput, setDueDateInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canWrite = userRole === 'owner' || userRole === 'reviewer';
  const todayIso = getTodayIso();

  useEffect(() => {
    if (!paySheetInvoice && !dueSheetInvoice) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPaySheetInvoice(null);
        setDueSheetInvoice(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [paySheetInvoice, dueSheetInvoice]);

  const unpaidInvoices = useMemo(
    () => approvedInvoices.filter((inv) => !inv.paidAt),
    [approvedInvoices]
  );
  const overdueInvoices = useMemo(
    () => unpaidInvoices.filter((inv) => Boolean(inv.dueDate) && inv.dueDate! < todayIso),
    [unpaidInvoices, todayIso]
  );
  const paidInvoices = useMemo(
    () => approvedInvoices.filter((inv) => Boolean(inv.paidAt)),
    [approvedInvoices]
  );

  const unpaidTotalPaise = useMemo(
    () => unpaidInvoices.reduce((sum, inv) => sum + (Number(inv.totalPaise) || 0), 0),
    [unpaidInvoices]
  );
  const paidTotalPaise = useMemo(
    () => paidInvoices.reduce((sum, inv) => sum + (Number(inv.totalPaise) || 0), 0),
    [paidInvoices]
  );

  const visibleInvoices = useMemo(() => {
    let list: InvoiceRecord[];
    switch (filter) {
      case 'to_pay':
        list = unpaidInvoices;
        break;
      case 'overdue':
        list = overdueInvoices;
        break;
      case 'paid':
        list = paidInvoices;
        break;
      case 'all':
        list = approvedInvoices;
        break;
    }
    return [...list].sort((a, b) => {
      if (filter === 'to_pay' || filter === 'overdue') {
        if (a.dueDate && b.dueDate) return a.dueDate.localeCompare(b.dueDate);
        if (a.dueDate) return -1;
        if (b.dueDate) return 1;
      }
      return (b.decidedAt || b.updatedAt || '').localeCompare(a.decidedAt || a.updatedAt || '');
    });
  }, [filter, unpaidInvoices, overdueInvoices, paidInvoices, approvedInvoices]);

  const handleExportCsv = () => {
    if (unpaidInvoices.length === 0) return;
    const csv = buildNeftPayoutCsv(unpaidInvoices, suppliers);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `billcheck-payouts-${todayIso}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const openMarkPaidSheet = (inv: InvoiceRecord) => {
    setPaySheetInvoice(inv);
    setPaidAt(getTodayIso());
    setPaymentRef('');
    setDueDateInput(inv.dueDate || '');
    setError(null);
  };

  const openDueDateSheet = (inv: InvoiceRecord) => {
    setDueSheetInvoice(inv);
    setDueDateInput(inv.dueDate || getTodayIso());
    setError(null);
  };

  const handleMarkPaidSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!paySheetInvoice) return;
    if (paymentRef.trim().length < 3) {
      setError('Enter the UTR or bank reference (at least 3 characters).');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onMarkPaid({
        invoiceId: paySheetInvoice.id,
        paidAt: paidAt || getTodayIso(),
        paymentReference: paymentRef.trim(),
        dueDate: dueDateInput !== (paySheetInvoice.dueDate || '') ? dueDateInput : undefined,
      });
      setPaySheetInvoice(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not mark invoice as paid.');
    } finally {
      setBusy(false);
    }
  };

  const handleDueDateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!dueSheetInvoice) return;
    setBusy(true);
    setError(null);
    try {
      await onUpdateDueDate(dueSheetInvoice.id, dueDateInput);
      setDueSheetInvoice(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update due date.');
    } finally {
      setBusy(false);
    }
  };

  if (approvedInvoices.length === 0) {
    return (
      <main className="flex-1 px-md md:px-2xl pt-lg md:pt-xl pb-2xl max-w-[40rem] w-full flex flex-col justify-center gap-lg">
        <div className="flex flex-col items-start gap-md py-lg border-y border-outline">
          <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg text-on-background text-balance">
            No approved invoices to pay yet
          </h1>
          <p className="font-body text-body-md text-on-surface-variant">
            When your team approves a checked invoice, it appears here so you can track due dates, export a bank payout CSV, and record payment references.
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

  const filters: Array<{ id: PaymentFilter; label: string; count: number }> = [
    { id: 'to_pay', label: 'To pay', count: unpaidInvoices.length },
    { id: 'overdue', label: 'Overdue', count: overdueInvoices.length },
    { id: 'paid', label: 'Paid', count: paidInvoices.length },
    { id: 'all', label: 'All', count: approvedInvoices.length },
  ];

  return (
    <>
      <main className="flex-1 px-md md:px-2xl pt-sm md:pt-md pb-2xl max-w-4xl w-full flex flex-col gap-lg">
        {/* 1st: Ready to pay total + Export CSV primary CTA */}
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-md pb-md border-b border-outline">
          <div className="flex flex-col gap-xs min-w-0">
            <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg text-on-background">
              Payments
            </h1>
            <p className="font-display text-[clamp(1.75rem,5vw,2.5rem)] leading-tight text-on-background tabular-nums break-words">
              {formatPaise(unpaidTotalPaise)}
            </p>
            <p className="font-body text-body-md text-on-surface-variant">
              {unpaidInvoices.length} ready to pay
              {overdueInvoices.length > 0 ? ` · ${overdueInvoices.length} overdue` : ''}
              {paidInvoices.length > 0
                ? ` · ${paidInvoices.length} paid (${formatPaise(paidTotalPaise)})`
                : ''}
            </p>
          </div>

          {unpaidInvoices.length > 0 && (
            <button
              type="button"
              onClick={handleExportCsv}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-sm min-h-[52px] px-xl rounded-full bg-primary text-on-primary font-label text-label-lg hover:opacity-90 shrink-0 btn-pop"
            >
              <Download className="w-5 h-5 shrink-0" aria-hidden="true" />
              <span>Export bank CSV</span>
            </button>
          )}
        </div>

        {/* Filter bar */}
        <div className="flex items-center gap-xs overflow-x-auto pb-xs" role="tablist" aria-label="Payment status filter">
          {filters.map((f) => {
            const active = filter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(f.id)}
                className={`min-h-[44px] px-md rounded-full font-label text-label-sm whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-primary text-on-primary'
                    : 'bg-surface text-on-surface mode-frame hover:bg-surface-container'
                }`}
              >
                {f.label} ({f.count})
              </button>
            );
          })}
        </div>

        {/* 2nd: Ruled payment rows */}
        {visibleInvoices.length > 0 ? (
          <section
            className="flex flex-col divide-y divide-outline-subtle border-y border-outline"
            aria-label="Approved invoices for payment"
          >
            {visibleInvoices.map((inv) => {
              const isPaid = Boolean(inv.paidAt);
              const isOverdue = !isPaid && Boolean(inv.dueDate) && inv.dueDate! < todayIso;
              const mode = inv.totalPaise >= 20_000_000 ? 'RTGS' : 'NEFT';

              return (
                <div
                  key={inv.id}
                  className="py-md flex flex-col gap-sm"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-sm">
                    <button
                      type="button"
                      onClick={() => onSelectInvoice(inv)}
                      className="text-left flex flex-col gap-xs min-w-0 flex-1 hover:opacity-80"
                    >
                      <span className="font-title text-title-md text-on-surface break-words">
                        {inv.supplierName || 'Missing supplier name'}
                      </span>
                      <span className="font-body text-label-sm text-on-surface-variant flex flex-wrap items-center gap-x-sm gap-y-xs tabular-nums">
                        <span>{inv.invoiceNumber || 'No invoice number'}</span>
                        {inv.bankAccountLast4 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>Bank •••• {inv.bankAccountLast4}</span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span>{mode}</span>
                        {isPaid ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-status-ok font-bold">
                              Paid {formatDisplayDate(inv.paidAt)}
                              {inv.paymentReference ? ` · Ref ${inv.paymentReference}` : ''}
                            </span>
                          </>
                        ) : inv.dueDate ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className={isOverdue ? 'text-status-serious font-bold' : ''}>
                              {isOverdue
                                ? `Overdue ${formatDisplayDate(inv.dueDate)}`
                                : `Due ${formatDisplayDate(inv.dueDate)}`}
                            </span>
                          </>
                        ) : (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>No due date</span>
                          </>
                        )}
                      </span>
                    </button>

                    <div className="flex flex-wrap items-center justify-between sm:justify-end gap-md shrink-0">
                      <span className="font-headline text-[clamp(1.125rem,4vw,1.375rem)] leading-tight text-on-surface tabular-nums text-right max-w-full break-words">
                        {formatPaise(inv.totalPaise, inv.currencySymbol)}
                      </span>

                      {isPaid ? (
                        <span className="inline-flex items-center gap-xs font-label text-label-sm text-status-ok whitespace-nowrap">
                          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                          <span>Paid</span>
                        </span>
                      ) : canWrite ? (
                        <div className="flex items-center gap-xs">
                          <button
                            type="button"
                            onClick={() => openDueDateSheet(inv)}
                            className="inline-flex items-center justify-center gap-xs min-h-[44px] px-md rounded-full bg-surface text-on-surface mode-frame font-label text-label-sm hover:bg-surface-container whitespace-nowrap"
                          >
                            <Calendar className="w-4 h-4 shrink-0" aria-hidden="true" />
                            <span>{inv.dueDate ? 'Due date' : 'Set due'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openMarkPaidSheet(inv)}
                            className="inline-flex items-center justify-center min-h-[44px] px-md rounded-full bg-surface text-on-surface mode-frame font-label text-label-sm hover:bg-surface-container whitespace-nowrap"
                          >
                            Mark paid
                          </button>
                        </div>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })}
          </section>
        ) : (
          <section className="py-lg border-y border-outline flex flex-col items-start gap-sm">
            <p className="font-title text-title-md text-on-background">
              {filter === 'overdue'
                ? 'No overdue invoices'
                : filter === 'to_pay'
                  ? 'All approved invoices are paid'
                  : 'No invoices in this list yet'}
            </p>
            <p className="font-body text-body-md text-on-surface-variant">
              {filter === 'overdue'
                ? 'Nothing is past its due date right now.'
                : 'Switch filters above to see other approved bills.'}
            </p>
          </section>
        )}
      </main>

      {/* Mark Paid Sheet / Panel */}
      {paySheetInvoice && (
        <div className="fixed inset-0 z-40 flex items-end md:flex-row md:justify-end">
          <div
            className="fixed inset-0 bg-on-background/40 animate-fade-in"
            onClick={() => setPaySheetInvoice(null)}
            aria-hidden="true"
          />
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="mark-paid-title"
            className="relative z-50 w-full md:w-[440px] md:h-full max-h-[88vh] md:max-h-full overflow-y-auto bg-surface border-t-2 md:border-t-0 md:border-l-2 border-outline rounded-t-xl md:rounded-none p-lg md:p-xl flex flex-col gap-md animate-sheet-up md:animate-panel-in"
          >
            <div className="flex items-start justify-between gap-md">
              <div className="flex flex-col gap-xs min-w-0">
                <h2 id="mark-paid-title" className="font-headline text-title-lg text-on-surface">
                  Mark invoice as paid
                </h2>
                <p className="font-body text-label-sm text-on-surface-variant break-words">
                  {paySheetInvoice.supplierName} ·{' '}
                  {formatPaise(paySheetInvoice.totalPaise, paySheetInvoice.currencySymbol)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPaySheetInvoice(null)}
                aria-label="Close"
                className="inline-flex items-center justify-center w-11 h-11 rounded-full border border-outline-subtle text-on-surface hover:bg-surface-container shrink-0"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleMarkPaidSubmit} className="flex flex-col gap-md">
              <div className="flex flex-col gap-xs">
                <label htmlFor="paid-date" className="font-label text-label-sm text-on-surface">
                  Payment date
                </label>
                <input
                  id="paid-date"
                  type="date"
                  required
                  value={paidAt}
                  onChange={(e) => setPaidAt(e.target.value)}
                  className="w-full min-h-[48px] rounded-md bg-background mode-frame px-md font-body text-[16px] text-on-background tabular-nums"
                />
              </div>

              <div className="flex flex-col gap-xs">
                <label htmlFor="paid-ref" className="font-label text-label-sm text-on-surface">
                  UTR or bank reference
                </label>
                <input
                  id="paid-ref"
                  type="text"
                  required
                  value={paymentRef}
                  onChange={(e) => setPaymentRef(e.target.value)}
                  placeholder="Enter NEFT, RTGS, or IMPS reference"
                  className="w-full min-h-[48px] rounded-md bg-background mode-frame px-md font-body text-[16px] text-on-background"
                />
              </div>

              {error && (
                <p role="alert" className="font-body text-label-sm text-status-serious">
                  {error}
                </p>
              )}

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-md pt-xs">
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center justify-center min-h-[52px] px-xl rounded-full bg-primary text-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-60 btn-pop"
                >
                  {busy ? 'Saving...' : 'Confirm paid'}
                </button>
                <button
                  type="button"
                  onClick={() => setPaySheetInvoice(null)}
                  className="inline-flex items-center justify-center min-h-[52px] px-lg rounded-full bg-surface text-on-surface mode-frame font-label text-label-lg hover:bg-surface-container"
                >
                  Cancel
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {/* Set Due Date Sheet / Panel */}
      {dueSheetInvoice && (
        <div className="fixed inset-0 z-40 flex items-end md:flex-row md:justify-end">
          <div
            className="fixed inset-0 bg-on-background/40 animate-fade-in"
            onClick={() => setDueSheetInvoice(null)}
            aria-hidden="true"
          />
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="due-date-title"
            className="relative z-50 w-full md:w-[420px] md:h-full max-h-[85vh] md:max-h-full overflow-y-auto bg-surface border-t-2 md:border-t-0 md:border-l-2 border-outline rounded-t-xl md:rounded-none p-lg md:p-xl flex flex-col gap-md animate-sheet-up md:animate-panel-in"
          >
            <div className="flex items-start justify-between gap-md">
              <div className="flex flex-col gap-xs min-w-0">
                <h2 id="due-date-title" className="font-headline text-title-lg text-on-surface">
                  Payment due date
                </h2>
                <p className="font-body text-label-sm text-on-surface-variant break-words">
                  {dueSheetInvoice.supplierName} · {dueSheetInvoice.invoiceNumber || 'Invoice'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDueSheetInvoice(null)}
                aria-label="Close"
                className="inline-flex items-center justify-center w-11 h-11 rounded-full border border-outline-subtle text-on-surface hover:bg-surface-container shrink-0"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleDueDateSubmit} className="flex flex-col gap-md">
              <div className="flex flex-col gap-xs">
                <label htmlFor="invoice-due-date" className="font-label text-label-sm text-on-surface">
                  Due date
                </label>
                <input
                  id="invoice-due-date"
                  type="date"
                  value={dueDateInput}
                  onChange={(e) => setDueDateInput(e.target.value)}
                  className="w-full min-h-[48px] rounded-md bg-background mode-frame px-md font-body text-[16px] text-on-background tabular-nums"
                />
              </div>

              {error && (
                <p role="alert" className="font-body text-label-sm text-status-serious">
                  {error}
                </p>
              )}

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-md pt-xs">
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center justify-center min-h-[52px] px-xl rounded-full bg-primary text-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-60 btn-pop"
                >
                  {busy ? 'Saving...' : 'Save due date'}
                </button>
                <button
                  type="button"
                  onClick={() => setDueSheetInvoice(null)}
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

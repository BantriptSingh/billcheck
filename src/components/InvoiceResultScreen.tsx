import { useEffect, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  FileText,
  Link2,
  Pencil,
  Phone,
  Plus,
  X,
} from 'lucide-react';
import type {
  InvoiceRecord,
  MemberRole,
  OrderV2,
  Severity,
  SupplierV2,
  ThemeMode,
} from '../types/invoice';
import { formatDisplayDate, formatPaise, isInvoiceTotalWrong } from '../lib/verification';
import { StatusBadge } from './StatusBadge';
import { InvoiceDocumentPreview } from './InvoiceDocumentPreview';
import { EditInvoiceSheet, type EditedInvoicePayload } from './EditInvoiceSheet';

interface InvoiceResultScreenProps {
  invoice: InvoiceRecord;
  currentUserUid: string;
  userRole: MemberRole;
  isSoloOwner: boolean;
  requireOwnerForBankChange: boolean;
  matchedSupplier: SupplierV2 | null;
  orders: OrderV2[];
  theme: ThemeMode;
  onSendBack: () => void;
  onApprove: (reason?: string) => Promise<void>;
  onArchive: () => Promise<void>;
  onOpenAddOrder: () => void;
  onLinkExistingOrder: (order: OrderV2) => Promise<void>;
  onConfirmBankChange: (note: string) => Promise<void>;
  onConfirmItemMatch: (invoiceItemDesc: string, orderItemId: string) => Promise<void>;
  onEditInvoice: (edits: EditedInvoicePayload) => Promise<void>;
}

const STATUS_LABELS: Record<InvoiceRecord['status'], string> = {
  checking: 'Checking',
  needs_check: 'Needs check',
  waiting_approval: 'Waiting approval',
  approved: 'Approved',
  sent_back: 'Sent back',
};

export function InvoiceResultScreen({
  invoice,
  currentUserUid,
  userRole,
  isSoloOwner,
  requireOwnerForBankChange,
  matchedSupplier,
  orders,
  theme,
  onSendBack,
  onApprove,
  onArchive,
  onOpenAddOrder,
  onLinkExistingOrder,
  onConfirmBankChange,
  onConfirmItemMatch,
  onEditInvoice,
}: InvoiceResultScreenProps) {
  const [showImageSheet, setShowImageSheet] = useState(false);
  const [showEditSheet, setShowEditSheet] = useState(false);
  const [confirmingBank, setConfirmingBank] = useState(false);
  const [bankNote, setBankNote] = useState('');
  const [bankBusy, setBankBusy] = useState(false);
  const [bankError, setBankError] = useState<string | null>(null);

  const [showApproveReason, setShowApproveReason] = useState(false);
  const [approveReason, setApproveReason] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const [confirmingItemKey, setConfirmingItemKey] = useState<string | null>(null);
  const [selectedOrderIdToLink, setSelectedOrderIdToLink] = useState('');
  const [linkingOrder, setLinkingOrder] = useState(false);

  useEffect(() => {
    if (!showImageSheet) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowImageSheet(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showImageSheet]);

  const canWrite = userRole === 'owner' || userRole === 'reviewer';
  const isOwner = userRole === 'owner';
  const isUploader = invoice.uploadedBy === currentUserUid;
  const isEditor =
    invoice.lastEditedBy === currentUserUid ||
    Boolean(invoice.editedByUids?.includes(currentUserUid));
  const isAuthor = isUploader || isEditor;
  const isDecided = invoice.status === 'approved' || invoice.status === 'sent_back';
  const isChecking = invoice.status === 'checking';

  const problems = invoice.problems || [];
  const hasProblems = problems.length > 0;
  const totalIsWrong = isInvoiceTotalWrong(problems);
  const hasPriceProblem = problems.some((p) => p.code === 'PRICE_OVERCHARGE');
  const hasBankProblem = problems.some(
    (p) => p.code === 'BANK_ACCOUNT_CHANGED' || p.code === 'BANK_ACCOUNT_UNCONFIRMED'
  );

  const severity: Severity =
    invoice.headline === 'Could not finish checking'
      ? 'serious'
      : problems.some((p) => p.severity === 'serious')
        ? 'serious'
        : hasProblems
          ? 'check'
          : 'ok';

  const needsOwnerForBank =
    hasBankProblem && !invoice.bankChangeConfirmed && requireOwnerForBankChange && !isOwner;
  const canConfirmBank =
    canWrite &&
    hasBankProblem &&
    !invoice.bankChangeConfirmed &&
    (!isAuthor || isSoloOwner) &&
    (!requireOwnerForBankChange || isOwner);

  const isSoloSelfApprove = isAuthor && isSoloOwner;
  const cannotSelfApprove = isAuthor && !isSoloOwner;
  const needsApproveReason = hasProblems || isSoloSelfApprove;

  const todayIso = new Date().toISOString().slice(0, 10);
  const isOverdue = !invoice.paidAt && Boolean(invoice.dueDate) && invoice.dueDate < todayIso;

  const messageBoxStyle =
    severity === 'serious'
      ? 'bg-status-serious-bg border-status-serious text-status-serious'
      : severity === 'check'
        ? 'bg-status-check-bg border-status-check text-status-check'
        : 'bg-status-ok-bg border-status-ok text-status-ok';

  const isPriceComparison = invoice.actualLabel === 'Billed price';
  const actualValueStyle =
    (isPriceComparison && hasPriceProblem) || (!isPriceComparison && totalIsWrong)
      ? 'text-status-serious'
      : 'text-on-background';

  const handleBankConfirm = async () => {
    const clean = bankNote.trim();
    if (clean.length < 5) {
      setBankError('Enter a short note explaining how you verified the bank account.');
      return;
    }
    setBankBusy(true);
    setBankError(null);
    try {
      await onConfirmBankChange(clean);
      setConfirmingBank(false);
      setBankNote('');
    } catch (err) {
      setBankError(err instanceof Error ? err.message : 'Could not save bank confirmation.');
    } finally {
      setBankBusy(false);
    }
  };

  const handleApproveClick = async () => {
    if (needsApproveReason && !showApproveReason) {
      setShowApproveReason(true);
      setActionError(null);
      return;
    }
    if (needsApproveReason && approveReason.trim().length < 5) {
      setActionError(
        hasProblems
          ? 'Please enter a short reason to approve an invoice that has problems.'
          : 'Please enter a short reason for solo-owner approval.'
      );
      return;
    }
    setActionBusy(true);
    setActionError(null);
    try {
      await onApprove(needsApproveReason ? approveReason.trim() : undefined);
      setShowApproveReason(false);
      setApproveReason('');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not approve invoice.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleArchiveClick = async () => {
    setActionBusy(true);
    setActionError(null);
    try {
      await onArchive();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not archive invoice.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleConfirmMatchClick = async (invoiceItemDesc: string, orderItemId: string) => {
    const key = `${invoiceItemDesc}::${orderItemId}`;
    setConfirmingItemKey(key);
    setActionError(null);
    try {
      await onConfirmItemMatch(invoiceItemDesc, orderItemId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not confirm item match.');
    } finally {
      setConfirmingItemKey(null);
    }
  };

  const handleLinkOrder = async () => {
    const target = orders.find((o) => o.id === selectedOrderIdToLink);
    if (!target) return;
    setLinkingOrder(true);
    setActionError(null);
    try {
      await onLinkExistingOrder(target);
      setSelectedOrderIdToLink('');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not link order.');
    } finally {
      setLinkingOrder(false);
    }
  };

  return (
    <>
      <main className="flex-1 px-md md:px-2xl pt-sm md:pt-md pb-2xl grid grid-cols-1 lg:grid-cols-12 gap-lg md:gap-xl items-start max-w-6xl w-full">
        {/* Left: Real Invoice Paper (Desktop visible inline; rubber stamp lands directly here!) */}
        <section className="hidden lg:block lg:col-span-5 sticky top-lg">
          <InvoiceDocumentPreview invoice={invoice} />
        </section>

        {/* Right: Result — ruled layout, zero nested cards, normal-width buttons at end */}
        <section className="lg:col-span-7 flex flex-col gap-lg min-w-0">
          {/* 1st: Main message + supplier + total */}
          <div className="flex flex-col gap-xs min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-sm">
              <p className="font-label text-label-sm text-on-surface-variant">
                {invoice.supplierName || 'Missing supplier name'} · {STATUS_LABELS[invoice.status]}
              </p>
              <StatusBadge severity={severity} theme={theme} />
            </div>

            <div className={`border rounded-lg p-md sm:p-lg flex flex-col gap-xs ${messageBoxStyle}`}>
              <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg text-balance break-words">
                {invoice.headline}
              </h1>
              {invoice.headlineNote && (
                <p className="font-body text-body-md text-on-background break-words">
                  {invoice.headlineNote}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-baseline justify-between gap-sm pt-sm">
              <p
                className={`font-display text-[clamp(1.625rem,5vw,2.5rem)] leading-tight tabular-nums break-words ${
                  totalIsWrong ? 'text-status-serious' : 'text-on-background'
                }`}
              >
                {formatPaise(invoice.totalPaise, invoice.currencySymbol)}
              </p>
              <div className="flex flex-wrap items-center gap-md">
                {canWrite && !isDecided && !isChecking && (
                  <button
                    type="button"
                    onClick={() => setShowEditSheet(true)}
                    className="min-h-[44px] inline-flex items-center gap-xs font-label text-label-sm text-on-background underline underline-offset-4 hover:opacity-80"
                  >
                    <Pencil className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Edit read details</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowImageSheet(true)}
                  className="lg:hidden min-h-[44px] inline-flex items-center gap-xs font-label text-label-md text-on-background underline underline-offset-4 hover:opacity-80"
                >
                  <FileText className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>See invoice paper</span>
                </button>
              </div>
            </div>

            {/* Key date & payment metadata */}
            <div className="flex flex-wrap items-center gap-x-sm gap-y-xs font-body text-label-sm text-on-surface-variant tabular-nums">
              {invoice.invoiceNumber && <span>Bill {invoice.invoiceNumber}</span>}
              {invoice.invoiceDate && <span>· Dated {formatDisplayDate(invoice.invoiceDate)}</span>}
              {invoice.dueDate && (
                <span className={isOverdue ? 'text-status-serious font-bold' : ''}>
                  ·{' '}
                  {isOverdue
                    ? `Overdue since ${formatDisplayDate(invoice.dueDate)}`
                    : `Due ${formatDisplayDate(invoice.dueDate)}`}
                </span>
              )}
              {invoice.paidAt && (
                <span className="text-status-ok font-bold">
                  · Paid {formatDisplayDate(invoice.paidAt)}
                  {invoice.paymentReference ? ` (Ref ${invoice.paymentReference})` : ''}
                </span>
              )}
            </div>

            {invoice.decisionReason && (
              <p className="font-body text-label-sm text-on-surface-variant">
                Decision note: {invoice.decisionReason}
              </p>
            )}
          </div>

          {/* Mobile stamp preview immediately visible when decided */}
          {isDecided && (
            <div className="lg:hidden">
              <InvoiceDocumentPreview invoice={invoice} />
            </div>
          )}

          {/* 2nd: Simple Comparison — overflow-safe even at ₹99,99,99,999 */}
          {(invoice.expectedValue || invoice.actualValue) && (
            <section className="py-md border-y border-outline flex flex-col gap-md">
              <h2 className="font-headline text-title-md text-on-background break-words">
                {invoice.comparisonTitle || 'Invoice total breakdown'}
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-md">
                <div className="flex flex-col gap-xs min-w-0">
                  <span className="font-body text-label-sm text-on-surface-variant">
                    {invoice.expectedLabel}
                  </span>
                  <span className="font-headline text-[clamp(1.25rem,4vw,1.5rem)] leading-snug text-on-background tabular-nums break-words">
                    {invoice.expectedValue}
                  </span>
                </div>
                <div className="flex flex-col gap-xs min-w-0">
                  <span className="font-body text-label-sm text-on-surface-variant">
                    {invoice.actualLabel}
                  </span>
                  <span
                    className={`font-headline text-[clamp(1.25rem,4vw,1.5rem)] leading-snug tabular-nums break-words ${actualValueStyle}`}
                  >
                    {invoice.actualValue}
                  </span>
                </div>
              </div>
            </section>
          )}

          {/* ALL Problems sorted by importance */}
          {problems.length > 0 && (
            <section className="flex flex-col">
              <h2 className="font-headline text-title-md text-on-background pb-sm border-b border-outline">
                Problems found ({problems.length})
              </h2>
              <div className="flex flex-col divide-y divide-outline-subtle border-b border-outline-subtle">
                {problems.map((prob, idx) => {
                  const tone =
                    prob.severity === 'serious' ? 'text-status-serious' : 'text-status-check';
                  const canConfirmUncertain =
                    canWrite &&
                    !isDecided &&
                    !isChecking &&
                    prob.code === 'ITEM_MATCH_UNCERTAIN' &&
                    Boolean(prob.invoiceItemDesc) &&
                    Boolean(prob.suggestedOrderItemId);
                  const matchKey = `${prob.invoiceItemDesc}::${prob.suggestedOrderItemId}`;
                  const busyThis = confirmingItemKey === matchKey;

                  return (
                    <div
                      key={`${prob.code}-${idx}`}
                      className="flex flex-col gap-sm py-md"
                    >
                      <div className="flex items-start justify-between gap-md">
                        <div className="flex flex-col gap-xs min-w-0">
                          <span className={`font-body text-body-md font-bold break-words ${tone}`}>
                            {prob.title}
                          </span>
                          <span className="font-body text-label-sm text-on-surface-variant break-words">
                            {prob.detail}
                          </span>
                        </div>
                        <span className={`font-label text-label-sm shrink-0 ${tone}`}>
                          {prob.severity === 'serious' ? 'Serious' : 'Check'}
                        </span>
                      </div>

                      {canConfirmUncertain && prob.invoiceItemDesc && prob.suggestedOrderItemId && (
                        <div>
                          <button
                            type="button"
                            disabled={Boolean(confirmingItemKey)}
                            onClick={() =>
                              void handleConfirmMatchClick(
                                prob.invoiceItemDesc!,
                                prob.suggestedOrderItemId!
                              )
                            }
                            className="inline-flex items-center justify-center min-h-[44px] px-md rounded-full bg-surface text-on-surface mode-frame font-label text-label-sm hover:bg-surface-container disabled:opacity-60"
                          >
                            {busyThis ? 'Confirming...' : 'Confirm same item'}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Bank confirmation box */}
          {hasBankProblem && !invoice.bankChangeConfirmed && (
            <section className="bg-surface mode-frame rounded-lg p-md sm:p-lg flex flex-col gap-md">
              {invoice.bankChangeCallNotice && (
                <p className="font-body text-body-md font-bold text-status-serious">
                  {invoice.bankChangeCallNotice}
                </p>
              )}

              {matchedSupplier?.phone && (
                <a
                  href={`tel:${matchedSupplier.phone.replace(/[^\d+]/g, '')}`}
                  className="self-start inline-flex items-center gap-xs min-h-[44px] font-label text-label-md text-on-surface underline underline-offset-4"
                >
                  <Phone className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Call saved number: {matchedSupplier.phone}</span>
                </a>
              )}

              {canConfirmBank ? (
                !confirmingBank ? (
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-md">
                    <div className="flex flex-col gap-xs min-w-0">
                      <span className="font-title text-body-md font-bold text-on-surface">
                        Confirm bank account •••• {invoice.bankAccountLast4}
                      </span>
                      <span className="font-body text-label-sm text-on-surface-variant">
                        {matchedSupplier?.phone
                          ? 'Verify this bank account by calling the saved number above before confirming.'
                          : 'Call the supplier using a previously verified number before confirming.'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setConfirmingBank(true)}
                      className="self-start sm:self-auto inline-flex items-center justify-center min-h-[44px] px-lg rounded-full bg-surface text-on-surface mode-frame font-label text-label-sm hover:bg-surface-container whitespace-nowrap shrink-0"
                    >
                      Confirm bank account
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-col gap-sm">
                    <label htmlFor="bank-note" className="font-label text-label-sm text-on-surface">
                      How did you verify this bank account?
                    </label>
                    <input
                      id="bank-note"
                      type="text"
                      value={bankNote}
                      onChange={(e) => setBankNote(e.target.value)}
                      placeholder="Short note describing how you verified it"
                      className="w-full min-h-[48px] rounded-md bg-background mode-frame px-md font-body text-[16px] text-on-background"
                    />
                    {bankError && (
                      <p role="alert" className="text-label-sm text-status-serious">
                        {bankError}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-sm pt-xs">
                      <button
                        type="button"
                        disabled={bankBusy}
                        onClick={() => void handleBankConfirm()}
                        className="inline-flex items-center justify-center min-h-[48px] px-xl rounded-full bg-primary text-on-primary font-label text-label-md hover:opacity-90 disabled:opacity-60 btn-pop"
                      >
                        {bankBusy ? 'Saving...' : 'Save confirmation'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmingBank(false);
                          setBankError(null);
                        }}
                        className="inline-flex items-center justify-center min-h-[48px] px-lg rounded-full bg-surface text-on-surface mode-frame font-label text-label-md hover:bg-surface-container"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )
              ) : (
                <p className="font-body text-label-sm text-status-serious">
                  {isAuthor
                    ? 'A second team member must confirm this bank account before it can be saved.'
                    : 'A company owner must confirm this bank account change before approval.'}
                </p>
              )}
            </section>
          )}

          {/* Checked items */}
          <section className="flex flex-col">
            <h2 className="font-headline text-title-md text-on-background pb-sm border-b border-outline">
              Checked
            </h2>
            {invoice.checkedItems.length > 0 ? (
              <div className="flex flex-col divide-y divide-outline-subtle border-b border-outline-subtle">
                {invoice.checkedItems.map((check, idx) => {
                  const statusColor =
                    check.status === 'serious'
                      ? 'text-status-serious'
                      : check.status === 'check'
                        ? 'text-status-check'
                        : 'text-status-ok';
                  const Icon =
                    check.status === 'ok'
                      ? CheckCircle2
                      : check.status === 'serious'
                        ? AlertOctagon
                        : AlertTriangle;

                  return (
                    <div key={check.id || idx} className="flex items-start justify-between gap-md py-sm">
                      <div className="flex items-start gap-sm min-w-0 flex-1">
                        <Icon className={`w-5 h-5 shrink-0 mt-0.5 ${statusColor}`} aria-hidden="true" />
                        <div className="flex flex-col gap-xs min-w-0">
                          <span className="font-body text-body-md font-bold text-on-background break-words">
                            {check.label}
                          </span>
                          {check.detail && (
                            <span className="font-body text-label-sm text-on-surface-variant break-words">
                              {check.detail}
                            </span>
                          )}
                        </div>
                      </div>
                      <span className={`font-label text-label-sm shrink-0 ${statusColor}`}>
                        {check.statusText}
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="py-sm font-body text-body-md text-on-surface-variant">
                No automated checks completed yet.
              </p>
            )}
          </section>

          {/* Not checked items + Add or Link order */}
          {invoice.notCheckedItems.length > 0 && (
            <section className="flex flex-col gap-sm">
              <div className="flex flex-wrap items-center justify-between gap-sm pb-xs border-b border-outline-subtle">
                <h2 className="font-headline text-title-md text-on-background">Not checked</h2>
                {canWrite && !isDecided && !isChecking && !invoice.linkedOrderId && (
                  <button
                    type="button"
                    onClick={onOpenAddOrder}
                    className="inline-flex items-center gap-xs min-h-[44px] px-md rounded-full bg-surface text-on-surface mode-frame font-label text-label-sm hover:bg-surface-container"
                  >
                    <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Add the order</span>
                  </button>
                )}
              </div>

              {canWrite && !isDecided && !isChecking && !invoice.linkedOrderId && orders.length > 0 && (
                <div className="flex flex-col sm:flex-row sm:items-center gap-sm py-xs">
                  <select
                    aria-label="Link an existing purchase order"
                    value={selectedOrderIdToLink}
                    onChange={(e) => setSelectedOrderIdToLink(e.target.value)}
                    className="flex-1 min-h-[48px] rounded-md bg-surface mode-frame px-md font-body text-[16px] text-on-surface"
                  >
                    <option value="">Link an existing saved order...</option>
                    {orders.map((ord) => (
                      <option key={ord.id} value={ord.id}>
                        {ord.poNumber ? `PO ${ord.poNumber}` : 'Order'} — {ord.supplierName} ({ord.items.length} items)
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!selectedOrderIdToLink || linkingOrder}
                    onClick={() => void handleLinkOrder()}
                    className="inline-flex items-center justify-center gap-xs min-h-[48px] px-lg rounded-full bg-surface text-on-surface mode-frame font-label text-label-sm hover:bg-surface-container disabled:opacity-50 shrink-0"
                  >
                    <Link2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{linkingOrder ? 'Checking...' : 'Link & re-check'}</span>
                  </button>
                </div>
              )}

              <ul className="flex flex-col divide-y divide-outline-subtle border-b border-outline-subtle">
                {invoice.notCheckedItems.map((item, idx) => (
                  <li key={item.id || idx} className="py-sm flex flex-col gap-xs">
                    <span className="font-body text-body-md font-bold text-on-background">
                      {item.label}
                    </span>
                    <span className="font-body text-label-sm text-on-surface-variant">
                      {item.reason}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Reason input when approving despite problems or solo-owner approval */}
          {canWrite && !isDecided && !isChecking && showApproveReason && (
            <div className="bg-surface mode-frame rounded-lg p-md flex flex-col gap-sm">
              <label htmlFor="approve-reason" className="font-label text-label-sm text-on-surface">
                {hasProblems
                  ? 'Reason for approving despite flagged problems'
                  : 'Reason for solo-owner approval'}
              </label>
              {isSoloSelfApprove && (
                <p className="font-body text-label-sm text-on-surface-variant">
                  You are the only member right now. Two-person approval turns on automatically when a teammate joins.
                </p>
              )}
              <input
                id="approve-reason"
                type="text"
                value={approveReason}
                onChange={(e) => setApproveReason(e.target.value)}
                placeholder="Write a short reason for the audit record"
                className="w-full min-h-[48px] rounded-md bg-background mode-frame px-md font-body text-[16px] text-on-background"
              />
            </div>
          )}

          {actionError && (
            <p role="alert" className="font-body text-label-sm text-status-serious">
              {actionError}
            </p>
          )}

          {/* 3rd: At most 2 main buttons, 52px tall, fully rounded, never covering content */}
          {canWrite && !isDecided && !isChecking && (
            <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-md pt-sm">
              {!hasProblems ? (
                <>
                  <button
                    type="button"
                    disabled={actionBusy || cannotSelfApprove}
                    onClick={() => void handleApproveClick()}
                    className="inline-flex items-center justify-center min-h-[52px] px-xl rounded-full bg-primary text-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-50 btn-pop"
                  >
                    {showApproveReason ? 'Confirm approval' : 'Approve invoice'}
                  </button>
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={onSendBack}
                    className="inline-flex items-center justify-center min-h-[52px] px-xl rounded-full bg-surface text-on-surface mode-frame font-label text-label-lg hover:bg-surface-container"
                  >
                    Send back
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={onSendBack}
                    className="inline-flex items-center justify-center min-h-[52px] px-xl rounded-full bg-primary text-on-primary font-label text-label-lg hover:opacity-90 btn-pop"
                  >
                    Send back
                  </button>
                  <button
                    type="button"
                    disabled={actionBusy || needsOwnerForBank || cannotSelfApprove}
                    onClick={() => void handleApproveClick()}
                    className="inline-flex items-center justify-center min-h-[52px] px-xl rounded-full bg-surface text-on-surface mode-frame font-label text-label-lg hover:bg-surface-container disabled:opacity-50"
                  >
                    {showApproveReason ? 'Confirm approval' : 'Approve anyway'}
                  </button>
                </>
              )}

              {cannotSelfApprove && (
                <p className="w-full font-body text-label-sm text-on-surface-variant">
                  {isEditor && !isUploader
                    ? 'You edited this invoice, so a second team member must approve it.'
                    : 'You uploaded this invoice, so a second team member must approve it.'}
                </p>
              )}

              {isSoloSelfApprove && !showApproveReason && (
                <p className="w-full font-body text-label-sm text-on-surface-variant">
                  Solo owner mode: you can approve with a short audit reason until another team member joins.
                </p>
              )}
            </div>
          )}

          {!canWrite && !isDecided && (
            <p className="font-body text-label-sm text-on-surface-variant">
              You have viewer access. Ask an owner or reviewer to approve or send back this invoice.
            </p>
          )}

          {/* Owner-only Archive (no invoice deletion) */}
          {isOwner && !isDecided && (
            <div className="pt-xs">
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void handleArchiveClick()}
                className="min-h-[44px] font-label text-label-sm text-on-surface-variant underline underline-offset-4 hover:text-on-surface disabled:opacity-50"
              >
                Archive invoice
              </button>
            </div>
          )}
        </section>
      </main>

      {/* Edit Misread Invoice Sheet */}
      {showEditSheet && (
        <EditInvoiceSheet
          key={`${invoice.id}-${invoice.updatedAt}`}
          open={showEditSheet}
          invoice={invoice}
          onClose={() => setShowEditSheet(false)}
          onSave={onEditInvoice}
        />
      )}

      {/* Mobile Invoice Paper Bottom Sheet */}
      {showImageSheet && (
        <div className="fixed inset-0 z-40 flex flex-col justify-end">
          <div
            className="fixed inset-0 bg-on-background/50 animate-fade-in"
            onClick={() => setShowImageSheet(false)}
            aria-hidden="true"
          />
          <section
            role="dialog"
            aria-modal="true"
            aria-label="Invoice document preview"
            className="relative z-50 w-full max-h-[88vh] overflow-y-auto bg-surface border-t-2 border-outline rounded-t-xl p-md flex flex-col gap-md animate-sheet-up"
          >
            <div className="flex items-center justify-between gap-md">
              <span className="font-headline text-title-md text-on-surface truncate">
                {invoice.supplierName || 'Invoice paper'}
              </span>
              <button
                type="button"
                onClick={() => setShowImageSheet(false)}
                aria-label="Close invoice preview"
                className="inline-flex items-center justify-center w-11 h-11 rounded-full border border-outline-subtle text-on-surface hover:bg-surface-container shrink-0"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
            <InvoiceDocumentPreview invoice={invoice} />
          </section>
        </div>
      )}
    </>
  );
}

import { useState } from 'react';
import type { InvoiceRecord, MemberRole, Severity, ThemeMode } from '../types/invoice';
import { formatPaise } from '../lib/verification';
import { StatusBadge } from './StatusBadge';
import { InvoiceDocumentPreview } from './InvoiceDocumentPreview';

interface InvoiceResultScreenProps {
  invoice: InvoiceRecord;
  currentUserUid: string;
  userRole: MemberRole;
  requireOwnerForBankChange: boolean;
  theme: ThemeMode;
  onSendBack: () => void;
  onApprove: (reason?: string) => Promise<void>;
  onArchive: () => Promise<void>;
  onOpenAddOrder: () => void;
  onConfirmBankChange: (note: string) => Promise<void>;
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
  requireOwnerForBankChange,
  theme,
  onSendBack,
  onApprove,
  onArchive,
  onOpenAddOrder,
  onConfirmBankChange,
}: InvoiceResultScreenProps) {
  const [showImageModal, setShowImageModal] = useState(false);
  const [confirmingBank, setConfirmingBank] = useState(false);
  const [bankNote, setBankNote] = useState('');
  const [bankBusy, setBankBusy] = useState(false);
  const [bankError, setBankError] = useState<string | null>(null);

  const [showApproveReason, setShowApproveReason] = useState(false);
  const [approveReason, setApproveReason] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const canWrite = userRole === 'owner' || userRole === 'reviewer';
  const isOwner = userRole === 'owner';
  const isUploader = invoice.uploadedBy === currentUserUid;
  const isDecided = invoice.status === 'approved' || invoice.status === 'sent_back';
  const isChecking = invoice.status === 'checking';

  const problems = invoice.problems || [];
  const hasProblems = problems.length > 0;
  const hasBankProblem = problems.some(
    (p) => p.code === 'BANK_ACCOUNT_CHANGED' || p.code === 'BANK_ACCOUNT_UNCONFIRMED'
  );

  const severity: Severity = invoice.headline === 'Could not finish checking'
    ? 'serious'
    : problems.some((p) => p.severity === 'serious')
      ? 'serious'
      : hasProblems
        ? 'check'
        : 'ok';

  const needsOwnerForBank =
    hasBankProblem && !invoice.bankChangeConfirmed && requireOwnerForBankChange && !isOwner;
  const canConfirmBank =
    canWrite && hasBankProblem && !invoice.bankChangeConfirmed && !isUploader && (!requireOwnerForBankChange || isOwner);
  const cannotSelfApprove = isUploader;

  const messageBoxStyle =
    severity === 'serious'
      ? 'bg-status-serious-bg border-status-serious text-status-serious'
      : severity === 'check'
        ? 'bg-status-check-bg border-status-check text-status-check'
        : 'bg-status-ok-bg border-status-ok text-status-ok';

  const actualValueStyle =
    severity === 'serious'
      ? 'text-status-serious'
      : severity === 'check'
        ? 'text-status-check'
        : 'text-status-ok';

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
    if (hasProblems && !showApproveReason) {
      setShowApproveReason(true);
      setActionError(null);
      return;
    }
    if (hasProblems && approveReason.trim().length < 5) {
      setActionError('Please enter a short reason to approve an invoice that has problems.');
      return;
    }
    setActionBusy(true);
    setActionError(null);
    try {
      await onApprove(hasProblems ? approveReason.trim() : undefined);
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

  return (
    <>
      <main className="flex-1 px-lg md:px-2xl pt-sm md:pt-md pb-2xl grid grid-cols-1 lg:grid-cols-12 gap-lg md:gap-xl items-start max-w-6xl w-full">
        {/* Left: Invoice Preview (Desktop visible inline) */}
        <section className="hidden lg:flex lg:col-span-5 bg-surface border border-outline rounded-lg p-md flex-col gap-sm card-pop overflow-hidden">
          <InvoiceDocumentPreview invoice={invoice} />
        </section>

        {/* Right: Result (all controls sit naturally at the end, never covering content) */}
        <section className="lg:col-span-7 flex flex-col gap-lg min-w-0">
          {/* Supplier & Total — money scales safely even at ₹99,99,99,999 */}
          <div className="flex flex-col gap-xs min-w-0">
            <h1 className="font-headline text-title-lg text-on-background break-words">
              {invoice.supplierName || 'Missing supplier name'}
            </h1>
            <p className="font-display text-[clamp(1.625rem,5vw,2.5rem)] leading-tight text-on-background tabular-nums break-words">
              Total: {formatPaise(invoice.totalPaise, invoice.currencySymbol)}
            </p>
            <p className="font-label text-label-sm text-on-surface-variant pt-xs">
              Status: {STATUS_LABELS[invoice.status]}
              {invoice.decisionReason ? ` · Reason: ${invoice.decisionReason}` : ''}
            </p>
          </div>

          {/* Large Clear Message Card */}
          <div className={`border rounded-lg p-md sm:p-lg flex flex-col gap-sm card-pop overflow-hidden ${messageBoxStyle}`}>
            <div>
              <StatusBadge severity={severity} theme={theme} surfaceBg />
            </div>
            <h2 className="font-headline text-headline-lg-mobile md:text-headline-lg text-balance break-words">
              {invoice.headline}
            </h2>
            {invoice.headlineNote && (
              <p className="font-body text-body-md text-on-surface-variant break-words">
                {invoice.headlineNote}
              </p>
            )}
          </div>

          {/* ALL Problems sorted by importance (one never hides another) */}
          {problems.length > 0 && (
            <div className="bg-surface border border-outline rounded-lg px-md sm:px-lg py-sm flex flex-col card-pop overflow-hidden">
              <h3 className="font-title text-label-lg text-on-surface py-sm border-b border-outline-subtle">
                Problems found ({problems.length})
              </h3>
              {problems.map((prob, idx) => {
                const isLast = idx === problems.length - 1;
                const tone = prob.severity === 'serious' ? 'text-status-serious' : 'text-status-check';
                return (
                  <div
                    key={`${prob.code}-${idx}`}
                    className={`flex items-start justify-between gap-md py-sm ${
                      isLast ? '' : 'border-b border-outline-subtle'
                    }`}
                  >
                    <div className="flex flex-col gap-xs min-w-0">
                      <span className={`font-body text-body-md font-semibold break-words ${tone}`}>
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
                );
              })}
            </div>
          )}

          {/* Simple Comparison Card — overflow-safe at ₹99,99,99,999 */}
          {(invoice.expectedValue || invoice.actualValue) && (
            <div className="bg-surface border border-outline rounded-lg p-md sm:p-lg flex flex-col gap-md card-pop overflow-hidden">
              <h3 className="font-title text-title-md text-on-surface break-words">
                {invoice.comparisonTitle || 'Invoice total breakdown'}
              </h3>
              <div className="border-t border-outline-subtle pt-md grid grid-cols-1 sm:grid-cols-2 gap-md">
                <div className="flex flex-col gap-xs min-w-0">
                  <span className="font-body text-body-md text-on-surface-variant">
                    {invoice.expectedLabel}
                  </span>
                  <span className="font-headline text-[clamp(1.25rem,4vw,1.5rem)] leading-snug text-on-surface tabular-nums break-words">
                    {invoice.expectedValue}
                  </span>
                </div>
                <div className="flex flex-col gap-xs min-w-0">
                  <span className="font-body text-body-md text-on-surface-variant">
                    {invoice.actualLabel}
                  </span>
                  <span className={`font-headline text-[clamp(1.25rem,4vw,1.5rem)] leading-snug tabular-nums break-words ${actualValueStyle}`}>
                    {invoice.actualValue}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Checked items */}
          <div className="bg-surface border border-outline rounded-lg px-md sm:px-lg py-sm flex flex-col card-pop overflow-hidden">
            <h3 className="font-title text-label-lg text-on-surface py-sm border-b border-outline-subtle">
              Checked
            </h3>
            {invoice.checkedItems.length > 0 ? (
              invoice.checkedItems.map((check, idx) => {
                const isLast = idx === invoice.checkedItems.length - 1;
                const statusColor =
                  check.status === 'serious'
                    ? 'text-status-serious'
                    : check.status === 'check'
                      ? 'text-status-check'
                      : 'text-status-ok';

                return (
                  <div
                    key={check.id || idx}
                    className={`flex items-start justify-between gap-md py-sm ${
                      isLast ? '' : 'border-b border-outline-subtle'
                    }`}
                  >
                    <div className="flex items-start gap-sm min-w-0 flex-1">
                      <span
                        className={`material-symbols-outlined icon-filled text-title-md shrink-0 mt-0.5 ${statusColor}`}
                        aria-hidden="true"
                      >
                        {check.status === 'ok' ? 'check_circle' : 'error'}
                      </span>
                      <div className="flex flex-col gap-xs min-w-0">
                        <span className="font-body text-body-md font-semibold text-on-surface break-words">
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
              })
            ) : (
              <p className="py-sm font-body text-body-md text-on-surface-variant">
                No automated checks completed yet.
              </p>
            )}
          </div>

          {/* Not checked items + Add the order CTA */}
          {invoice.notCheckedItems.length > 0 && (
            <div className="bg-surface-container border border-outline-subtle rounded-lg px-md sm:px-lg py-md flex flex-col gap-sm overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-sm">
                <h3 className="font-title text-label-lg text-on-surface">
                  Not checked
                </h3>
                {canWrite && !isDecided && !isChecking && !invoice.linkedOrderId && (
                  <button
                    type="button"
                    onClick={onOpenAddOrder}
                    className="inline-flex items-center gap-xs min-h-[40px] px-md rounded-full bg-surface text-on-surface border border-outline font-label text-label-sm hover:bg-background transition-colors"
                  >
                    <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                      add
                    </span>
                    <span>Add the order</span>
                  </button>
                )}
              </div>
              <ul className="flex flex-col divide-y divide-outline-subtle">
                {invoice.notCheckedItems.map((item, idx) => (
                  <li key={item.id || idx} className="py-sm flex flex-col gap-xs">
                    <span className="font-body text-body-md font-semibold text-on-surface">
                      {item.label}
                    </span>
                    <span className="font-body text-label-sm text-on-surface-variant">
                      {item.reason}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Two-person bank confirmation box */}
          {hasBankProblem && !invoice.bankChangeConfirmed && (
            <div className="bg-surface border border-outline rounded-lg p-md sm:p-lg flex flex-col gap-md">
              {invoice.bankChangeCallNotice && (
                <div className="rounded-md border border-status-serious bg-status-serious-bg p-sm text-label-sm text-status-serious">
                  {invoice.bankChangeCallNotice}
                </div>
              )}
              {canConfirmBank ? (
                !confirmingBank ? (
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-md">
                    <div className="flex flex-col gap-xs min-w-0">
                      <span className="font-title text-body-md font-bold text-on-surface">
                        Confirm bank account •••• {invoice.bankAccountLast4}
                      </span>
                      <span className="font-body text-label-sm text-on-surface-variant">
                        Call the supplier using a previously verified number before confirming.
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setConfirmingBank(true)}
                      className="self-start sm:self-auto inline-flex items-center justify-center min-h-[44px] px-lg rounded-full bg-surface text-on-surface border border-outline font-label text-label-sm hover:bg-surface-container whitespace-nowrap shrink-0"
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
                      className="w-full min-h-[44px] rounded-md bg-background border border-outline px-md font-body text-body-md text-on-background"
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
                        className="inline-flex items-center justify-center min-h-[44px] px-lg rounded-full bg-primary text-on-primary font-label text-label-sm hover:opacity-90 disabled:opacity-60"
                      >
                        {bankBusy ? 'Saving...' : 'Save confirmation'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmingBank(false);
                          setBankError(null);
                        }}
                        className="inline-flex items-center justify-center min-h-[44px] px-lg rounded-full bg-surface text-on-surface border border-outline font-label text-label-sm hover:bg-surface-container"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )
              ) : (
                <p className="font-body text-label-sm text-status-serious">
                  {isUploader
                    ? 'A second team member must confirm this bank account before it can be saved.'
                    : 'A company owner must confirm this bank account change before approval.'}
                </p>
              )}
            </div>
          )}

          {/* Mobile/Tablet link: See invoice */}
          <div className="lg:hidden">
            <button
              type="button"
              onClick={() => setShowImageModal(true)}
              className="inline-flex items-center gap-xs font-label text-label-lg text-on-background underline underline-offset-4 hover:opacity-80"
            >
              <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                description
              </span>
              <span>See invoice</span>
            </button>
          </div>

          {/* Reason input when approving despite problems */}
          {canWrite && !isDecided && !isChecking && showApproveReason && (
            <div className="bg-surface border border-outline rounded-lg p-md flex flex-col gap-sm">
              <label htmlFor="approve-reason" className="font-label text-label-sm text-on-surface">
                Reason for approving despite flagged problems
              </label>
              <input
                id="approve-reason"
                type="text"
                value={approveReason}
                onChange={(e) => setApproveReason(e.target.value)}
                placeholder="Write a short reason for the audit record"
                className="w-full min-h-[44px] rounded-md bg-background border border-outline px-md font-body text-body-md text-on-background"
              />
            </div>
          )}

          {actionError && (
            <p role="alert" className="font-body text-label-sm text-status-serious">
              {actionError}
            </p>
          )}

          {/* Action Buttons — normal width, cleanly in document flow at the end */}
          {canWrite && !isDecided && !isChecking && (
            <div className="flex flex-wrap items-center gap-md pt-xs">
              {!hasProblems ? (
                <>
                  <button
                    type="button"
                    disabled={actionBusy || cannotSelfApprove}
                    onClick={() => void handleApproveClick()}
                    className="inline-flex items-center justify-center min-h-[48px] px-xl py-sm rounded-full bg-primary text-on-primary font-label text-label-lg transition-opacity duration-120 ease-out hover:opacity-90 disabled:opacity-50 btn-pop"
                  >
                    Approve invoice
                  </button>
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={onSendBack}
                    className="inline-flex items-center justify-center min-h-[48px] px-xl py-sm rounded-full bg-surface text-on-surface border border-outline font-label text-label-lg transition-colors duration-120 ease-out hover:bg-surface-container"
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
                    className="inline-flex items-center justify-center min-h-[48px] px-xl py-sm rounded-full bg-primary text-on-primary font-label text-label-lg transition-opacity duration-120 ease-out hover:opacity-90 btn-pop"
                  >
                    Send back
                  </button>
                  <button
                    type="button"
                    disabled={actionBusy || needsOwnerForBank || cannotSelfApprove}
                    onClick={() => void handleApproveClick()}
                    className="inline-flex items-center justify-center min-h-[48px] px-xl py-sm rounded-full bg-surface text-on-surface border border-outline font-label text-label-lg transition-colors duration-120 ease-out hover:bg-surface-container disabled:opacity-50"
                  >
                    {showApproveReason ? 'Confirm approval' : 'Approve anyway'}
                  </button>
                </>
              )}

              {cannotSelfApprove && (
                <p className="w-full font-body text-label-sm text-on-surface-variant">
                  You uploaded this invoice, so a second team member must approve it.
                </p>
              )}
            </div>
          )}

          {/* Owner-only Archive (no invoice deletion) */}
          {isOwner && (
            <div className="pt-xs">
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void handleArchiveClick()}
                className="font-label text-label-sm text-on-surface-variant underline underline-offset-4 hover:text-on-surface disabled:opacity-50"
              >
                Archive invoice
              </button>
            </div>
          )}
        </section>
      </main>

      {/* Mobile Invoice Image Modal */}
      {showImageModal && (
        <div className="fixed inset-0 z-40 flex items-center justify-center p-md">
          <div
            className="fixed inset-0 bg-primary/50 animate-fade-in"
            onClick={() => setShowImageModal(false)}
            aria-hidden="true"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Invoice document preview"
            className="relative z-50 w-full max-w-[28rem] max-h-[85vh] overflow-y-auto bg-surface border border-outline rounded-lg p-md flex flex-col gap-md"
          >
            <div className="flex items-center justify-between gap-md">
              <span className="font-title text-title-md text-on-surface truncate">
                {invoice.supplierName || 'Invoice'}
              </span>
              <button
                type="button"
                onClick={() => setShowImageModal(false)}
                aria-label="Close invoice preview"
                className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-surface text-on-surface border border-outline-subtle hover:bg-surface-container shrink-0"
              >
                <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                  close
                </span>
              </button>
            </div>
            <InvoiceDocumentPreview invoice={invoice} />
          </div>
        </div>
      )}
    </>
  );
}

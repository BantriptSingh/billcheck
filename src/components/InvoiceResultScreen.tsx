import { useState } from 'react';
import type { InvoiceRecord, MemberRole, ThemeMode } from '../types/invoice';
import { formatMoney } from '../lib/verification';
import { StatusBadge } from './StatusBadge';
import { InvoiceDocumentPreview } from './InvoiceDocumentPreview';

interface InvoiceResultScreenProps {
  invoice: InvoiceRecord;
  userRole: MemberRole;
  requireOwnerForBankChange: boolean;
  hasSavedBankForSupplier: boolean;
  theme: ThemeMode;
  onSendBack: () => void;
  onApprove: () => void;
  onOpenAddOrder: () => void;
  onSaveSupplierBank: (note: string) => Promise<void>;
  onConfirmBankChange: (note: string) => Promise<void>;
}

export function InvoiceResultScreen({
  invoice,
  userRole,
  requireOwnerForBankChange,
  hasSavedBankForSupplier,
  theme,
  onSendBack,
  onApprove,
  onOpenAddOrder,
  onSaveSupplierBank,
  onConfirmBankChange,
}: InvoiceResultScreenProps) {
  const [showImageModal, setShowImageModal] = useState(false);
  const [confirmingBank, setConfirmingBank] = useState(false);
  const [bankNote, setBankNote] = useState('');
  const [bankBusy, setBankBusy] = useState(false);
  const [bankError, setBankError] = useState<string | null>(null);

  const canWrite = userRole === 'owner' || userRole === 'reviewer';
  const isOwner = userRole === 'owner';
  const needsOwnerForBank =
    invoice.issueType === 'Bank change' &&
    !invoice.bankChangeConfirmed &&
    requireOwnerForBankChange &&
    !isOwner;

  const hasBankOnInvoice = Boolean(invoice.bankAccountHash || invoice.bankAccountLast4);
  const canSaveNewBank =
    canWrite && hasBankOnInvoice && !hasSavedBankForSupplier && invoice.issueType !== 'Bank change';
  const canConfirmBankChange =
    isOwner && invoice.issueType === 'Bank change' && !invoice.bankChangeConfirmed;

  const messageBoxStyle =
    invoice.severity === 'serious'
      ? 'bg-status-serious-bg border-status-serious text-status-serious'
      : invoice.severity === 'check'
        ? 'bg-status-check-bg border-status-check text-status-check'
        : 'bg-status-ok-bg border-status-ok text-status-ok';

  const actualValueStyle =
    invoice.severity === 'serious'
      ? 'text-status-serious'
      : invoice.severity === 'check'
        ? 'text-status-check'
        : 'text-status-ok';

  const handleBankAction = async (mode: 'save' | 'confirm') => {
    const clean = bankNote.trim();
    if (mode === 'confirm' && clean.length < 5) {
      setBankError('Please add a short note confirming how you verified this (e.g. called known number).');
      return;
    }
    setBankBusy(true);
    setBankError(null);
    try {
      if (mode === 'confirm') {
        await onConfirmBankChange(clean);
      } else {
        await onSaveSupplierBank(clean || 'Saved from verified invoice');
      }
      setConfirmingBank(false);
      setBankNote('');
    } catch {
      setBankError('Could not save bank details. Please try again.');
    } finally {
      setBankBusy(false);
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
              {invoice.supplierName}
            </h1>
            <p className="font-display text-[clamp(1.625rem,5vw,2.5rem)] leading-tight text-on-background tabular-nums break-words">
              Total: {formatMoney(invoice.totalAmount, invoice.currencySymbol)}
            </p>
            {invoice.status !== 'pending' && (
              <p className="font-label text-label-sm text-on-surface-variant pt-xs">
                Status: {invoice.status === 'approved' ? 'Approved' : 'Sent back'}
              </p>
            )}
          </div>

          {/* Large Clear Message Card */}
          <div className={`border rounded-lg p-md sm:p-lg flex flex-col gap-sm card-pop overflow-hidden ${messageBoxStyle}`}>
            <div>
              <StatusBadge severity={invoice.severity} theme={theme} surfaceBg />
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

          {/* Simple Comparison Card — overflow-safe at ₹99,99,99,999 */}
          <div className="bg-surface border border-outline rounded-lg p-md sm:p-lg flex flex-col gap-md card-pop overflow-hidden">
            <h3 className="font-title text-title-md text-on-surface break-words">
              {invoice.comparisonTitle}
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
                {canWrite && !invoice.linkedOrderId && (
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

          {/* Bank confirmation / save bank details box */}
          {(canConfirmBankChange || canSaveNewBank) && (
            <div className="bg-surface border border-outline rounded-lg p-md sm:p-lg flex flex-col gap-md">
              {!confirmingBank ? (
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-md">
                  <div className="flex flex-col gap-xs min-w-0">
                    <span className="font-title text-body-md font-bold text-on-surface">
                      {canConfirmBankChange
                        ? 'Did you verify the new bank account?'
                        : `Save bank account •••• ${invoice.bankAccountLast4}?`}
                    </span>
                    <span className="font-body text-label-sm text-on-surface-variant">
                      {canConfirmBankChange
                        ? 'Call the supplier using a known phone number before confirming.'
                        : 'Saving this lets BillCheck alert you if it changes on a future bill.'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setConfirmingBank(true)}
                    className="self-start sm:self-auto inline-flex items-center justify-center min-h-[44px] px-lg rounded-full bg-surface text-on-surface border border-outline font-label text-label-sm hover:bg-surface-container whitespace-nowrap shrink-0"
                  >
                    {canConfirmBankChange ? 'Confirm bank change' : 'Save bank details'}
                  </button>
                </div>
              ) : (
                <div className="flex flex-col gap-sm">
                  <label htmlFor="bank-note" className="font-label text-label-sm text-on-surface">
                    {canConfirmBankChange
                      ? 'How did you verify this bank change?'
                      : 'Verification note (optional)'}
                  </label>
                  <input
                    id="bank-note"
                    type="text"
                    value={bankNote}
                    onChange={(e) => setBankNote(e.target.value)}
                    placeholder={
                      canConfirmBankChange
                        ? 'e.g. Called Ramesh on saved number at 2:15 PM'
                        : 'e.g. Verified from cancelled cheque'
                    }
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
                      onClick={() => handleBankAction(canConfirmBankChange ? 'confirm' : 'save')}
                      className="inline-flex items-center justify-center min-h-[44px] px-lg rounded-full bg-primary text-on-primary font-label text-label-sm hover:opacity-90 disabled:opacity-60"
                    >
                      {bankBusy
                        ? 'Saving...'
                        : canConfirmBankChange
                          ? 'Save confirmation'
                          : 'Save bank details'}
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

          {/* Action Buttons — normal width, cleanly in document flow at the end (never covering content) */}
          {canWrite && invoice.status === 'pending' && (
            <div className="flex flex-wrap items-center gap-md pt-xs">
              {invoice.severity === 'ok' ? (
                <>
                  <button
                    type="button"
                    onClick={onApprove}
                    className="inline-flex items-center justify-center min-h-[48px] px-xl py-sm rounded-full bg-primary text-on-primary font-label text-label-lg transition-opacity duration-120 ease-out hover:opacity-90 btn-pop"
                  >
                    Approve invoice
                  </button>
                  <button
                    type="button"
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
                    onClick={onSendBack}
                    className="inline-flex items-center justify-center min-h-[48px] px-xl py-sm rounded-full bg-primary text-on-primary font-label text-label-lg transition-opacity duration-120 ease-out hover:opacity-90 btn-pop"
                  >
                    Send back
                  </button>
                  <button
                    type="button"
                    disabled={needsOwnerForBank}
                    onClick={onApprove}
                    title={
                      needsOwnerForBank
                        ? 'Only a company owner can approve an unconfirmed bank change.'
                        : undefined
                    }
                    className="inline-flex items-center justify-center min-h-[48px] px-xl py-sm rounded-full bg-surface text-on-surface border border-outline font-label text-label-lg transition-colors duration-120 ease-out hover:bg-surface-container disabled:opacity-50"
                  >
                    Approve anyway
                  </button>
                </>
              )}
              {needsOwnerForBank && (
                <p className="w-full font-body text-label-sm text-status-serious">
                  An owner must confirm this bank account change before anyone can approve it.
                </p>
              )}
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
                {invoice.supplierName}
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

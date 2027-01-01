import { useEffect, useState } from 'react';
import type { InvoiceRecord, ThemeMode } from '../types/invoice';

interface SendBackPanelProps {
  invoice: InvoiceRecord | null;
  theme: ThemeMode;
  onClose: () => void;
  onCopyAndSendBack: (invoice: InvoiceRecord, emailText: string) => void;
}

export function SendBackPanel({
  invoice,
  theme,
  onClose,
  onCopyAndSendBack,
}: SendBackPanelProps) {
  const [draft, setDraft] = useState('');

  useEffect(() => {
    if (invoice) {
      setDraft(invoice.emailDraft);
    }
  }, [invoice]);

  useEffect(() => {
    if (!invoice) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [invoice, onClose]);

  if (!invoice) return null;

  const isGenZ = theme === 'genz';
  const bankNotice = invoice.bankChangeCallNotice?.trim() || '';
  const noSupplierEmailAllowed = Boolean(bankNotice) && !invoice.emailDraft?.trim();

  return (
    <div className="fixed inset-0 z-30 flex flex-col justify-end md:flex-row md:justify-end">
      {/* Scrim */}
      <div
        className="fixed inset-0 bg-primary/40 animate-fade-in"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Desktop Right Slide-Over / Mobile Bottom Sheet */}
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="send-back-title"
        className="relative z-40 w-full md:w-[460px] md:h-full bg-surface border-t-2 md:border-t-0 md:border-l-2 border-outline rounded-t-xl md:rounded-none p-lg md:p-xl flex flex-col justify-between gap-lg animate-sheet-up md:animate-panel-in"
      >
        <div className="flex flex-col gap-lg">
          <div className="flex items-center justify-between gap-md">
            <h2
              id="send-back-title"
              className="font-headline text-headline-lg-mobile md:text-headline-lg text-on-surface"
            >
              {noSupplierEmailAllowed
                ? 'Call supplier first'
                : isGenZ
                  ? 'Receipt reply'
                  : 'Email to supplier'}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="inline-flex items-center justify-center w-11 h-11 rounded-full bg-surface text-on-surface border border-outline-subtle hover:bg-surface-container transition-colors shrink-0"
            >
              <span className="material-symbols-outlined text-title-md" aria-hidden="true">close</span>
            </button>
          </div>

          {bankNotice && (
            <div className="rounded-lg border border-status-serious bg-status-serious-bg p-md text-body-md text-status-serious">
              {bankNotice}
            </div>
          )}

          {!noSupplierEmailAllowed && (
            <div className="flex flex-col gap-sm">
              <label
                htmlFor="supplier-email-editor"
                className="font-label text-label-md text-on-surface-variant"
              >
                To: {invoice.supplierName}
              </label>
              <textarea
                id="supplier-email-editor"
                rows={9}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                className="w-full rounded-lg bg-background border border-outline p-md font-body text-body-md text-on-background focus:outline-none focus:ring-2 focus:ring-primary resize-y"
              />
            </div>
          )}
        </div>

        {noSupplierEmailAllowed ? (
          <button
            type="button"
            onClick={onClose}
            className="w-full inline-flex items-center justify-center min-h-[52px] px-lg py-md rounded-full bg-primary text-on-primary font-label text-label-lg hover:opacity-90 transition-opacity btn-pop"
          >
            <span>Close</span>
          </button>
        ) : (
          <button
            type="button"
            disabled={!draft.trim()}
            onClick={() => onCopyAndSendBack(invoice, draft)}
            className="w-full inline-flex items-center justify-center min-h-[52px] px-lg py-md rounded-full bg-primary text-on-primary font-label text-label-lg hover:opacity-90 transition-opacity disabled:opacity-50 btn-pop"
          >
            <span>{isGenZ ? 'Copy & bounce it back' : 'Copy email and send back'}</span>
          </button>
        )}
      </section>
    </div>
  );
}

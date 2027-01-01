import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { InvoiceRecord, ThemeMode } from '../types/invoice';

interface SendBackPanelProps {
  invoice: InvoiceRecord | null;
  theme: ThemeMode;
  onClose: () => void;
  onCopyAndSendBack: (invoice: InvoiceRecord, emailText: string) => void;
}

export function SendBackPanel({
  invoice,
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

  const bankNotice = invoice.bankChangeCallNotice?.trim() || '';
  const noSupplierEmailAllowed = Boolean(bankNotice) && !invoice.emailDraft?.trim();

  return (
    <div className="fixed inset-0 z-40 flex flex-col justify-end md:flex-row md:justify-end">
      <div
        className="fixed inset-0 bg-on-background/40 animate-fade-in"
        onClick={onClose}
        aria-hidden="true"
      />

      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="send-back-title"
        className="relative z-50 w-full md:w-[460px] md:h-full max-h-[90vh] md:max-h-full overflow-y-auto bg-surface border-t-2 md:border-t-0 md:border-l-2 border-outline rounded-t-xl md:rounded-none p-lg md:p-xl flex flex-col justify-between gap-lg animate-sheet-up md:animate-panel-in"
      >
        <div className="flex flex-col gap-lg">
          <div className="flex items-center justify-between gap-md">
            <h2
              id="send-back-title"
              className="font-headline text-headline-lg-mobile md:text-headline-lg text-on-surface"
            >
              {noSupplierEmailAllowed ? 'Call supplier first' : 'Email to supplier'}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="inline-flex items-center justify-center w-11 h-11 rounded-full border border-outline-subtle text-on-surface hover:bg-surface-container shrink-0"
            >
              <X className="w-5 h-5" aria-hidden="true" />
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
                className="w-full rounded-lg bg-background mode-frame p-md font-body text-[16px] text-on-background resize-y"
              />
            </div>
          )}
        </div>

        {noSupplierEmailAllowed ? (
          <button
            type="button"
            onClick={onClose}
            className="w-full inline-flex items-center justify-center min-h-[52px] px-lg rounded-full bg-primary text-on-primary font-label text-label-lg hover:opacity-90 btn-pop"
          >
            Close
          </button>
        ) : (
          <button
            type="button"
            disabled={!draft.trim()}
            onClick={() => onCopyAndSendBack(invoice, draft)}
            className="w-full inline-flex items-center justify-center min-h-[52px] px-lg rounded-full bg-primary text-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-50 btn-pop"
          >
            Copy email and send back
          </button>
        )}
      </section>
    </div>
  );
}

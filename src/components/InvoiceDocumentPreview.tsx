import { useEffect, useState } from 'react';
import type { InvoiceRecord } from '../types/invoice';
import { formatDisplayDate, formatPaise } from '../lib/verification';
import { loadInvoiceFileSnapshot } from '../lib/firestoreService';

interface InvoiceDocumentPreviewProps {
  invoice: InvoiceRecord;
}

/**
 * Dedicated header stamp bar so APPROVED / SENT BACK NEVER overlaps
 * invoice item names, quantities, or amounts.
 */
function RubberStampHeader({ status }: { status: InvoiceRecord['status'] }) {
  if (status !== 'approved' && status !== 'sent_back') return null;
  const isApproved = status === 'approved';
  return (
    <div
      aria-label={isApproved ? 'Stamped Approved' : 'Stamped Sent Back'}
      className="flex justify-end pb-xs"
    >
      <div
        className={`animate-rubber-stamp border-2 rounded-md px-md py-1 font-headline text-label-lg tracking-[0.14em] uppercase select-none bg-[#FFFCF5] ${
          isApproved
            ? 'border-status-ok text-status-ok'
            : 'border-status-serious text-status-serious'
        }`}
      >
        {isApproved ? 'APPROVED' : 'SENT BACK'}
      </div>
    </div>
  );
}

export function InvoiceDocumentPreview({ invoice }: InvoiceDocumentPreviewProps) {
  const [imageFailed, setImageFailed] = useState(false);
  const [openingFile, setOpeningFile] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [snapshotUrl, setSnapshotUrl] = useState<string | null>(null);

  const isVisualImage =
    invoice.sourceType === 'photo' || invoice.sourceType === 'camera';

  useEffect(() => {
    setImageFailed(false);
    setFileError(null);

    if (
      invoice.sessionPreviewUrl ||
      !isVisualImage ||
      !invoice.storagePath ||
      !invoice.companyId ||
      !invoice.id
    ) {
      setSnapshotUrl(null);
      return;
    }

    let cancelled = false;
    setOpeningFile(true);

    void loadInvoiceFileSnapshot(invoice.companyId, invoice.id)
      .then((snap) => {
        if (!cancelled) {
          setSnapshotUrl(snap?.dataUrl || null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setFileError('Could not load the saved invoice photo.');
        }
      })
      .finally(() => {
        if (!cancelled) setOpeningFile(false);
      });

    return () => {
      cancelled = true;
    };
  }, [invoice.id, invoice.companyId, invoice.storagePath, invoice.sessionPreviewUrl, isVisualImage]);

  const previewUrl = snapshotUrl || invoice.sessionPreviewUrl;
  const showSessionImage = Boolean(previewUrl) && isVisualImage && !imageFailed;
  const noPreviewSaved =
    invoice.previewSaved === false || (!invoice.storagePath && !invoice.sessionPreviewUrl);

  const handleOpenOriginal = async () => {
    setOpeningFile(true);
    setFileError(null);
    try {
      const snap = await loadInvoiceFileSnapshot(invoice.companyId, invoice.id);
      if (!snap?.dataUrl) {
        setFileError('No preview could be saved for this invoice.');
        return;
      }
      setSnapshotUrl(snap.dataUrl);
      if (invoice.sourceType === 'pdf') {
        const a = document.createElement('a');
        a.href = snap.dataUrl;
        a.download = `${invoice.invoiceNumber || invoice.id}.pdf`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      }
    } catch {
      setFileError('Could not open the saved file preview.');
    } finally {
      setOpeningFile(false);
    }
  };

  if (showSessionImage) {
    return (
      <div className="w-full rounded-md border border-outline bg-[#FFFCF5] overflow-hidden flex flex-col">
        {(invoice.status === 'approved' || invoice.status === 'sent_back') && (
          <div className="px-md pt-sm pb-xs border-b border-[#EFE7D6] bg-[#FFFCF5]">
            <RubberStampHeader status={invoice.status} />
          </div>
        )}
        <img
          src={previewUrl}
          alt={`${invoice.supplierName || 'Supplier'} invoice`}
          referrerPolicy="no-referrer"
          onError={() => setImageFailed(true)}
          className="w-full object-contain max-h-[680px] block"
        />
      </div>
    );
  }

  return (
    <div
      className="w-full rounded-md border border-outline bg-[#FFFCF5] text-[#222938] p-md sm:p-lg flex flex-col gap-md overflow-hidden"
      aria-label={`${invoice.supplierName || 'Supplier'} invoice paper`}
    >
      <RubberStampHeader status={invoice.status} />

      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-sm border-b-2 border-[#222938] pb-md">
        <div className="flex flex-col gap-xs min-w-0">
          <span className="font-headline text-title-md text-[#222938] break-words">
            {invoice.supplierName || 'Supplier name missing'}
          </span>
          <span className="text-label-sm text-[#4B5568]">
            {invoice.supplierGstin ? `GSTIN: ${invoice.supplierGstin}` : 'INVOICE'}
          </span>
        </div>
        <div className="sm:text-right text-label-sm text-[#4B5568] tabular-nums shrink-0">
          {invoice.invoiceNumber && <div>#{invoice.invoiceNumber}</div>}
          {invoice.invoiceDate && <div>{formatDisplayDate(invoice.invoiceDate)}</div>}
          {invoice.poNumber && (
            <div className="font-bold text-[#222938]">Ref: {invoice.poNumber}</div>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-xs">
        <div className="grid grid-cols-12 gap-xs text-label-sm text-[#4B5568] border-b border-[#D7CCB4] pb-xs">
          <span className="col-span-5">Item</span>
          <span className="col-span-2 text-right">Qty</span>
          <span className="col-span-5 text-right">Amount</span>
        </div>
        {invoice.lineItems.length > 0 ? (
          invoice.lineItems.map((item, idx) => (
            <div
              key={idx}
              className="grid grid-cols-12 gap-xs py-sm border-b border-[#EFE7D6] text-body-md items-start"
            >
              <div className="col-span-5 flex flex-col min-w-0">
                <span className="font-semibold text-[#222938] break-words">
                  {item.description}
                </span>
                {item.unitPricePaise > 0 && (
                  <span className="text-label-sm text-[#4B5568] tabular-nums break-words">
                    Rate: {formatPaise(item.unitPricePaise, invoice.currencySymbol)}
                  </span>
                )}
              </div>
              <span className="col-span-2 text-right tabular-nums text-[#222938] break-words">
                {item.qty}
              </span>
              <span className="col-span-5 text-right text-[13px] sm:text-body-md tabular-nums font-semibold text-[#222938] whitespace-nowrap overflow-hidden text-ellipsis">
                {formatPaise(item.amountPaise, invoice.currencySymbol)}
              </span>
            </div>
          ))
        ) : (
          <div className="py-sm text-body-md text-[#4B5568]">
            No separate line items printed on this document.
          </div>
        )}
      </div>

      <div className="flex flex-col gap-xs pt-xs text-body-md tabular-nums">
        {invoice.subtotalPaise > 0 && (
          <div className="flex justify-between gap-md text-[#4B5568]">
            <span className="shrink-0">Subtotal</span>
            <span className="text-right break-words min-w-0">
              {formatPaise(invoice.subtotalPaise, invoice.currencySymbol)}
            </span>
          </div>
        )}
        {invoice.cgstPaise > 0 && (
          <div className="flex justify-between gap-md text-[#4B5568]">
            <span className="shrink-0">CGST</span>
            <span className="text-right break-words min-w-0">
              {formatPaise(invoice.cgstPaise, invoice.currencySymbol)}
            </span>
          </div>
        )}
        {invoice.sgstPaise > 0 && (
          <div className="flex justify-between gap-md text-[#4B5568]">
            <span className="shrink-0">SGST</span>
            <span className="text-right break-words min-w-0">
              {formatPaise(invoice.sgstPaise, invoice.currencySymbol)}
            </span>
          </div>
        )}
        {invoice.igstPaise > 0 && (
          <div className="flex justify-between gap-md text-[#4B5568]">
            <span className="shrink-0">IGST</span>
            <span className="text-right break-words min-w-0">
              {formatPaise(invoice.igstPaise, invoice.currencySymbol)}
            </span>
          </div>
        )}
        {invoice.taxPaise > 0 && invoice.cgstPaise === 0 && invoice.sgstPaise === 0 && invoice.igstPaise === 0 && (
          <div className="flex justify-between gap-md text-[#4B5568]">
            <span className="shrink-0">GST{invoice.taxRate > 0 ? ` (${invoice.taxRate}%)` : ''}</span>
            <span className="text-right break-words min-w-0">
              {formatPaise(invoice.taxPaise, invoice.currencySymbol)}
            </span>
          </div>
        )}
        <div className="flex flex-wrap justify-between items-baseline gap-x-md gap-y-xs pt-sm mt-xs border-t-2 border-[#222938] font-headline text-title-md text-[#222938]">
          <span>Total</span>
          <span className="tabular-nums text-right max-w-full break-words">
            {formatPaise(invoice.totalPaise, invoice.currencySymbol)}
          </span>
        </div>
      </div>

      {(invoice.bankName || invoice.bankAccountLast4) && (
        <div className="pt-sm border-t border-[#D7CCB4] text-label-sm text-[#222938] break-words">
          Bank: {invoice.bankName || 'Account'}
          {invoice.bankAccountLast4 ? ` •••• ${invoice.bankAccountLast4}` : ''}
          {invoice.bankIfsc ? ` · ${invoice.bankIfsc}` : ''}
        </div>
      )}

      {invoice.storagePath ? (
        <div className="flex flex-col gap-xs pt-xs">
          <button
            type="button"
            disabled={openingFile}
            onClick={() => void handleOpenOriginal()}
            className="min-h-[44px] text-label-sm font-label text-[#26324A] underline underline-offset-4 self-start disabled:opacity-60"
          >
            {openingFile
              ? 'Loading preview...'
              : invoice.sourceType === 'pdf'
                ? 'Download saved PDF preview'
                : 'Load saved invoice photo'}
          </button>
          {fileError && (
            <p className="text-label-sm text-status-serious">{fileError}</p>
          )}
        </div>
      ) : noPreviewSaved ? (
        <p className="pt-xs border-t border-[#EFE7D6] font-body text-label-sm text-[#4B5568]">
          No file preview could be saved for this invoice. The read details are shown above.
        </p>
      ) : null}
    </div>
  );
}

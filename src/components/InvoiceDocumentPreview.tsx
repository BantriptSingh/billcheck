import { useEffect, useState } from 'react';
import type { InvoiceRecord } from '../types/invoice';
import { formatPaise } from '../lib/verification';
import { fetchAuthorizedFileObjectUrl } from '../lib/apiClient';

interface InvoiceDocumentPreviewProps {
  invoice: InvoiceRecord;
}

function RubberStampOverlay({ status }: { status: InvoiceRecord['status'] }) {
  if (status !== 'approved' && status !== 'sent_back') return null;
  const isApproved = status === 'approved';
  return (
    <div
      aria-label={isApproved ? 'Stamped Approved' : 'Stamped Sent Back'}
      className="pointer-events-none absolute inset-0 flex items-center justify-center p-md z-10"
    >
      <div
        className={`animate-rubber-stamp border-4 rounded-md px-lg py-sm font-headline text-[clamp(1.5rem,5vw,2.25rem)] tracking-[0.14em] uppercase select-none bg-[#FFFCF5]/90 ${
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
  const [authorizedUrl, setAuthorizedUrl] = useState<string | null>(null);

  useEffect(() => {
    setImageFailed(false);
    setFileError(null);

    if (
      invoice.sessionPreviewUrl ||
      invoice.sourceType === 'pdf' ||
      !invoice.storagePath ||
      !invoice.companyId ||
      !invoice.id
    ) {
      setAuthorizedUrl(null);
      return;
    }

    let cancelled = false;
    let createdUrl: string | null = null;
    setOpeningFile(true);

    void fetchAuthorizedFileObjectUrl(
      `/api/invoices/${encodeURIComponent(invoice.id)}/file?companyId=${encodeURIComponent(invoice.companyId)}`
    )
      .then(({ url }) => {
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        createdUrl = url;
        setAuthorizedUrl(url);
      })
      .catch((err) => {
        if (!cancelled) {
          setFileError(err instanceof Error ? err.message : 'Could not open the original photo.');
        }
      })
      .finally(() => {
        if (!cancelled) setOpeningFile(false);
      });

    return () => {
      cancelled = true;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [invoice.id, invoice.companyId, invoice.storagePath, invoice.sessionPreviewUrl, invoice.sourceType]);

  const previewUrl = authorizedUrl || invoice.sessionPreviewUrl;
  const showSessionImage =
    Boolean(previewUrl) &&
    invoice.sourceType !== 'pdf' &&
    !imageFailed;

  const handleOpenOriginal = async () => {
    setOpeningFile(true);
    setFileError(null);
    try {
      const { url } = await fetchAuthorizedFileObjectUrl(
        `/api/invoices/${encodeURIComponent(invoice.id)}/file?companyId=${encodeURIComponent(invoice.companyId)}`
      );
      setAuthorizedUrl(url);
      if (invoice.sourceType === 'pdf') {
        const a = document.createElement('a');
        a.href = url;
        a.download = `${invoice.invoiceNumber || invoice.id}.pdf`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      }
    } catch (err) {
      setFileError(err instanceof Error ? err.message : 'Could not open the original file.');
    } finally {
      setOpeningFile(false);
    }
  };

  if (showSessionImage) {
    return (
      <div className="relative w-full rounded-md border border-outline bg-[#FFFCF5] overflow-hidden">
        <img
          src={previewUrl}
          alt={`${invoice.supplierName || 'Supplier'} invoice`}
          referrerPolicy="no-referrer"
          onError={() => setImageFailed(true)}
          className="w-full object-contain max-h-[680px] block"
        />
        <RubberStampOverlay status={invoice.status} />
      </div>
    );
  }

  return (
    <div
      className="relative w-full rounded-md border border-outline bg-[#FFFCF5] text-[#222938] p-md sm:p-lg flex flex-col gap-md overflow-hidden"
      aria-label={`${invoice.supplierName || 'Supplier'} invoice paper`}
    >
      <RubberStampOverlay status={invoice.status} />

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
          {invoice.invoiceDate && <div>{invoice.invoiceDate}</div>}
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

      {invoice.storagePath && (
        <div className="flex flex-col gap-xs pt-xs">
          <button
            type="button"
            disabled={openingFile}
            onClick={() => void handleOpenOriginal()}
            className="min-h-[44px] text-label-sm font-label text-[#26324A] underline underline-offset-4 self-start disabled:opacity-60"
          >
            {openingFile
              ? 'Loading file...'
              : invoice.sourceType === 'pdf'
                ? 'Download original PDF'
                : 'Load original invoice photo'}
          </button>
          {fileError && (
            <p className="text-label-sm text-status-serious">{fileError}</p>
          )}
        </div>
      )}
    </div>
  );
}

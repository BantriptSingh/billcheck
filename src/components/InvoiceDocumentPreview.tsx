import { useState } from 'react';
import type { InvoiceRecord } from '../types/invoice';
import { formatMoney } from '../lib/verification';

interface InvoiceDocumentPreviewProps {
  invoice: InvoiceRecord;
}

export function InvoiceDocumentPreview({ invoice }: InvoiceDocumentPreviewProps) {
  const [imageFailed, setImageFailed] = useState(false);

  const showSessionImage =
    Boolean(invoice.sessionPreviewUrl) &&
    invoice.sourceType !== 'pdf' &&
    !imageFailed;

  if (showSessionImage) {
    return (
      <img
        src={invoice.sessionPreviewUrl}
        alt={`${invoice.supplierName} invoice`}
        onError={() => setImageFailed(true)}
        className="w-full rounded-md border border-outline-subtle object-contain bg-surface-container max-h-[680px]"
      />
    );
  }

  return (
    <div
      className="w-full rounded-md border border-outline-subtle bg-[#FFFCF5] text-[#222938] p-md sm:p-lg flex flex-col gap-md overflow-hidden"
      aria-label={`${invoice.supplierName} extracted invoice details`}
    >
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-sm border-b-2 border-[#222938] pb-md">
        <div className="flex flex-col gap-xs min-w-0">
          <span className="font-headline text-title-md text-[#222938] break-words">
            {invoice.supplierName}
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
                {item.rate !== '-' && (
                  <span className="text-label-sm text-[#4B5568] tabular-nums break-words">
                    Rate: {item.rate}
                  </span>
                )}
              </div>
              <span className="col-span-2 text-right tabular-nums text-[#222938] break-words">
                {item.qty}
              </span>
              <span className="col-span-5 text-right text-[13px] sm:text-body-md tabular-nums font-semibold text-[#222938] whitespace-nowrap overflow-hidden text-ellipsis">
                {item.amount}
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
        {invoice.subtotalAmount > 0 && (
          <div className="flex justify-between gap-md text-[#4B5568]">
            <span className="shrink-0">Subtotal</span>
            <span className="text-right break-words min-w-0">
              {formatMoney(invoice.subtotalAmount, invoice.currencySymbol)}
            </span>
          </div>
        )}
        {invoice.taxAmount > 0 && (
          <div className="flex justify-between gap-md text-[#4B5568]">
            <span className="shrink-0">{invoice.taxLabel || 'GST'}</span>
            <span className="text-right break-words min-w-0">
              {formatMoney(invoice.taxAmount, invoice.currencySymbol)}
            </span>
          </div>
        )}
        <div className="flex flex-wrap justify-between items-baseline gap-x-md gap-y-xs pt-sm mt-xs border-t-2 border-[#222938] font-headline text-title-md text-[#222938]">
          <span>Total</span>
          <span className="tabular-nums text-right max-w-full break-words">
            {formatMoney(invoice.totalAmount, invoice.currencySymbol)}
          </span>
        </div>
      </div>

      {(invoice.bankName || invoice.bankAccountLast4) && (
        <div className="p-sm rounded-sm border border-[#D7CCB4] bg-[#F7F2E4] text-label-sm text-[#222938] break-words">
          Bank: {invoice.bankName || 'Account'}
          {invoice.bankAccountLast4 ? ` •••• ${invoice.bankAccountLast4}` : ''}
          {invoice.bankIfsc ? ` · ${invoice.bankIfsc}` : ''}
        </div>
      )}

      {invoice.sourceType === 'pdf' && invoice.sessionPreviewUrl && (
        <a
          href={invoice.sessionPreviewUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="text-label-sm font-label text-[#26324A] underline underline-offset-4 self-start"
        >
          Open original PDF
        </a>
      )}
    </div>
  );
}

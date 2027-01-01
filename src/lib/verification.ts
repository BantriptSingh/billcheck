import type {
  CheckItem,
  CompanySettings,
  ExtractedInvoiceData,
  InvoiceRecord,
  IssueType,
  NotCheckedItem,
  PurchaseOrder,
  Severity,
  SupplierRecord,
} from '../types/invoice';

const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export function formatMoney(amount: number, symbol = '₹'): string {
  const safe = Number.isFinite(amount) ? Math.abs(amount) : 0;
  const isWhole = Math.abs(safe - Math.round(safe)) < 0.005;
  const formatted = safe.toLocaleString('en-IN', {
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: isWhole ? 0 : 2,
  });
  return `${symbol}${formatted}`;
}

export function normalizeText(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function makeSafeDocId(prefix: string, raw: string): string {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  const base = slug || 'item';
  return `${prefix}-${base}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 120);
}

export interface GstinValidationResult {
  present: boolean;
  valid: boolean;
  stateCode?: string;
  reason?: string;
}

export function validateGstin(raw: string): GstinValidationResult {
  const clean = (raw || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!clean) {
    return { present: false, valid: false, reason: 'GST number not printed on invoice' };
  }
  if (!GSTIN_REGEX.test(clean)) {
    return { present: true, valid: false, reason: 'Format must be 15 characters (e.g. 27AABCU9603R1ZM)' };
  }
  const stateNum = Number(clean.slice(0, 2));
  const validState = (stateNum >= 1 && stateNum <= 38) || stateNum === 97 || stateNum === 99;
  if (!validState) {
    return { present: true, valid: false, reason: `Invalid state code "${clean.slice(0, 2)}"` };
  }
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const code = GSTIN_CHARS.indexOf(clean[i]);
    const factor = i % 2 === 0 ? 1 : 2;
    const product = code * factor;
    sum += Math.floor(product / 36) + (product % 36);
  }
  const checkCode = (36 - (sum % 36)) % 36;
  const expected = GSTIN_CHARS[checkCode];
  if (clean[14] !== expected) {
    return {
      present: true,
      valid: false,
      stateCode: clean.slice(0, 2),
      reason: 'GST number check digit does not match',
    };
  }
  return { present: true, valid: true, stateCode: clean.slice(0, 2) };
}

export function findMatchingOrder(
  invoice: Pick<ExtractedInvoiceData, 'poNumber' | 'supplierName'>,
  orders: PurchaseOrder[],
  linkedOrderId?: string
): PurchaseOrder | null {
  if (linkedOrderId) {
    const byId = orders.find((o) => o.id === linkedOrderId);
    if (byId) return byId;
  }
  const invPo = normalizeText(invoice.poNumber || '');
  if (invPo) {
    const byPo = orders.find((o) => normalizeText(o.poNumber) === invPo);
    if (byPo) return byPo;
  }
  const invSup = normalizeText(invoice.supplierName || '');
  if (invSup) {
    const bySup = orders.filter((o) => normalizeText(o.supplierName) === invSup);
    if (bySup.length === 1 && !invPo) return bySup[0];
  }
  return null;
}

export interface VerificationOutput {
  severity: Severity;
  issueType: IssueType;
  extraAmount: number;
  shortSummary: string;
  headline: string;
  headlineNote: string;
  comparisonTitle: string;
  expectedLabel: string;
  expectedValue: string;
  actualLabel: string;
  actualValue: string;
  linkedOrderId: string;
  checkedItems: CheckItem[];
  notCheckedItems: NotCheckedItem[];
  emailDraft: string;
}

export function evaluateInvoice(params: {
  extracted: ExtractedInvoiceData;
  existingInvoices: InvoiceRecord[];
  suppliers: SupplierRecord[];
  orders: PurchaseOrder[];
  settings: CompanySettings;
  currentInvoiceId?: string;
  linkedOrderId?: string;
  bankChangeConfirmed?: boolean;
}): VerificationOutput {
  const {
    extracted,
    existingInvoices,
    suppliers,
    orders,
    settings,
    currentInvoiceId,
    linkedOrderId,
    bankChangeConfirmed = false,
  } = params;

  const sym = extracted.currencySymbol || '₹';
  const normSupplier = normalizeText(extracted.supplierName);
  const normInvNo = normalizeText(extracted.invoiceNumber);
  const tol = Math.max(0, settings.roundingTolerance ?? 2);

  const checkedItems: CheckItem[] = [];
  const notCheckedItems: NotCheckedItem[] = [];

  let severity: Severity = 'ok';
  let issueType: IssueType = 'None';
  let extraAmount = 0;

  const elevate = (next: Severity, type: IssueType) => {
    const rank: Record<Severity, number> = { ok: 0, check: 1, serious: 2 };
    if (rank[next] > rank[severity]) {
      severity = next;
      issueType = type;
    } else if (rank[next] === rank[severity] && issueType === 'None' && type !== 'None') {
      issueType = type;
    }
  };

  let primaryHeadline = 'All checked details look good';
  let primaryNote = 'no problems found in checked items';
  let primarySummary = 'No issues found';
  let comparisonTitle = 'Invoice total breakdown';
  let expectedLabel = 'Subtotal + tax';
  let expectedValue = formatMoney(extracted.subtotalAmount + extracted.taxAmount, sym);
  let actualLabel = 'Invoice total';
  let actualValue = formatMoney(extracted.totalAmount, sym);

  const issuesForEmail: string[] = [];

  // 1. Details completeness
  const missingDetails: string[] = [];
  if (!extracted.supplierName.trim()) missingDetails.push('supplier name');
  if (!extracted.invoiceNumber.trim()) missingDetails.push('invoice number');
  if (!extracted.invoiceDate.trim()) missingDetails.push('invoice date');
  if (extracted.totalAmount <= 0) missingDetails.push('total amount');

  if (missingDetails.length > 0) {
    checkedItems.push({
      id: 'details',
      label: 'Invoice details',
      status: 'check',
      statusText: 'Check',
      detail: `Missing: ${missingDetails.join(', ')}`,
    });
    elevate('check', 'Math');
    issuesForEmail.push(`Missing details on the invoice: ${missingDetails.join(', ')}.`);
  } else {
    checkedItems.push({
      id: 'details',
      label: 'Invoice details',
      status: 'ok',
      statusText: 'OK',
      detail: `Invoice ${extracted.invoiceNumber} dated ${extracted.invoiceDate}`,
    });
  }

  // 2. Math & GST check
  const computedTotal = extracted.subtotalAmount + extracted.taxAmount;
  const totalDiff = extracted.totalAmount - computedTotal;
  let lineMathBad = false;
  let badLineDetail = '';

  for (const li of extracted.lineItems) {
    if (li.numericQty > 0 && li.numericRate > 0 && li.numericAmount > 0) {
      const expectedLine = li.numericQty * li.numericRate;
      if (Math.abs(li.numericAmount - expectedLine) > Math.max(tol, 1)) {
        lineMathBad = true;
        badLineDetail = `${li.description}: ${li.qty} × ${formatMoney(li.numericRate, sym)} should be ${formatMoney(expectedLine, sym)}, billed ${formatMoney(li.numericAmount, sym)}`;
        break;
      }
    }
  }

  if (extracted.subtotalAmount > 0 && Math.abs(totalDiff) > tol) {
    const over = totalDiff > 0 ? totalDiff : 0;
    extraAmount = Math.max(extraAmount, over);
    checkedItems.push({
      id: 'math',
      label: 'Total & GST math',
      status: 'serious',
      statusText: 'Serious',
      detail: `Subtotal + tax is ${formatMoney(computedTotal, sym)}, total says ${formatMoney(extracted.totalAmount, sym)}`,
    });
    elevate('serious', 'Math');
    primarySummary = 'Total does not match math';
    primaryHeadline = `Total is off by ${formatMoney(Math.abs(totalDiff), sym)}`;
    primaryNote = 'check subtotal and tax before paying';
    comparisonTitle = 'Subtotal + tax check';
    expectedLabel = 'Expected total';
    expectedValue = formatMoney(computedTotal, sym);
    actualLabel = 'Invoice total';
    actualValue = formatMoney(extracted.totalAmount, sym);
    issuesForEmail.push(
      `Your invoice subtotal plus tax is ${formatMoney(computedTotal, sym)}, but the grand total shows ${formatMoney(extracted.totalAmount, sym)}.`
    );
  } else if (lineMathBad) {
    checkedItems.push({
      id: 'math',
      label: 'Line item math',
      status: 'check',
      statusText: 'Check',
      detail: badLineDetail,
    });
    elevate('check', 'Math');
    primarySummary = 'Line item math looks off';
    primaryHeadline = 'A line item total does not match qty × rate';
    primaryNote = 'check line item amounts before paying';
    issuesForEmail.push(badLineDetail);
  } else if (extracted.subtotalAmount > 0) {
    checkedItems.push({
      id: 'math',
      label: 'Total & GST math',
      status: 'ok',
      statusText: 'OK',
      detail:
        extracted.taxAmount > 0
          ? `${formatMoney(extracted.subtotalAmount, sym)} + ${formatMoney(extracted.taxAmount, sym)} tax = ${formatMoney(extracted.totalAmount, sym)}`
          : `Total ${formatMoney(extracted.totalAmount, sym)} verified`,
    });
  } else {
    notCheckedItems.push({
      id: 'math',
      label: 'Subtotal & tax split',
      reason: 'Invoice does not list separate subtotal and tax amounts',
    });
  }

  // 3. GSTIN validation + supplier GSTIN match
  const gstinCheck = validateGstin(extracted.supplierGstin);
  const matchedSupplier = suppliers.find((s) => s.normalizedName === normSupplier) || null;

  if (gstinCheck.present) {
    if (!gstinCheck.valid) {
      checkedItems.push({
        id: 'gstin',
        label: 'GST number',
        status: 'serious',
        statusText: 'Serious',
        detail: `${extracted.supplierGstin}: ${gstinCheck.reason}`,
      });
      elevate('serious', 'GSTIN');
      primarySummary = 'Invalid GST number';
      primaryHeadline = 'Supplier GST number looks invalid';
      primaryNote = gstinCheck.reason || 'verify GSTIN before paying';
      issuesForEmail.push(
        `The GST number on this invoice (${extracted.supplierGstin}) could not be verified: ${gstinCheck.reason}.`
      );
    } else if (
      matchedSupplier?.gstin &&
      matchedSupplier.gstin.toUpperCase() !== extracted.supplierGstin.toUpperCase()
    ) {
      checkedItems.push({
        id: 'gstin',
        label: 'GST number',
        status: 'serious',
        statusText: 'Serious',
        detail: `Saved ${matchedSupplier.gstin}, invoice shows ${extracted.supplierGstin}`,
      });
      elevate('serious', 'GSTIN');
      primarySummary = 'GST number changed';
      primaryHeadline = 'Supplier GST number changed';
      primaryNote = 'confirm before paying';
      issuesForEmail.push(
        `The GST number changed from ${matchedSupplier.gstin} (saved) to ${extracted.supplierGstin} (on this invoice).`
      );
    } else {
      checkedItems.push({
        id: 'gstin',
        label: 'GST number',
        status: 'ok',
        statusText: 'OK',
        detail: `${extracted.supplierGstin} (valid format & check digit)`,
      });
    }
  } else {
    notCheckedItems.push({
      id: 'gstin',
      label: 'GST number',
      reason: 'No GSTIN found on the invoice',
    });
  }

  // 4. Duplicate check
  const duplicate = existingInvoices.find((inv) => {
    if (currentInvoiceId && inv.id === currentInvoiceId) return false;
    const sameSupplier = inv.normalizedSupplier === normSupplier;
    if (!sameSupplier) return false;
    const exactNo =
      Boolean(normInvNo) &&
      Boolean(inv.normalizedInvoiceNumber) &&
      inv.normalizedInvoiceNumber === normInvNo;
    const sameAmountAndDate =
      Math.abs(inv.totalAmount - extracted.totalAmount) <= tol &&
      Boolean(extracted.invoiceDate) &&
      inv.invoiceDate.trim().toLowerCase() === extracted.invoiceDate.trim().toLowerCase();
    return exactNo || sameAmountAndDate;
  });

  if (duplicate) {
    checkedItems.push({
      id: 'duplicate',
      label: 'Duplicate check',
      status: 'serious',
      statusText: 'Serious',
      detail: `Matches earlier invoice ${duplicate.invoiceNumber || duplicate.invoiceDate} (${formatMoney(duplicate.totalAmount, sym)})`,
    });
    elevate('serious', 'Duplicate');
    extraAmount = Math.max(extraAmount, extracted.totalAmount);
    primarySummary = 'Possible duplicate invoice';
    primaryHeadline = 'This invoice may already be uploaded';
    primaryNote = `matches ${duplicate.invoiceNumber || duplicate.invoiceDate}`;
    comparisonTitle = 'Duplicate match';
    expectedLabel = 'Earlier invoice';
    expectedValue = `${duplicate.invoiceNumber || 'Saved bill'} · ${formatMoney(duplicate.totalAmount, sym)}`;
    actualLabel = 'This invoice';
    actualValue = `${extracted.invoiceNumber || 'New bill'} · ${formatMoney(extracted.totalAmount, sym)}`;
    issuesForEmail.push(
      `This looks like a duplicate of invoice ${duplicate.invoiceNumber || duplicate.invoiceDate} for ${formatMoney(duplicate.totalAmount, sym)}.`
    );
  } else {
    checkedItems.push({
      id: 'duplicate',
      label: 'Duplicate check',
      status: 'ok',
      statusText: 'OK',
      detail: 'Not a duplicate',
    });
  }

  // 5. Bank account change check
  const hasInvoiceBank = Boolean(extracted.bankAccountHash || extracted.bankAccountLast4);
  if (hasInvoiceBank) {
    if (matchedSupplier && matchedSupplier.bankAccountHash) {
      const bankDiffers =
        matchedSupplier.bankAccountHash !== extracted.bankAccountHash ||
        (Boolean(matchedSupplier.bankIfsc) &&
          Boolean(extracted.bankIfsc) &&
          matchedSupplier.bankIfsc.toUpperCase() !== extracted.bankIfsc.toUpperCase());

      if (bankDiffers && !bankChangeConfirmed) {
        checkedItems.push({
          id: 'bank',
          label: 'Bank details',
          status: 'serious',
          statusText: 'Serious',
          detail: `Changed from •••• ${matchedSupplier.bankAccountLast4} to •••• ${extracted.bankAccountLast4}`,
        });
        severity = 'serious';
        issueType = 'Bank change';
        primarySummary = 'Bank account changed';
        primaryHeadline = 'Bank details do not match saved supplier';
        primaryNote = 'call supplier using a known number before paying';
        comparisonTitle = 'Payment bank account';
        expectedLabel = 'Saved account';
        expectedValue = `${matchedSupplier.bankName || 'Bank'} •••• ${matchedSupplier.bankAccountLast4}`;
        actualLabel = 'Invoice account';
        actualValue = `${extracted.bankName || 'Bank'} •••• ${extracted.bankAccountLast4}`;
        issuesForEmail.push(
          `The bank account on this invoice (ending in ${extracted.bankAccountLast4}) differs from the account we have on file (ending in ${matchedSupplier.bankAccountLast4}). Please confirm by phone before payment.`
        );
      } else {
        checkedItems.push({
          id: 'bank',
          label: 'Bank details',
          status: 'ok',
          statusText: 'OK',
          detail: bankChangeConfirmed
            ? `New account •••• ${extracted.bankAccountLast4} confirmed by owner`
            : `Matches saved account •••• ${extracted.bankAccountLast4}`,
        });
      }
    } else {
      notCheckedItems.push({
        id: 'bank',
        label: 'Bank change check',
        reason: `First time seeing bank account •••• ${extracted.bankAccountLast4} — save supplier details to guard future bills`,
      });
    }
  } else {
    notCheckedItems.push({
      id: 'bank',
      label: 'Bank details',
      reason: 'No bank account printed on this invoice',
    });
  }

  // 6. Purchase order price & received quantity check
  const matchedOrder = findMatchingOrder(extracted, orders, linkedOrderId);

  if (!matchedOrder) {
    notCheckedItems.push({
      id: 'order-price',
      label: 'Order price',
      reason: 'No order saved for this invoice yet',
    });
    notCheckedItems.push({
      id: 'goods-received',
      label: 'Goods received',
      reason: 'Add the order to check delivery quantity',
    });
  } else {
    // Compare invoice primary line item (or total) against linked order
    const firstItem = extracted.lineItems[0];
    const billedQty = firstItem && firstItem.numericQty > 0 ? firstItem.numericQty : matchedOrder.orderedQty;
    const billedRate =
      firstItem && firstItem.numericRate > 0
        ? firstItem.numericRate
        : billedQty > 0
          ? extracted.subtotalAmount / billedQty
          : extracted.totalAmount;

    const priceTol = Math.max(
      tol,
      (matchedOrder.unitPrice * Math.max(0, settings.priceTolerancePct || 0)) / 100
    );
    const rateDiff = billedRate - matchedOrder.unitPrice;
    const qtyDiff = billedQty - matchedOrder.receivedQty;

    if (matchedOrder.unitPrice > 0 && rateDiff > priceTol) {
      const overcharge = Math.round(rateDiff * billedQty);
      extraAmount = Math.max(extraAmount, overcharge);
      checkedItems.push({
        id: 'order-price',
        label: 'Order price',
        status: 'serious',
        statusText: 'Serious',
        detail: `Order ${formatMoney(matchedOrder.unitPrice, sym)} each, billed ${formatMoney(billedRate, sym)} each`,
      });
      if (issueType !== 'Bank change') {
        severity = 'serious';
        issueType = 'Price';
        primarySummary = 'Price is higher than the order';
        primaryHeadline = `You are being charged ${formatMoney(overcharge, sym)} extra`;
        primaryNote = 'before GST';
        comparisonTitle = `${matchedOrder.itemDescription}, ${billedQty} pieces`;
        expectedLabel = 'Order price';
        expectedValue = `${formatMoney(matchedOrder.unitPrice, sym)} each`;
        actualLabel = 'Invoice price';
        actualValue = `${formatMoney(billedRate, sym)} each`;
      }
      issuesForEmail.push(
        `Our order ${matchedOrder.poNumber || ''} price is ${formatMoney(matchedOrder.unitPrice, sym)} each, but the invoice says ${formatMoney(billedRate, sym)} each. Please send an updated invoice.`
      );
    } else {
      checkedItems.push({
        id: 'order-price',
        label: 'Order price',
        status: 'ok',
        statusText: 'OK',
        detail: `Matches order ${matchedOrder.poNumber || ''} (${formatMoney(matchedOrder.unitPrice, sym)} each)`,
      });
    }

    if (matchedOrder.receivedQty >= 0 && qtyDiff > 0) {
      const missingCost = Math.round(qtyDiff * matchedOrder.unitPrice);
      extraAmount = Math.max(extraAmount, missingCost);
      checkedItems.push({
        id: 'goods-received',
        label: 'Goods received',
        status: 'check',
        statusText: 'Check',
        detail: `Received ${matchedOrder.receivedQty}, billed ${billedQty}`,
      });
      if (severity !== 'serious') {
        severity = 'check';
        issueType = 'Quantity';
        primarySummary = `${qtyDiff} items not received`;
        primaryHeadline = `Billed for ${qtyDiff} extra items`;
        primaryNote =
          missingCost > 0
            ? `worth ${formatMoney(missingCost, sym)} before GST`
            : 'confirm delivery before paying';
        comparisonTitle = matchedOrder.itemDescription;
        expectedLabel = 'Received';
        expectedValue = `${matchedOrder.receivedQty} pieces`;
        actualLabel = 'Billed on invoice';
        actualValue = `${billedQty} pieces`;
      }
      issuesForEmail.push(
        `We received ${matchedOrder.receivedQty} of ${matchedOrder.itemDescription}, but the invoice bills for ${billedQty}. Please confirm the missing ${qtyDiff} items or revise the invoice.`
      );
    } else {
      checkedItems.push({
        id: 'goods-received',
        label: 'Goods received',
        status: 'ok',
        statusText: 'OK',
        detail: `Received ${matchedOrder.receivedQty} pieces`,
      });
    }

    // GST rate comparison against order
    if (matchedOrder.gstRate > 0 && extracted.taxRate > 0 && Math.abs(extracted.taxRate - matchedOrder.gstRate) > 0.5) {
      checkedItems.push({
        id: 'gst-rate',
        label: 'GST rate',
        status: 'check',
        statusText: 'Check',
        detail: `Order expects ${matchedOrder.gstRate}%, invoice charges ${extracted.taxRate}%`,
      });
      if (severity === 'ok') {
        elevate('check', 'GST');
        primarySummary = `GST is ${extracted.taxRate}% instead of ${matchedOrder.gstRate}%`;
        primaryHeadline = `GST rate is ${extracted.taxRate}% instead of ${matchedOrder.gstRate}%`;
        primaryNote = 'confirm tax rate before paying';
      }
      issuesForEmail.push(
        `GST is billed at ${extracted.taxRate}%, while our order expects ${matchedOrder.gstRate}%.`
      );
    }
  }

  // High-value threshold advisory check (safe default ₹50,000)
  if (
    severity === 'ok' &&
    settings.highValueThreshold > 0 &&
    extracted.totalAmount >= settings.highValueThreshold
  ) {
    checkedItems.push({
      id: 'high-value',
      label: 'High-value check',
      status: 'check',
      statusText: 'Check',
      detail: `Above your ${formatMoney(settings.highValueThreshold, sym)} review limit`,
    });
    elevate('check', 'None');
    primarySummary = 'High-value invoice — review before paying';
    primaryHeadline = `Over ${formatMoney(settings.highValueThreshold, sym)} — give it a quick look`;
    primaryNote = 'all automated checks passed';
  }

  // Construct concise, polite plain-English supplier email
  const emailBody =
    issuesForEmail.length > 0
      ? `Hi ${extracted.supplierName},\n\nWe checked your invoice ${extracted.invoiceNumber || ''} (total ${formatMoney(extracted.totalAmount, sym)}).\n\n${issuesForEmail.join('\n\n')}\n\nThank you.`
      : `Hi ${extracted.supplierName},\n\nWe have a quick question about your invoice ${extracted.invoiceNumber || ''} (total ${formatMoney(extracted.totalAmount, sym)}). Could you please confirm the details?\n\nThank you.`;

  return {
    severity,
    issueType,
    extraAmount,
    shortSummary: primarySummary,
    headline: primaryHeadline,
    headlineNote: primaryNote,
    comparisonTitle,
    expectedLabel,
    expectedValue,
    actualLabel,
    actualValue,
    linkedOrderId: matchedOrder?.id || '',
    checkedItems: checkedItems.slice(0, 12),
    notCheckedItems: notCheckedItems.slice(0, 10),
    emailDraft: emailBody.slice(0, 3000),
  };
}

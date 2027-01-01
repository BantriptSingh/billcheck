import assert from 'node:assert/strict';
import { evaluateInvoice, formatMoney, validateGstin } from '../src/lib/verification.ts';
import { getIsolatedTestDbConfig } from './test-db-guard.ts';
import { DEFAULT_COMPANY_SETTINGS, type ExtractedInvoiceData, type InvoiceRecord, type PurchaseOrder, type SupplierRecord } from '../src/types/invoice.ts';

// 1. Verify test DB isolation guard refuses to target live DB
const testDb = getIsolatedTestDbConfig();
console.log(`Test isolation verified: target DB="${testDb.databaseId}" (not live)`);

// 2. GSTIN validation (real mod-36 check digit)
assert.equal(validateGstin('27AABCU9603R1ZN').valid, true, 'Valid GSTIN should pass');
assert.equal(validateGstin('27AABCU9603R1Z0').valid, false, 'Bad check digit should fail');
assert.equal(validateGstin('99INVALID').valid, false, 'Bad format should fail');
assert.equal(validateGstin('').present, false, 'Empty GSTIN should be marked not present');

// 3. Large money formatting (₹99,99,99,999)
assert.equal(formatMoney(999999999, '₹'), '₹99,99,99,999');

// 4. Small shop with no orders: GST, math, duplicates checked; order & delivery marked Not checked
const baseInvoice: ExtractedInvoiceData = {
  readable: true,
  supplierName: 'Kiran Hardware',
  supplierGstin: '27AABCU9603R1ZN',
  invoiceNumber: 'KH-101',
  poNumber: '',
  invoiceDate: '2027-01-01',
  currencySymbol: '₹',
  subtotalAmount: 1000,
  taxAmount: 180,
  taxRate: 18,
  taxLabel: 'GST (18%)',
  totalAmount: 1180,
  bankName: 'HDFC Bank',
  bankAccountLast4: '1234',
  bankAccountHash: 'hash-old-1234',
  bankIfsc: 'HDFC0000123',
  lineItems: [
    { description: 'Bolts', qty: '10', rate: '₹100', amount: '₹1,000', numericQty: 10, numericRate: 100, numericAmount: 1000 },
  ],
};

const noOrderResult = evaluateInvoice({
  extracted: baseInvoice,
  existingInvoices: [],
  suppliers: [],
  orders: [],
  settings: DEFAULT_COMPANY_SETTINGS,
});
assert.equal(noOrderResult.severity, 'ok');
assert.ok(noOrderResult.checkedItems.some((c) => c.id === 'math' && c.status === 'ok'));
assert.ok(noOrderResult.checkedItems.some((c) => c.id === 'gstin' && c.status === 'ok'));
assert.ok(noOrderResult.checkedItems.some((c) => c.id === 'duplicate' && c.status === 'ok'));
assert.ok(noOrderResult.notCheckedItems.some((n) => n.id === 'order-price'));
assert.ok(noOrderResult.notCheckedItems.some((n) => n.id === 'goods-received'));

// 5. Math mismatch caught
const mathBad = evaluateInvoice({
  extracted: { ...baseInvoice, totalAmount: 1500 },
  existingInvoices: [],
  suppliers: [],
  orders: [],
  settings: DEFAULT_COMPANY_SETTINGS,
});
assert.equal(mathBad.severity, 'serious');
assert.equal(mathBad.issueType, 'Math');
assert.equal(mathBad.extraAmount, 320);

// 6. Duplicate detection
const existingInv: InvoiceRecord = {
  id: 'inv-1',
  companyId: 'co-test',
  uploadedBy: 'u1',
  sourceType: 'photo',
  supplierName: 'Kiran Hardware',
  normalizedSupplier: 'kiran hardware',
  supplierGstin: '27AABCU9603R1ZN',
  invoiceNumber: 'KH-101',
  normalizedInvoiceNumber: 'kh 101',
  poNumber: '',
  invoiceDate: '2027-01-01',
  currencySymbol: '₹',
  subtotalAmount: 1000,
  taxAmount: 180,
  taxRate: 18,
  taxLabel: 'GST (18%)',
  totalAmount: 1180,
  extraAmount: 0,
  bankName: 'HDFC Bank',
  bankAccountLast4: '1234',
  bankAccountHash: 'hash-old-1234',
  bankIfsc: 'HDFC0000123',
  bankChangeConfirmed: false,
  severity: 'ok',
  issueType: 'None',
  shortSummary: '',
  headline: '',
  headlineNote: '',
  comparisonTitle: '',
  expectedLabel: '',
  expectedValue: '',
  actualLabel: '',
  actualValue: '',
  linkedOrderId: '',
  checkedItems: [],
  notCheckedItems: [],
  lineItems: [],
  emailDraft: '',
  status: 'approved',
  handledBy: 'u1',
};

const dupResult = evaluateInvoice({
  extracted: baseInvoice,
  existingInvoices: [existingInv],
  suppliers: [],
  orders: [],
  settings: DEFAULT_COMPANY_SETTINGS,
});
assert.equal(dupResult.severity, 'serious');
assert.equal(dupResult.issueType, 'Duplicate');

// 7. Bank account change detection
const savedSupplier: SupplierRecord = {
  id: 'sup-kiran',
  companyId: 'co-test',
  name: 'Kiran Hardware',
  normalizedName: 'kiran hardware',
  gstin: '27AABCU9603R1ZN',
  bankName: 'HDFC Bank',
  bankAccountLast4: '1234',
  bankAccountHash: 'hash-old-1234',
  bankIfsc: 'HDFC0000123',
  bankConfirmedBy: 'u1',
  bankConfirmedNote: 'Initial',
};

const bankResult = evaluateInvoice({
  extracted: { ...baseInvoice, invoiceNumber: 'KH-102', bankAccountLast4: '9999', bankAccountHash: 'hash-new-9999' },
  existingInvoices: [],
  suppliers: [savedSupplier],
  orders: [],
  settings: DEFAULT_COMPANY_SETTINGS,
});
assert.equal(bankResult.severity, 'serious');
assert.equal(bankResult.issueType, 'Bank change');

// 8. Order matching catches overcharge & short delivery
const order: PurchaseOrder = {
  id: 'po-1',
  companyId: 'co-test',
  poNumber: 'PO-9',
  supplierName: 'Kiran Hardware',
  normalizedSupplier: 'kiran hardware',
  itemDescription: 'Bolts',
  orderedQty: 10,
  receivedQty: 8,
  unitPrice: 80,
  gstRate: 18,
  createdBy: 'u1',
};

const orderResult = evaluateInvoice({
  extracted: { ...baseInvoice, invoiceNumber: 'KH-103', poNumber: 'PO-9' },
  existingInvoices: [],
  suppliers: [savedSupplier],
  orders: [order],
  settings: DEFAULT_COMPANY_SETTINGS,
});
assert.equal(orderResult.severity, 'serious');
assert.equal(orderResult.issueType, 'Price');
assert.equal(orderResult.extraAmount, 200);
assert.ok(orderResult.checkedItems.some((c) => c.id === 'goods-received' && c.status === 'check'));

console.log('ALL VERIFICATION UNIT TESTS PASSED (8/8)');

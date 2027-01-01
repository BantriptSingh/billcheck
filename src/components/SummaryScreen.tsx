import type { InvoiceRecord, ThemeMode, VerificationProblem } from '../types/invoice';
import { formatPaise } from '../lib/verification';

interface SummaryScreenProps {
  invoices: InvoiceRecord[];
  theme: ThemeMode;
  onGoToInvoices?: () => void;
}

const PROBLEM_CATEGORIES: Array<{
  label: string;
  codes: VerificationProblem['code'][];
  serious?: boolean;
}> = [
  { label: 'Price', codes: ['PRICE_OVERCHARGE', 'ITEM_NOT_ON_ORDER'] },
  { label: 'Quantity', codes: ['QTY_EXCEEDS_RECEIVED', 'QTY_EXCEEDS_ORDERED'] },
  { label: 'GST', codes: ['GST_AMOUNT_MISMATCH', 'GST_RATE_DISALLOWED', 'GST_RATE_ORDER_MISMATCH', 'TAX_TYPE_MISMATCH'] },
  { label: 'GSTIN', codes: ['INVALID_GSTIN', 'GSTIN_MISMATCH'] },
  { label: 'Math', codes: ['TOTAL_MATH_MISMATCH', 'SUBTOTAL_MISMATCH', 'LINE_ITEM_MATH_ERROR'] },
  { label: 'Billed twice?', codes: ['DUPLICATE_INVOICE'] },
  { label: 'Bank change', codes: ['BANK_ACCOUNT_CHANGED', 'BANK_ACCOUNT_UNCONFIRMED'], serious: true },
  { label: 'Missing / Needs check', codes: ['PROMPT_INJECTION_DETECTED', 'MISSING_REQUIRED_FIELDS', 'MISSING_LINE_DETAILS', 'ORDER_SUPPLIER_MISMATCH', 'ITEM_MATCH_UNCERTAIN'], serious: true },
];

export function SummaryScreen({ invoices, onGoToInvoices }: SummaryScreenProps) {
  const extraCaughtPaise = invoices.reduce((sum, inv) => sum + (Number(inv.extraPaise) || 0), 0);
  const invoicesChecked = invoices.length;
  const needYou = invoices.filter(
    (inv) => inv.status === 'needs_check' || inv.status === 'waiting_approval' || inv.status === 'checking'
  ).length;

  const counts = PROBLEM_CATEGORIES.map((cat) => ({
    label: cat.label,
    serious: cat.serious,
    count: invoices.reduce(
      (acc, inv) =>
        acc + (inv.problems || []).filter((p) => cat.codes.includes(p.code)).length,
      0
    ),
  })).sort((a, b) => b.count - a.count);

  const maxCount = Math.max(1, ...counts.map((c) => c.count));

  const supplierIssueMap = new Map<string, { name: string; issues: number; hasSerious: boolean }>();
  for (const inv of invoices) {
    const probs = inv.problems || [];
    if (probs.length === 0) continue;
    const key = inv.normalizedSupplier || (inv.supplierName || 'unknown').toLowerCase();
    const prev = supplierIssueMap.get(key) || {
      name: inv.supplierName || 'Missing supplier name',
      issues: 0,
      hasSerious: false,
    };
    prev.issues += probs.length;
    if (probs.some((p) => p.severity === 'serious')) prev.hasSerious = true;
    supplierIssueMap.set(key, prev);
  }
  const topSuppliers = Array.from(supplierIssueMap.values())
    .sort((a, b) => b.issues - a.issues)
    .slice(0, 5);

  if (invoices.length === 0) {
    return (
      <main className="flex-1 px-md md:px-2xl pt-lg md:pt-xl pb-2xl max-w-[40rem] w-full flex flex-col justify-center gap-lg">
        <div className="flex flex-col items-start gap-md py-lg border-y border-outline">
          <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg text-on-background">
            Summary
          </h1>
          <p className="font-body text-body-md text-on-surface-variant">
            Not enough data yet. Check your first invoice to see totals and problem counts here.
          </p>
          {onGoToInvoices && (
            <button
              type="button"
              onClick={onGoToInvoices}
              className="w-full sm:w-auto inline-flex items-center justify-center min-h-[52px] px-xl rounded-full bg-primary text-on-primary font-label text-label-lg hover:opacity-90 btn-pop"
            >
              Go to invoices
            </button>
          )}
        </div>
      </main>
    );
  }

  return (
    <main className="flex-1 px-md md:px-2xl pt-sm md:pt-md pb-2xl max-w-5xl w-full flex flex-col gap-xl">
      <div className="flex flex-col gap-xs pb-md border-b border-outline">
        <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg text-on-background">
          Summary
        </h1>
        <p className="font-display text-[clamp(1.75rem,5vw,2.75rem)] leading-tight text-on-background tabular-nums break-words">
          {formatPaise(extraCaughtPaise)}
        </p>
        <p className="font-body text-body-md text-on-surface-variant">
          extra charges caught · {invoicesChecked} checked ·{' '}
          <span className={needYou > 0 ? 'text-status-serious font-bold' : 'text-status-ok font-bold'}>
            {needYou} need you
          </span>
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-xl items-start">
        <section className="lg:col-span-7 flex flex-col gap-md">
          <h2 className="font-headline text-title-md text-on-background pb-xs border-b border-outline">
            Problems by type
          </h2>
          <div className="flex flex-col gap-md">
            {counts.map((item) => {
              const pct = item.count === 0 ? 0 : Math.max(6, Math.round((item.count / maxCount) * 100));
              return (
                <div key={item.label} className="flex flex-col gap-xs">
                  <div className="flex items-center justify-between gap-md">
                    <span className="font-body text-body-md text-on-background">
                      {item.label}
                    </span>
                    <span className="font-label text-label-md text-on-background tabular-nums">
                      {item.count}
                    </span>
                  </div>
                  <div className="w-full h-2.5 rounded-full bg-surface-container overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-200 ${
                        item.serious ? 'bg-status-serious' : 'bg-outline'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="lg:col-span-5 flex flex-col gap-sm">
          <h2 className="font-headline text-title-md text-on-background pb-xs border-b border-outline">
            Suppliers with the most problems
          </h2>
          {topSuppliers.length === 0 ? (
            <p className="py-sm font-body text-body-md text-on-surface-variant">
              No supplier problems found yet.
            </p>
          ) : (
            <div className="flex flex-col divide-y divide-outline-subtle border-b border-outline-subtle">
              {topSuppliers.map((supplier) => (
                <div
                  key={supplier.name}
                  className="flex items-center justify-between gap-md py-md"
                >
                  <span className="font-body text-body-md text-on-background break-words min-w-0">
                    {supplier.name}
                  </span>
                  <span
                    className={`font-label text-label-md tabular-nums shrink-0 ${
                      supplier.hasSerious ? 'text-status-serious' : 'text-status-check'
                    }`}
                  >
                    {supplier.issues} {supplier.issues === 1 ? 'issue' : 'issues'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

import type { InvoiceRecord, ThemeMode, VerificationProblem } from '../types/invoice';
import { formatPaise } from '../lib/verification';

interface SummaryScreenProps {
  invoices: InvoiceRecord[];
  theme: ThemeMode;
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
  { label: 'Duplicate', codes: ['DUPLICATE_INVOICE'] },
  { label: 'Bank change', codes: ['BANK_ACCOUNT_CHANGED', 'BANK_ACCOUNT_UNCONFIRMED'], serious: true },
  { label: 'Safety / Missing', codes: ['PROMPT_INJECTION_DETECTED', 'MISSING_REQUIRED_FIELDS'], serious: true },
];

export function SummaryScreen({ invoices, theme }: SummaryScreenProps) {
  const isGenZ = theme === 'genz';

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

  return (
    <main className="flex-1 px-lg md:px-2xl pt-sm md:pt-md pb-2xl max-w-5xl w-full flex flex-col gap-lg md:gap-xl">
      <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg text-on-background">
        {isGenZ ? 'The recap' : 'Summary'}
      </h1>

      {/* Three Large Numbers — strictly live from Firestore */}
      <section className="flex flex-col md:grid md:grid-cols-3 gap-md md:gap-lg" aria-label="Key totals">
        <div className="bg-surface border border-outline rounded-lg p-md sm:p-lg flex flex-col gap-xs card-pop overflow-hidden min-w-0">
          <span className="font-display text-[clamp(1.5rem,4.5vw,2.25rem)] leading-tight text-on-surface tabular-nums break-words">
            {formatPaise(extraCaughtPaise)}
          </span>
          <span className="font-body text-body-md text-on-surface-variant">
            extra charges caught
          </span>
        </div>

        <div className="grid grid-cols-2 md:contents gap-md">
          <div className="bg-surface border border-outline rounded-lg p-md sm:p-lg flex flex-col gap-xs card-pop overflow-hidden min-w-0">
            <span className="font-display text-[clamp(1.5rem,4.5vw,2.25rem)] leading-tight text-on-surface tabular-nums">
              {invoicesChecked}
            </span>
            <span className="font-body text-body-md text-on-surface-variant">
              invoices checked
            </span>
          </div>

          <div className="bg-surface border border-outline rounded-lg p-md sm:p-lg flex flex-col gap-xs card-pop overflow-hidden min-w-0">
            <span
              className={`font-display text-[clamp(1.5rem,4.5vw,2.25rem)] leading-tight tabular-nums ${
                needYou > 0 ? 'text-status-serious' : 'text-status-ok'
              }`}
            >
              {needYou}
            </span>
            <span className="font-body text-body-md text-on-surface-variant">
              need you
            </span>
          </div>
        </div>
      </section>

      {/* Two-Column Lower Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-lg items-stretch">
        <section className="lg:col-span-7 bg-surface border border-outline rounded-lg p-lg flex flex-col gap-md card-pop">
          <h2 className="font-title text-title-md text-on-surface">
            Problems by type
          </h2>

          {invoices.length === 0 ? (
            <p className="pt-sm border-t border-outline-subtle font-body text-body-md text-on-surface-variant">
              No invoices checked yet.
            </p>
          ) : (
            <div className="flex flex-col gap-md pt-sm border-t border-outline-subtle">
              {counts.map((item) => {
                const pct = item.count === 0 ? 0 : Math.max(6, Math.round((item.count / maxCount) * 100));
                return (
                  <div key={item.label} className="flex flex-col gap-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-body text-body-md text-on-surface">
                        {item.label}
                      </span>
                      <span className="font-label text-label-md text-on-surface tabular-nums">
                        {item.count}
                      </span>
                    </div>
                    <div className="w-full h-3 rounded-full bg-surface-container overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          item.serious ? 'bg-status-serious' : 'bg-primary'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="lg:col-span-5 bg-surface border border-outline rounded-lg p-lg flex flex-col gap-sm card-pop">
          <h2 className="font-title text-title-md text-on-surface pb-xs">
            Suppliers with the most problems
          </h2>

          {topSuppliers.length === 0 ? (
            <p className="pt-sm border-t border-outline-subtle font-body text-body-md text-on-surface-variant">
              No supplier problems yet.
            </p>
          ) : (
            topSuppliers.map((supplier) => (
              <div
                key={supplier.name}
                className="flex items-center justify-between gap-md py-sm md:py-md border-t border-outline-subtle"
              >
                <span className="font-body text-body-md text-on-surface break-words min-w-0">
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
            ))
          )}
        </section>
      </div>
    </main>
  );
}

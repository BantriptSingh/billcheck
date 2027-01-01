import { ArrowRight } from 'lucide-react';
import type { ThemeMode } from '../types/invoice';
import { ThemeToggle } from './ThemeToggle';
import { PWAInstallButton } from './PWAInstallButton';

interface LandingScreenProps {
  theme: ThemeMode;
  onThemeChange: (theme: ThemeMode) => void;
  onContinueWithGoogle: () => void;
  signingIn: boolean;
  authError: string | null;
}

export function LandingScreen({
  theme,
  onThemeChange,
  onContinueWithGoogle,
  signingIn,
  authError,
}: LandingScreenProps) {
  return (
    <div className="min-h-screen flex flex-col bg-background text-on-background">
      <header className="w-full max-w-5xl mx-auto px-md md:px-2xl pt-lg pb-md flex items-center justify-between gap-md">
        <span className="font-headline text-title-lg text-on-background whitespace-nowrap shrink-0">
          BillCheck
        </span>
        <div className="flex items-center gap-sm shrink-0">
          <ThemeToggle theme={theme} onChange={onThemeChange} compact />
        </div>
      </header>

      <main className="flex-1 w-full max-w-5xl mx-auto px-md md:px-2xl py-lg md:py-2xl flex flex-col justify-center gap-xl">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-xl items-start lg:items-center">
          <section className="lg:col-span-7 flex flex-col items-start gap-lg">
            <h1 className="font-headline text-display-lg-mobile md:text-display-lg text-on-background text-balance">
              Check supplier invoices before you pay
            </h1>
            <p className="font-body text-body-lg text-on-surface-variant max-w-[34rem]">
              Built for busy shops and small teams. Works even without purchase orders — add orders anytime for price and delivery checks.
            </p>

            <div className="flex flex-col items-start gap-md w-full sm:w-auto pt-xs">
              <div className="flex flex-wrap items-center gap-md w-full sm:w-auto">
                <button
                  type="button"
                  onClick={onContinueWithGoogle}
                  disabled={signingIn}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-sm min-h-[52px] px-xl rounded-full bg-primary text-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-60 btn-pop"
                >
                  <span>{signingIn ? 'Signing in...' : 'Continue with Google'}</span>
                  <ArrowRight className="w-5 h-5 shrink-0" aria-hidden="true" />
                </button>
                <PWAInstallButton variant="button" />
              </div>

              {authError && (
                <p role="alert" className="font-body text-label-sm text-status-serious">
                  {authError}
                </p>
              )}
            </div>
          </section>

          <section
            className="lg:col-span-5 bg-surface mode-frame rounded-lg p-lg md:p-xl flex flex-col gap-md card-pop"
            aria-label="How BillCheck works"
          >
            <h2 className="font-headline text-title-md text-on-surface">
              Three quick steps
            </h2>
            <ol className="flex flex-col divide-y divide-outline-subtle border-t border-outline-subtle">
              <li className="py-md flex items-baseline gap-md">
                <span className="font-headline text-title-md text-on-surface tabular-nums shrink-0">
                  1.
                </span>
                <div className="flex flex-col gap-xs min-w-0">
                  <span className="font-title text-body-lg font-bold text-on-surface">
                    Add a photo or PDF
                  </span>
                  <span className="font-body text-body-md text-on-surface-variant">
                    Snap with your phone or upload any supplier invoice.
                  </span>
                </div>
              </li>
              <li className="py-md flex items-baseline gap-md">
                <span className="font-headline text-title-md text-on-surface tabular-nums shrink-0">
                  2.
                </span>
                <div className="flex flex-col gap-xs min-w-0">
                  <span className="font-title text-body-lg font-bold text-on-surface">
                    See what was checked
                  </span>
                  <span className="font-body text-body-md text-on-surface-variant">
                    Checks GST, GSTIN, totals, duplicates, and bank changes.
                  </span>
                </div>
              </li>
              <li className="py-md flex items-baseline gap-md">
                <span className="font-headline text-title-md text-on-surface tabular-nums shrink-0">
                  3.
                </span>
                <div className="flex flex-col gap-xs min-w-0">
                  <span className="font-title text-body-lg font-bold text-on-surface">
                    Approve or send back
                  </span>
                  <span className="font-body text-body-md text-on-surface-variant">
                    Stamp the bill approved or copy a clear reply for the supplier.
                  </span>
                </div>
              </li>
            </ol>
          </section>
        </div>
      </main>
    </div>
  );
}

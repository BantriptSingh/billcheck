import type { ThemeMode } from '../types/invoice';
import { ThemeToggle } from './ThemeToggle';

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
  const isGenZ = theme === 'genz';

  return (
    <div className="min-h-screen flex flex-col bg-background text-on-background">
      <header className="w-full max-w-5xl mx-auto px-lg md:px-2xl pt-lg pb-md flex items-center justify-between gap-md">
        <span className="font-headline text-title-lg text-on-background whitespace-nowrap shrink-0">
          BillCheck
        </span>
        <ThemeToggle theme={theme} onChange={onThemeChange} compact />
      </header>

      <main className="flex-1 w-full max-w-5xl mx-auto px-lg md:px-2xl py-xl md:py-2xl flex flex-col justify-center gap-xl">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-xl items-center">
          <section className="lg:col-span-7 flex flex-col items-start gap-lg">
            <h1 className="font-headline text-display-lg-mobile md:text-display-lg text-on-background text-balance">
              {isGenZ
                ? 'Check supplier bills before your money leaves'
                : 'Check supplier invoices before you pay'}
            </h1>
            <p className="font-body text-body-lg text-on-surface-variant max-w-[36rem]">
              {isGenZ
                ? 'Snap a bill or drop a PDF. We catch wrong totals, fake GST numbers, duplicate bills, and sneaky bank changes.'
                : 'Built for busy shops and small teams. Works even without purchase orders — add orders anytime for price and delivery checks.'}
            </p>

            <div className="flex flex-col items-start gap-sm w-full sm:w-auto">
              <button
                type="button"
                onClick={onContinueWithGoogle}
                disabled={signingIn}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-md min-h-[52px] px-xl py-md rounded-full bg-primary text-on-primary font-label text-label-lg transition-opacity duration-120 ease-out hover:opacity-90 disabled:opacity-60 btn-pop"
              >
                <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                  login
                </span>
                <span>{signingIn ? 'Signing in...' : 'Continue with Google'}</span>
              </button>
              {authError && (
                <p role="alert" className="font-body text-label-sm text-status-serious">
                  {authError}
                </p>
              )}
            </div>
          </section>

          <section
            className="lg:col-span-5 bg-surface border border-outline rounded-lg p-lg md:p-xl flex flex-col gap-md card-pop"
            aria-label="How BillCheck works"
          >
            <h2 className="font-title text-title-md text-on-surface">
              Three quick steps
            </h2>
            <ol className="flex flex-col divide-y divide-outline-subtle">
              <li className="py-md flex items-start gap-md">
                <span className="w-8 h-8 rounded-full bg-primary text-on-primary font-headline text-label-md inline-flex items-center justify-center shrink-0">
                  1
                </span>
                <div className="flex flex-col gap-xs min-w-0">
                  <span className="font-title text-body-lg font-bold text-on-surface">
                    Add a photo or PDF
                  </span>
                  <span className="font-body text-body-md text-on-surface-variant">
                    Snap with your phone or upload any supplier bill.
                  </span>
                </div>
              </li>
              <li className="py-md flex items-start gap-md">
                <span className="w-8 h-8 rounded-full bg-primary text-on-primary font-headline text-label-md inline-flex items-center justify-center shrink-0">
                  2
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
              <li className="py-md flex items-start gap-md">
                <span className="w-8 h-8 rounded-full bg-primary text-on-primary font-headline text-label-md inline-flex items-center justify-center shrink-0">
                  3
                </span>
                <div className="flex flex-col gap-xs min-w-0">
                  <span className="font-title text-body-lg font-bold text-on-surface">
                    Approve or send back
                  </span>
                  <span className="font-body text-body-md text-on-surface-variant">
                    Copy a clear reply email for your supplier in one tap.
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

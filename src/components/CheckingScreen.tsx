import { AlertOctagon, CheckCircle2, Circle, Loader2 } from 'lucide-react';
import type { CheckingStepRecord } from '../types/invoice';

interface CheckingScreenProps {
  steps: CheckingStepRecord[];
  error?: string | null;
  onCancel?: () => void;
}

export function CheckingScreen({ steps, error, onCancel }: CheckingScreenProps) {
  return (
    <main className="flex-1 px-md md:px-2xl pt-lg md:pt-xl pb-2xl max-w-[40rem] w-full flex flex-col gap-lg">
      <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg text-on-background text-balance">
        {error ? 'Could not finish checking' : 'Checking invoice'}
      </h1>

      <section
        className="flex flex-col divide-y divide-outline-subtle border-y border-outline"
        aria-label="Checking steps"
      >
        {steps.map((step) => {
          const isDone = step.state === 'done';
          const isFailed = step.state === 'failed';
          const isRunning = step.state === 'running';

          const statusTone =
            isFailed || step.status === 'serious'
              ? 'text-status-serious'
              : step.status === 'check'
                ? 'text-status-check'
                : 'text-status-ok';

          return (
            <div key={step.id} className="flex items-center justify-between gap-md py-md">
              <div className="flex items-center gap-md min-w-0">
                {isDone ? (
                  step.status === 'ok' ? (
                    <CheckCircle2 className={`w-5 h-5 shrink-0 ${statusTone}`} aria-hidden="true" />
                  ) : (
                    <AlertOctagon className={`w-5 h-5 shrink-0 ${statusTone}`} aria-hidden="true" />
                  )
                ) : isFailed ? (
                  <AlertOctagon className="w-5 h-5 shrink-0 text-status-serious" aria-hidden="true" />
                ) : isRunning ? (
                  <Loader2 className="w-5 h-5 shrink-0 text-on-background animate-spin" aria-hidden="true" />
                ) : (
                  <Circle className="w-5 h-5 shrink-0 text-outline-subtle" aria-hidden="true" />
                )}

                <span
                  className={`truncate ${
                    isRunning
                      ? 'font-title text-body-lg font-bold text-on-background'
                      : isDone || isFailed
                        ? 'font-body text-body-md text-on-background'
                        : 'font-body text-body-md text-on-surface-variant'
                  }`}
                >
                  {step.label}
                </span>
              </div>

              <span
                className={`font-label text-label-sm whitespace-nowrap shrink-0 ${
                  isDone || isFailed
                    ? statusTone
                    : isRunning
                      ? 'text-on-background'
                      : 'text-on-surface-variant'
                }`}
              >
                {isDone || isFailed
                  ? step.statusText || (isFailed ? 'Failed' : 'OK')
                  : isRunning
                    ? 'Working'
                    : 'Waiting'}
              </span>
            </div>
          );
        })}
      </section>

      {error && (
        <div className="bg-status-serious-bg border border-status-serious rounded-lg p-lg flex flex-col gap-md">
          <p className="font-body text-body-md text-status-serious">{error}</p>
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="w-full sm:w-auto sm:self-start inline-flex items-center justify-center min-h-[52px] px-xl rounded-full bg-primary text-on-primary font-label text-label-lg btn-pop"
            >
              Back to invoices
            </button>
          )}
        </div>
      )}
    </main>
  );
}

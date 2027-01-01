import type { CheckingStepRecord } from '../types/invoice';

interface CheckingScreenProps {
  steps: CheckingStepRecord[];
  error?: string | null;
  onCancel?: () => void;
}

export function CheckingScreen({ steps, error, onCancel }: CheckingScreenProps) {
  return (
    <main className="flex-1 px-lg md:px-2xl pt-xl pb-2xl max-w-[42rem] w-full flex flex-col gap-xl">
      <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg text-on-background text-balance">
        {error ? 'Could not finish checking' : 'Checking invoice'}
      </h1>

      <section
        className="bg-surface border border-outline rounded-lg p-lg md:p-xl flex flex-col card-pop"
        aria-label="Checking steps"
      >
        {steps.map((step, index) => {
          const isLast = index === steps.length - 1;
          const isDone = step.state === 'done';
          const isFailed = step.state === 'failed';
          const isRunning = step.state === 'running';

          const statusTone = isFailed || step.status === 'serious'
            ? 'text-status-serious'
            : step.status === 'check'
              ? 'text-status-check'
              : 'text-status-ok';

          const badgeTone = isFailed || step.status === 'serious'
            ? 'bg-status-serious-bg text-status-serious border-status-serious'
            : step.status === 'check'
              ? 'bg-status-check-bg text-status-check border-status-check'
              : 'bg-status-ok-bg text-status-ok border-status-ok';

          return (
            <div
              key={step.id}
              className={`flex items-center justify-between gap-md py-md ${
                isLast ? '' : 'border-b border-outline-subtle'
              }`}
            >
              <div className="flex items-center gap-md min-w-0">
                {isDone ? (
                  <span
                    className={`material-symbols-outlined icon-filled text-title-md shrink-0 ${statusTone}`}
                    aria-hidden="true"
                  >
                    {step.status === 'ok' ? 'check_circle' : 'error'}
                  </span>
                ) : isFailed ? (
                  <span
                    className="material-symbols-outlined icon-filled text-status-serious text-title-md shrink-0"
                    aria-hidden="true"
                  >
                    cancel
                  </span>
                ) : isRunning ? (
                  <span
                    className="material-symbols-outlined text-status-check text-title-md shrink-0 animate-pulse"
                    aria-hidden="true"
                  >
                    pending
                  </span>
                ) : (
                  <span
                    className="material-symbols-outlined text-outline-subtle text-title-md shrink-0"
                    aria-hidden="true"
                  >
                    radio_button_unchecked
                  </span>
                )}

                <span
                  className={`truncate ${
                    isRunning
                      ? 'font-title text-title-md text-on-surface'
                      : isDone || isFailed
                        ? 'font-body text-body-lg text-on-surface'
                        : 'font-body text-body-lg text-on-surface-variant/70'
                  }`}
                >
                  {step.label}
                </span>
              </div>

              {isDone || isFailed ? (
                <span
                  className={`px-sm md:px-md py-xs rounded-full border font-label text-label-sm whitespace-nowrap shrink-0 ${badgeTone}`}
                >
                  {step.statusText || (isFailed ? 'Failed' : 'OK')}
                </span>
              ) : isRunning ? (
                <span className="px-sm md:px-md py-xs rounded-full bg-status-check-bg text-status-check border border-status-check font-label text-label-sm whitespace-nowrap shrink-0">
                  Running
                </span>
              ) : (
                <span className="px-sm md:px-md py-xs font-label text-label-sm text-on-surface-variant/60 shrink-0">
                  Waiting
                </span>
              )}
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
              className="self-start inline-flex items-center justify-center min-h-[44px] px-lg py-sm rounded-full bg-primary text-on-primary font-label text-label-md"
            >
              Back to invoices
            </button>
          )}
        </div>
      )}
    </main>
  );
}

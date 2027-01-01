import type { ThemeMode } from '../types/invoice';
import { StatusBadge } from './StatusBadge';

interface PhotoNotReadableScreenProps {
  theme: ThemeMode;
  reason?: string;
  onAddAgain: () => void;
}

export function PhotoNotReadableScreen({
  theme,
  reason,
  onAddAgain,
}: PhotoNotReadableScreenProps) {
  return (
    <main className="flex-1 px-md md:px-2xl pt-lg md:pt-2xl pb-2xl max-w-[40rem] w-full flex flex-col justify-center gap-lg">
      <section className="py-lg border-y border-outline flex flex-col items-start gap-md">
        <StatusBadge severity="check" theme={theme} />
        <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg text-on-background text-balance">
          We could not read this. Please add a clearer photo.
        </h1>
        {reason && (
          <p className="font-body text-body-md text-on-surface-variant">{reason}</p>
        )}

        <div className="pt-sm w-full sm:w-auto">
          <button
            type="button"
            onClick={onAddAgain}
            className="w-full sm:w-auto inline-flex items-center justify-center min-h-[52px] px-xl rounded-full bg-primary text-on-primary font-label text-label-lg hover:opacity-90 btn-pop"
          >
            Add again
          </button>
        </div>
      </section>
    </main>
  );
}

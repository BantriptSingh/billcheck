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
  const isGenZ = theme === 'genz';

  return (
    <main className="flex-1 px-lg md:px-2xl pt-xl md:pt-2xl pb-2xl max-w-[42rem] w-full flex flex-col justify-center gap-xl">
      <section className="bg-surface border border-outline rounded-lg p-xl md:p-2xl flex flex-col items-start gap-md md:gap-lg card-pop">
        <StatusBadge severity="check" theme={theme} />
        <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg text-on-surface text-balance">
          {isGenZ
            ? 'Too blurry to read. Drop a clearer photo.'
            : 'We could not read this. Please add a clearer photo.'}
        </h1>
        {reason && (
          <p className="font-body text-body-md text-on-surface-variant">{reason}</p>
        )}

        <button
          type="button"
          onClick={onAddAgain}
          className="hidden md:inline-flex items-center justify-center min-h-[52px] px-xl py-md rounded-full bg-primary text-on-primary font-label text-label-lg transition-opacity duration-120 ease-out hover:opacity-90 btn-pop"
        >
          <span>Add again</span>
        </button>
      </section>

      <button
        type="button"
        onClick={onAddAgain}
        className="md:hidden w-full inline-flex items-center justify-center min-h-[52px] px-lg py-md rounded-full bg-primary text-on-primary font-label text-label-lg btn-pop"
      >
        <span>Add again</span>
      </button>
    </main>
  );
}

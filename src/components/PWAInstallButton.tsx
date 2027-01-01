import { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'row' | 'button';
}

export function PWAInstallButton({ variant = 'button' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  const handleClick = () => {
    if (isInstallable) {
      void install();
    } else {
      setShowGuide(true);
    }
  };

  return (
    <>
      {variant === 'row' ? (
        <button
          type="button"
          onClick={handleClick}
          className="w-full min-h-[48px] py-sm flex items-center justify-between gap-md text-left text-on-surface hover:opacity-80"
        >
          <span className="inline-flex items-center gap-md font-label text-label-md">
            <Download className="w-5 h-5 shrink-0" aria-hidden="true" />
            <span>Install on home screen</span>
          </span>
          <span className="font-body text-label-sm text-on-surface-variant">
            {isInstallable ? 'Install' : 'How to'}
          </span>
        </button>
      ) : (
        <button
          type="button"
          onClick={handleClick}
          className="inline-flex items-center justify-center gap-sm min-h-[44px] px-lg rounded-full bg-surface text-on-surface border border-outline font-label text-label-sm hover:bg-surface-container whitespace-nowrap shrink-0"
        >
          <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Install app</span>
        </button>
      )}

      {showGuide && (
        <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center">
          <div
            className="fixed inset-0 bg-on-background/40 animate-fade-in"
            onClick={() => setShowGuide(false)}
            aria-hidden="true"
          />
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="install-guide-title"
            className="relative z-50 w-full md:max-w-[26rem] bg-surface mode-frame rounded-t-xl md:rounded-lg p-lg flex flex-col gap-md card-pop animate-sheet-up md:animate-fade-in"
          >
            <div className="flex items-center justify-between gap-md">
              <h2 id="install-guide-title" className="font-headline text-title-lg text-on-surface">
                Add BillCheck to home screen
              </h2>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close"
                className="inline-flex items-center justify-center w-11 h-11 rounded-full border border-outline-subtle text-on-surface hover:bg-surface-container shrink-0"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            {isIOS ? (
              <ol className="flex flex-col gap-sm font-body text-body-md text-on-surface-variant">
                <li className="flex items-start gap-sm">
                  <Share className="w-5 h-5 shrink-0 mt-0.5 text-on-surface" aria-hidden="true" />
                  <span>1. Tap the Share button in Safari at the bottom of your screen.</span>
                </li>
                <li>2. Scroll down and tap Add to Home Screen.</li>
                <li>3. Tap Add to open BillCheck like a phone app.</li>
              </ol>
            ) : (
              <ol className="flex flex-col gap-sm font-body text-body-md text-on-surface-variant">
                <li>1. Open your browser menu (three dots in the corner).</li>
                <li>2. Tap Install app or Add to Home screen.</li>
                <li>3. Confirm to place BillCheck on your home screen.</li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full min-h-[52px] rounded-full bg-primary text-on-primary font-label text-label-lg btn-pop"
            >
              Got it
            </button>
          </section>
        </div>
      )}
    </>
  );
}

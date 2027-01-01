import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

interface OfflineBannerProps {
  onRetry?: () => void;
}

export function OfflineBanner({ onRetry }: OfflineBannerProps) {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="w-full bg-status-check-bg border-b border-outline px-md md:px-2xl py-sm flex items-center justify-between gap-md text-status-check"
    >
      <div className="flex items-center gap-sm min-w-0">
        <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span className="font-label text-label-sm">
          You are offline. Reconnect to upload or approve invoices.
        </span>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="font-label text-label-sm underline underline-offset-4 whitespace-nowrap shrink-0 min-h-[44px] px-xs"
        >
          Retry
        </button>
      )}
    </div>
  );
}

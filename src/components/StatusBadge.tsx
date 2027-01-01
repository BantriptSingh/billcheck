import type { Severity, ThemeMode } from '../types/invoice';

interface StatusBadgeProps {
  severity: Severity;
  theme?: ThemeMode;
  surfaceBg?: boolean;
  compact?: boolean;
  labelOverride?: string;
}

const LABELS: Record<Severity, { clear: string; genz: string }> = {
  ok: { clear: 'OK', genz: 'All good' },
  check: { clear: 'Check', genz: 'Sus' },
  serious: { clear: 'Serious', genz: 'Major' },
};

export function StatusBadge({
  severity,
  theme = 'clear',
  surfaceBg = false,
  compact = false,
  labelOverride,
}: StatusBadgeProps) {
  const styles: Record<Severity, { wrap: string; dot: string }> = {
    ok: {
      wrap: `${surfaceBg ? 'bg-surface' : 'bg-status-ok-bg'} text-status-ok border-status-ok`,
      dot: 'bg-status-ok',
    },
    check: {
      wrap: `${surfaceBg ? 'bg-surface' : 'bg-status-check-bg'} text-status-check border-status-check`,
      dot: 'bg-status-check',
    },
    serious: {
      wrap: `${surfaceBg ? 'bg-surface' : 'bg-status-serious-bg'} text-status-serious border-status-serious`,
      dot: 'bg-status-serious',
    },
  };

  const label = labelOverride ?? (theme === 'genz' ? LABELS[severity].genz : LABELS[severity].clear);
  const pad = compact ? 'px-sm py-xs' : 'px-md py-xs';

  return (
    <span
      role="status"
      className={`inline-flex items-center gap-xs ${pad} rounded-full border font-label text-label-sm whitespace-nowrap shrink-0 ${styles[severity].wrap}`}
    >
      <span className={`w-2 h-2 rounded-full ${styles[severity].dot}`} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

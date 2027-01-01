import { CheckCircle2, AlertTriangle, AlertOctagon } from 'lucide-react';
import type { Severity, ThemeMode } from '../types/invoice';

interface StatusBadgeProps {
  severity: Severity;
  theme?: ThemeMode;
  surfaceBg?: boolean;
  compact?: boolean;
  labelOverride?: string;
}

const LABELS: Record<Severity, string> = {
  ok: 'OK',
  check: 'Check',
  serious: 'Serious',
};

export function StatusBadge({
  severity,
  labelOverride,
}: StatusBadgeProps) {
  const tone: Record<Severity, string> = {
    ok: 'text-status-ok',
    check: 'text-status-check',
    serious: 'text-status-serious',
  };

  const label = labelOverride ?? LABELS[severity];
  const Icon =
    severity === 'ok'
      ? CheckCircle2
      : severity === 'serious'
        ? AlertOctagon
        : AlertTriangle;

  return (
    <span
      role="status"
      className={`inline-flex items-center gap-xs font-label text-label-sm whitespace-nowrap shrink-0 ${tone[severity]}`}
    >
      <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

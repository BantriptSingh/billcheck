import type { ThemeMode } from '../types/invoice';

interface ThemeToggleProps {
  theme: ThemeMode;
  onChange: (theme: ThemeMode) => void;
  compact?: boolean;
}

export function ThemeToggle({ theme, onChange, compact = false }: ThemeToggleProps) {
  const pad = compact ? 'px-sm py-xs' : 'px-md py-xs';

  return (
    <div
      className="inline-flex items-center p-xs rounded-full bg-surface border border-outline card-pop shrink-0"
      role="group"
      aria-label="Theme mode"
    >
      <button
        type="button"
        onClick={() => onChange('clear')}
        aria-pressed={theme === 'clear'}
        className={`${pad} rounded-full font-label text-label-sm whitespace-nowrap shrink-0 transition-colors duration-120 ease-out ${
          theme === 'clear'
            ? 'bg-primary text-on-primary'
            : 'text-on-surface-variant hover:text-on-surface'
        }`}
      >
        Clear
      </button>
      <button
        type="button"
        onClick={() => onChange('genz')}
        aria-pressed={theme === 'genz'}
        className={`${pad} rounded-full font-label text-label-sm whitespace-nowrap shrink-0 transition-colors duration-120 ease-out ${
          theme === 'genz'
            ? 'bg-primary text-on-primary'
            : 'text-on-surface-variant hover:text-on-surface'
        }`}
      >
        Gen Z
      </button>
    </div>
  );
}

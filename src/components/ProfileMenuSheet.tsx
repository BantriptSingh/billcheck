import { useEffect } from 'react';
import { LogOut, Settings, Users, X } from 'lucide-react';
import type { Company, MemberRole, ScreenName, ThemeMode } from '../types/invoice';
import { ThemeToggle } from './ThemeToggle';
import { PWAInstallButton } from './PWAInstallButton';

interface ProfileMenuSheetProps {
  open: boolean;
  company: Company;
  userEmail: string;
  userRole: MemberRole;
  theme: ThemeMode;
  onThemeChange: (next: ThemeMode) => void;
  onNavigate: (screen: ScreenName) => void;
  onSignOut: () => void;
  onClose: () => void;
}

export function ProfileMenuSheet({
  open,
  company,
  userEmail,
  userRole,
  theme,
  onThemeChange,
  onNavigate,
  onSignOut,
  onClose,
}: ProfileMenuSheetProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-40 flex flex-col justify-end md:flex-row md:justify-end">
      <div
        className="fixed inset-0 bg-on-background/40 animate-fade-in"
        onClick={onClose}
        aria-hidden="true"
      />
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="profile-menu-title"
        className="relative z-50 w-full md:w-[380px] md:h-full bg-surface border-t-2 md:border-t-0 md:border-l-2 border-outline rounded-t-xl md:rounded-none p-lg md:p-xl flex flex-col justify-between gap-lg animate-sheet-up md:animate-panel-in"
      >
        <div className="flex flex-col gap-lg">
          <div className="flex items-start justify-between gap-md">
            <div className="flex flex-col gap-xs min-w-0">
              <h2
                id="profile-menu-title"
                className="font-headline text-title-lg text-on-surface break-words"
              >
                {company.name}
              </h2>
              <p className="font-body text-label-sm text-on-surface-variant break-all">
                {userEmail} · {userRole}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close profile menu"
              className="inline-flex items-center justify-center w-11 h-11 rounded-full border border-outline-subtle text-on-surface hover:bg-surface-container shrink-0"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>

          <div className="flex items-center justify-between gap-md py-md border-y border-outline-subtle">
            <span className="font-label text-label-md text-on-surface">Look</span>
            <ThemeToggle theme={theme} onChange={onThemeChange} compact />
          </div>

          <nav className="flex flex-col divide-y divide-outline-subtle" aria-label="Account and company pages">
            <button
              type="button"
              onClick={() => {
                onClose();
                onNavigate('team');
              }}
              className="w-full min-h-[52px] py-sm flex items-center justify-between gap-md text-left text-on-surface hover:opacity-80"
            >
              <span className="inline-flex items-center gap-md font-label text-label-md">
                <Users className="w-5 h-5 shrink-0" aria-hidden="true" />
                <span>Team</span>
              </span>
              <span className="font-body text-label-sm text-on-surface-variant">Roles & invites</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onNavigate('settings');
              }}
              className="w-full min-h-[52px] py-sm flex items-center justify-between gap-md text-left text-on-surface hover:opacity-80"
            >
              <span className="inline-flex items-center gap-md font-label text-label-md">
                <Settings className="w-5 h-5 shrink-0" aria-hidden="true" />
                <span>Settings</span>
              </span>
              <span className="font-body text-label-sm text-on-surface-variant">GST & check rules</span>
            </button>

            <div className="py-xs">
              <PWAInstallButton variant="row" />
            </div>
          </nav>
        </div>

        <button
          type="button"
          onClick={() => {
            onClose();
            onSignOut();
          }}
          className="w-full inline-flex items-center justify-center gap-sm min-h-[52px] px-lg rounded-full bg-surface text-on-surface mode-frame font-label text-label-lg hover:bg-surface-container"
        >
          <LogOut className="w-5 h-5 shrink-0" aria-hidden="true" />
          <span>Sign out</span>
        </button>
      </section>
    </div>
  );
}

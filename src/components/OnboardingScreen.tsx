import { useState, type FormEvent } from 'react';
import type { TeamInvite, ThemeMode } from '../types/invoice';
import { validateGstin } from '../lib/verification';
import { ThemeToggle } from './ThemeToggle';

interface OnboardingScreenProps {
  userEmail: string;
  theme: ThemeMode;
  onThemeChange: (theme: ThemeMode) => void;
  pendingInvites: TeamInvite[];
  onCreateCompany: (companyName: string, gstin: string) => Promise<void>;
  onAcceptInvite: (invite: TeamInvite) => Promise<void>;
  onSignOut: () => void;
}

export function OnboardingScreen({
  userEmail,
  theme,
  onThemeChange,
  pendingInvites,
  onCreateCompany,
  onAcceptInvite,
  onSignOut,
}: OnboardingScreenProps) {
  const [companyName, setCompanyName] = useState('');
  const [gstin, setGstin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanName = companyName.trim();
    if (!cleanName) {
      setError('Please enter your company or shop name.');
      return;
    }
    const cleanGstin = gstin.trim().toUpperCase();
    if (cleanGstin) {
      const check = validateGstin(cleanGstin);
      if (!check.valid) {
        setError(check.reason || 'Please check your GST number.');
        return;
      }
    }
    setBusy(true);
    setError(null);
    try {
      await onCreateCompany(cleanName, cleanGstin);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not set up company. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-background text-on-background">
      <header className="w-full max-w-[36rem] mx-auto px-md md:px-2xl pt-lg pb-md flex items-center justify-between gap-md">
        <span className="font-headline text-title-lg text-on-background">BillCheck</span>
        <div className="flex items-center gap-md">
          <ThemeToggle theme={theme} onChange={onThemeChange} compact />
          <button
            type="button"
            onClick={onSignOut}
            className="min-h-[44px] font-label text-label-sm text-on-surface-variant hover:text-on-surface underline underline-offset-4 whitespace-nowrap"
          >
            Sign out
          </button>
        </div>
      </header>

      <main className="flex-1 w-full max-w-[36rem] mx-auto px-md md:px-2xl py-lg flex flex-col justify-center gap-lg">
        {pendingInvites.length > 0 && (
          <section className="bg-surface mode-frame rounded-lg p-lg flex flex-col gap-md card-pop">
            <h2 className="font-headline text-title-lg text-on-surface">
              You have a team invite
            </h2>
            {pendingInvites.map((invite) => (
              <div
                key={invite.id}
                className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-md pt-md border-t border-outline-subtle"
              >
                <div className="flex flex-col gap-xs min-w-0">
                  <span className="font-title text-title-md text-on-surface truncate">
                    {invite.companyName}
                  </span>
                  <span className="font-body text-label-sm text-on-surface-variant capitalize">
                    Role: {invite.role}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    setError(null);
                    try {
                      await onAcceptInvite(invite);
                    } catch {
                      setError('Could not join this team. Please try again.');
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="inline-flex items-center justify-center min-h-[52px] px-xl rounded-full bg-primary text-on-primary font-label text-label-lg hover:opacity-90 shrink-0 btn-pop"
                >
                  Join team
                </button>
              </div>
            ))}
          </section>
        )}

        <section className="w-full bg-surface mode-frame rounded-lg p-lg md:p-xl flex flex-col gap-lg card-pop">
          <div className="flex flex-col gap-xs min-w-0">
            <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg text-on-surface">
              Set up your company
            </h1>
            <p className="font-body text-body-md text-on-surface-variant break-words">
              Signed in as {userEmail}. New companies start empty with safe default checks.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="flex flex-col gap-md">
            <div className="flex flex-col gap-xs">
              <label htmlFor="company-name" className="font-label text-label-md text-on-surface">
                Company or shop name
              </label>
              <input
                id="company-name"
                type="text"
                autoComplete="organization"
                required
                maxLength={120}
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder="Your company or shop name"
                className="w-full min-h-[48px] rounded-md bg-background mode-frame px-md font-body text-[16px] text-on-background"
              />
            </div>

            <div className="flex flex-col gap-xs">
              <label htmlFor="company-gstin" className="font-label text-label-md text-on-surface">
                Your GST number (optional)
              </label>
              <input
                id="company-gstin"
                type="text"
                autoCapitalize="characters"
                maxLength={15}
                value={gstin}
                onChange={(e) => setGstin(e.target.value.toUpperCase())}
                placeholder="Leave blank if not registered"
                className="w-full min-h-[48px] rounded-md bg-background mode-frame px-md font-body text-[16px] text-on-background uppercase"
              />
            </div>

            {error && (
              <p role="alert" className="font-body text-label-sm text-status-serious">
                {error}
              </p>
            )}

            <div className="pt-xs">
              <button
                type="submit"
                disabled={busy}
                className="w-full sm:w-auto inline-flex items-center justify-center min-h-[52px] px-xl rounded-full bg-primary text-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-60 btn-pop"
              >
                {busy ? 'Creating...' : 'Start checking invoices'}
              </button>
            </div>
          </form>
        </section>
      </main>
    </div>
  );
}

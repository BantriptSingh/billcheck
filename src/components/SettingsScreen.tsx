import { useState, type FormEvent } from 'react';
import type { Company, MemberRole } from '../types/invoice';
import { OFFICIAL_GST_RATES_INDIA } from '../types/invoice';
import { paiseToRupeesString, rupeesToPaise, validateGstin } from '../lib/verification';
import { PWAInstallButton } from './PWAInstallButton';

interface SettingsScreenProps {
  company: Company;
  userEmail: string;
  userRole: MemberRole;
  onSaveSettings: (patch: Partial<Company>) => Promise<void>;
  onSignOut: () => void;
}

export function SettingsScreen({
  company,
  userEmail,
  userRole,
  onSaveSettings,
  onSignOut,
}: SettingsScreenProps) {
  const isOwner = userRole === 'owner';

  const [name, setName] = useState(company.name);
  const [gstin, setGstin] = useState(company.gstin);
  const [roundingRupees, setRoundingRupees] = useState(
    paiseToRupeesString(company.roundingTolerancePaise)
  );
  const [priceTolerancePct, setPriceTolerancePct] = useState(String(company.priceTolerancePct));
  const [highValueRupees, setHighValueRupees] = useState(
    paiseToRupeesString(company.highValueThresholdPaise)
  );
  const [defaultGstRate, setDefaultGstRate] = useState(String(company.defaultGstRate));
  const [allowedRatesText, setAllowedRatesText] = useState(
    (company.allowedGstRates?.length ? company.allowedGstRates : OFFICIAL_GST_RATES_INDIA).join(', ')
  );
  const [requireOwnerForBankChange, setRequireOwnerForBankChange] = useState(
    company.requireOwnerForBankChange
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!isOwner) return;
    if (!name.trim()) {
      setError('Company name cannot be empty.');
      return;
    }
    const cleanGstin = gstin.trim().toUpperCase();
    if (cleanGstin) {
      const check = validateGstin(cleanGstin);
      if (!check.valid) {
        setError(check.reason || 'Please enter a valid GST number.');
        return;
      }
    }

    const parsedRates = Array.from(
      new Set(
        allowedRatesText
          .split(',')
          .map((part) => Number(part.trim()))
          .filter((n) => Number.isFinite(n) && n >= 0 && n <= 50)
      )
    ).sort((a, b) => a - b);

    if (parsedRates.length === 0) {
      setError('Enter at least one allowed GST rate between 0 and 50.');
      return;
    }

    setSaving(true);
    setError(null);
    setSavedMsg(false);
    try {
      await onSaveSettings({
        name: name.trim(),
        gstin: cleanGstin,
        roundingTolerancePaise: Math.max(0, Math.min(50000, rupeesToPaise(roundingRupees))),
        priceTolerancePct: Math.max(0, Math.min(25, Number(priceTolerancePct) || 0)),
        highValueThresholdPaise: Math.max(0, rupeesToPaise(highValueRupees)),
        defaultGstRate: Math.max(0, Math.min(50, Number(defaultGstRate) || 18)),
        allowedGstRates: parsedRates,
        requireOwnerForBankChange,
      });
      setAllowedRatesText(parsedRates.join(', '));
      setSavedMsg(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save settings. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="flex-1 px-md md:px-2xl pt-sm md:pt-md pb-2xl max-w-3xl w-full flex flex-col gap-xl">
      <div className="flex flex-col gap-xs pb-md border-b border-outline">
        <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg text-on-background">
          Settings
        </h1>
        {!isOwner && (
          <p className="font-body text-label-sm text-on-surface-variant">
            View only. Ask a company owner to edit GST or verification rules.
          </p>
        )}
      </div>

      <form onSubmit={handleSubmit} className="flex flex-col gap-md pb-lg border-b border-outline-subtle">
        <h2 className="font-headline text-title-md text-on-background">Company and check rules</h2>

        <div className="flex flex-col gap-xs">
          <label htmlFor="set-name" className="font-label text-label-sm text-on-background">
            Company name
          </label>
          <input
            id="set-name"
            type="text"
            disabled={!isOwner}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full min-h-[48px] rounded-md bg-surface mode-frame px-md font-body text-[16px] text-on-surface disabled:opacity-70"
          />
        </div>

        <div className="flex flex-col gap-xs">
          <label htmlFor="set-gstin" className="font-label text-label-sm text-on-background">
            Your GST number (optional)
          </label>
          <input
            id="set-gstin"
            type="text"
            autoCapitalize="characters"
            maxLength={15}
            disabled={!isOwner}
            value={gstin}
            onChange={(e) => setGstin(e.target.value.toUpperCase())}
            placeholder="Blank if not GST-registered"
            className="w-full min-h-[48px] rounded-md bg-surface mode-frame px-md font-body text-[16px] text-on-surface uppercase disabled:opacity-70"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-md pt-sm border-t border-outline-subtle">
          <div className="flex flex-col gap-xs">
            <label htmlFor="set-round" className="font-label text-label-sm text-on-background">
              Rounding difference allowed (₹)
            </label>
            <input
              id="set-round"
              type="number"
              inputMode="decimal"
              min="0"
              max="500"
              step="0.01"
              disabled={!isOwner}
              value={roundingRupees}
              onChange={(e) => setRoundingRupees(e.target.value)}
              className="w-full min-h-[48px] rounded-md bg-surface mode-frame px-md font-body text-[16px] text-on-surface tabular-nums disabled:opacity-70"
            />
          </div>

          <div className="flex flex-col gap-xs">
            <label htmlFor="set-price-tol" className="font-label text-label-sm text-on-background">
              Price difference allowed (%)
            </label>
            <input
              id="set-price-tol"
              type="number"
              inputMode="decimal"
              min="0"
              max="25"
              step="any"
              disabled={!isOwner}
              value={priceTolerancePct}
              onChange={(e) => setPriceTolerancePct(e.target.value)}
              className="w-full min-h-[48px] rounded-md bg-surface mode-frame px-md font-body text-[16px] text-on-surface tabular-nums disabled:opacity-70"
            />
          </div>

          <div className="flex flex-col gap-xs">
            <label htmlFor="set-high" className="font-label text-label-sm text-on-background">
              Flag invoices above (₹)
            </label>
            <input
              id="set-high"
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              disabled={!isOwner}
              value={highValueRupees}
              onChange={(e) => setHighValueRupees(e.target.value)}
              className="w-full min-h-[48px] rounded-md bg-surface mode-frame px-md font-body text-[16px] text-on-surface tabular-nums disabled:opacity-70"
            />
          </div>

          <div className="flex flex-col gap-xs">
            <label htmlFor="set-gst-rate" className="font-label text-label-sm text-on-background">
              Default GST rate (%)
            </label>
            <input
              id="set-gst-rate"
              type="number"
              inputMode="decimal"
              min="0"
              max="50"
              step="any"
              disabled={!isOwner}
              value={defaultGstRate}
              onChange={(e) => setDefaultGstRate(e.target.value)}
              className="w-full min-h-[48px] rounded-md bg-surface mode-frame px-md font-body text-[16px] text-on-surface tabular-nums disabled:opacity-70"
            />
          </div>
        </div>

        <div className="flex flex-col gap-xs">
          <label htmlFor="set-allowed-gst" className="font-label text-label-sm text-on-background">
            Allowed GST rates (comma-separated %)
          </label>
          <input
            id="set-allowed-gst"
            type="text"
            disabled={!isOwner}
            value={allowedRatesText}
            onChange={(e) => setAllowedRatesText(e.target.value)}
            placeholder="Comma-separated tax rates"
            className="w-full min-h-[48px] rounded-md bg-surface mode-frame px-md font-body text-[16px] text-on-surface tabular-nums disabled:opacity-70"
          />
          <p className="font-body text-label-sm text-on-surface-variant">
            Default slabs follow official GST Council rates effective Sept 22, 2025: 0%, 0.25%, 3%, 5%, 18%, 40%.
          </p>
        </div>

        <label className="flex items-start gap-sm pt-xs min-h-[44px] cursor-pointer">
          <input
            type="checkbox"
            disabled={!isOwner}
            checked={requireOwnerForBankChange}
            onChange={(e) => setRequireOwnerForBankChange(e.target.checked)}
            className="mt-1 h-5 w-5 accent-primary shrink-0"
          />
          <span className="font-body text-body-md text-on-background">
            Require an owner to confirm bank account changes before anyone can approve payment
          </span>
        </label>

        {error && (
          <p role="alert" className="text-label-sm text-status-serious">
            {error}
          </p>
        )}
        {savedMsg && (
          <p role="status" className="text-label-sm text-status-ok">
            Settings saved.
          </p>
        )}

        {isOwner && (
          <div className="pt-xs">
            <button
              type="submit"
              disabled={saving}
              className="w-full sm:w-auto inline-flex items-center justify-center min-h-[52px] px-xl rounded-full bg-primary text-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-60 btn-pop"
            >
              {saving ? 'Saving...' : 'Save settings'}
            </button>
          </div>
        )}
      </form>

      <section className="flex flex-col gap-md">
        <PWAInstallButton variant="row" />
        <div className="pt-md border-t border-outline-subtle flex flex-col sm:flex-row sm:items-center sm:justify-between gap-md">
          <div className="flex flex-col gap-xs min-w-0">
            <span className="font-title text-body-md font-bold text-on-background">Signed in</span>
            <span className="font-body text-label-sm text-on-surface-variant break-all">
              {userEmail} · {userRole}
            </span>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            className="self-start sm:self-auto inline-flex items-center justify-center min-h-[44px] px-lg rounded-full bg-surface text-on-surface mode-frame font-label text-label-sm hover:bg-surface-container shrink-0"
          >
            Sign out
          </button>
        </div>
      </section>
    </main>
  );
}

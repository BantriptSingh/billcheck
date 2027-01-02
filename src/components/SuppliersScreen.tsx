import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { GitMerge, Pencil, Phone, Plus, ShieldCheck, X } from 'lucide-react';
import type {
  InvoiceRecord,
  MemberRole,
  OrderDeliveryV2,
  OrderV2,
  SupplierV2,
} from '../types/invoice';
import {
  computeSupplierTrustScore,
  findSimilarSuppliers,
  formatDisplayDate,
  formatPaise,
  type SimilarSupplierPair,
} from '../lib/verification';
import { OrdersPanel } from './OrdersPanel';

interface SuppliersScreenProps {
  suppliers: SupplierV2[];
  invoices: InvoiceRecord[];
  orders: OrderV2[];
  deliveries: OrderDeliveryV2[];
  userRole: MemberRole;
  onOpenAdd: () => void;
  onOpenNewOrder: () => void;
  onSelectInvoice: (invoice: InvoiceRecord) => void;
  onRecordDelivery: (input: {
    orderId: string;
    receivedDate: string;
    items: Array<{ itemId: string; deliveredQty: string }>;
  }) => Promise<void>;
  onSaveSupplierContact: (input: {
    existing?: SupplierV2 | null;
    name: string;
    gstin: string;
    phone: string;
  }) => Promise<void>;
  onMergeSuppliers: (primary: SupplierV2, duplicate: SupplierV2) => Promise<void>;
}

type DirectorySubView = 'suppliers' | 'orders';

export function SuppliersScreen({
  suppliers,
  invoices,
  orders,
  deliveries,
  userRole,
  onOpenAdd,
  onOpenNewOrder,
  onSelectInvoice,
  onRecordDelivery,
  onSaveSupplierContact,
  onMergeSuppliers,
}: SuppliersScreenProps) {
  const [subView, setSubView] = useState<DirectorySubView>('suppliers');
  const [selectedSupplierId, setSelectedSupplierId] = useState<string | null>(null);
  const [contactSheetSupplier, setContactSheetSupplier] = useState<SupplierV2 | 'new' | null>(null);
  const [mergePair, setMergePair] = useState<SimilarSupplierPair | null>(null);
  const [keepFirstInMerge, setKeepFirstInMerge] = useState(true);

  const [nameInput, setNameInput] = useState('');
  const [gstinInput, setGstinInput] = useState('');
  const [phoneInput, setPhoneInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canWrite = userRole === 'owner' || userRole === 'reviewer';
  const isOwner = userRole === 'owner';

  const activeSuppliers = useMemo(
    () => suppliers.filter((s) => !s.mergedIntoSupplierId),
    [suppliers]
  );

  const similarPairs = useMemo(() => findSimilarSuppliers(activeSuppliers), [activeSuppliers]);

  const selectedSupplier = useMemo(
    () => activeSuppliers.find((s) => s.id === selectedSupplierId) || null,
    [activeSuppliers, selectedSupplierId]
  );

  useEffect(() => {
    if (!selectedSupplier && !contactSheetSupplier && !mergePair) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (contactSheetSupplier) {
          setContactSheetSupplier(null);
        } else if (mergePair) {
          setMergePair(null);
        } else {
          setSelectedSupplierId(null);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedSupplier, contactSheetSupplier, mergePair]);

  const getSupplierInvoices = (sup: SupplierV2) =>
    invoices.filter(
      (inv) =>
        inv.supplierId === sup.id ||
        (Boolean(sup.gstin) && inv.supplierGstin === sup.gstin) ||
        (Boolean(sup.normalizedName) && inv.normalizedSupplier === sup.normalizedName)
    );

  const openContactSheet = (target: SupplierV2 | 'new') => {
    setContactSheetSupplier(target);
    if (target === 'new') {
      setNameInput('');
      setGstinInput('');
      setPhoneInput('');
    } else {
      setNameInput(target.name || '');
      setGstinInput(target.gstin || '');
      setPhoneInput(target.phone || '');
    }
    setError(null);
  };

  const handleSaveContact = async (e: FormEvent) => {
    e.preventDefault();
    if (nameInput.trim().length < 2) {
      setError('Enter the supplier name.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSaveSupplierContact({
        existing: contactSheetSupplier && contactSheetSupplier !== 'new' ? contactSheetSupplier : null,
        name: nameInput.trim(),
        gstin: gstinInput.trim().toUpperCase(),
        phone: phoneInput.trim(),
      });
      setContactSheetSupplier(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save supplier.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmMerge = async () => {
    if (!mergePair) return;
    const primary = keepFirstInMerge ? mergePair.primary : mergePair.duplicate;
    const duplicate = keepFirstInMerge ? mergePair.duplicate : mergePair.primary;
    setBusy(true);
    setError(null);
    try {
      await onMergeSuppliers(primary, duplicate);
      setMergePair(null);
      if (selectedSupplierId === duplicate.id) {
        setSelectedSupplierId(primary.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not merge suppliers.');
    } finally {
      setBusy(false);
    }
  };

  const selectedInvoices = selectedSupplier ? getSupplierInvoices(selectedSupplier) : [];
  const selectedTrust = selectedSupplier
    ? computeSupplierTrustScore(selectedSupplier, selectedInvoices)
    : null;

  return (
    <>
      <main className="flex-1 px-md md:px-2xl pt-sm md:pt-md pb-2xl max-w-4xl w-full flex flex-col gap-lg">
        {/* 1st: Heading + sub-view toggle (Suppliers | Orders & deliveries) */}
        <div className="flex flex-col gap-md pb-md border-b border-outline">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-sm">
            <div className="flex flex-col gap-xs min-w-0">
              <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg text-on-background">
                {subView === 'suppliers' ? 'Suppliers' : 'Orders & deliveries'}
              </h1>
              <p className="font-body text-body-md text-on-surface-variant">
                {subView === 'suppliers'
                  ? `${activeSuppliers.length} saved ${activeSuppliers.length === 1 ? 'supplier' : 'suppliers'}`
                  : `${orders.length} saved ${orders.length === 1 ? 'order' : 'orders'}`}
              </p>
            </div>

            {subView === 'suppliers' && canWrite && (
              <button
                type="button"
                onClick={() => openContactSheet('new')}
                className="self-start sm:self-auto inline-flex items-center justify-center gap-xs min-h-[44px] px-lg rounded-full bg-surface text-on-surface mode-frame font-label text-label-sm hover:bg-surface-container shrink-0"
              >
                <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Add supplier</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-xs" role="tablist" aria-label="Suppliers and orders switch">
            <button
              type="button"
              role="tab"
              aria-selected={subView === 'suppliers'}
              onClick={() => setSubView('suppliers')}
              className={`min-h-[44px] px-lg rounded-full font-label text-label-sm transition-colors ${
                subView === 'suppliers'
                  ? 'bg-primary text-on-primary'
                  : 'bg-surface text-on-surface mode-frame hover:bg-surface-container'
              }`}
            >
              Suppliers ({activeSuppliers.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subView === 'orders'}
              onClick={() => setSubView('orders')}
              className={`min-h-[44px] px-lg rounded-full font-label text-label-sm transition-colors ${
                subView === 'orders'
                  ? 'bg-primary text-on-primary'
                  : 'bg-surface text-on-surface mode-frame hover:bg-surface-container'
              }`}
            >
              Orders & deliveries ({orders.length})
            </button>
          </div>
        </div>

        {subView === 'orders' ? (
          <OrdersPanel
            orders={orders}
            deliveries={deliveries}
            userRole={userRole}
            onOpenNewOrder={onOpenNewOrder}
            onRecordDelivery={onRecordDelivery}
          />
        ) : activeSuppliers.length === 0 ? (
          <section className="py-lg border-y border-outline flex flex-col items-start gap-md max-w-[40rem]">
            <h2 className="font-headline text-title-lg text-on-background">
              No suppliers saved yet
            </h2>
            <p className="font-body text-body-md text-on-surface-variant">
              Add a supplier with their callback phone number now, or upload an invoice to build your directory automatically.
            </p>
            {canWrite ? (
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-md pt-xs w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => openContactSheet('new')}
                  className="inline-flex items-center justify-center gap-sm min-h-[52px] px-xl rounded-full bg-primary text-on-primary font-label text-label-lg hover:opacity-90 btn-pop"
                >
                  <Plus className="w-5 h-5 shrink-0" aria-hidden="true" />
                  <span>Add supplier</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenAdd}
                  className="inline-flex items-center justify-center min-h-[52px] px-xl rounded-full bg-surface text-on-surface mode-frame font-label text-label-lg hover:bg-surface-container"
                >
                  Add invoice
                </button>
              </div>
            ) : (
              <p className="font-body text-label-sm text-on-surface-variant">
                You have viewer access. Ask an owner or reviewer to add suppliers or invoices.
              </p>
            )}
          </section>
        ) : (
          <div className="flex flex-col gap-lg">
            {/* Similar-supplier duplicate detection alert */}
            {similarPairs.length > 0 && (
              <section
                aria-label="Possible duplicate suppliers"
                className="bg-status-check-bg border border-status-check rounded-lg p-md flex flex-col gap-sm"
              >
                <h2 className="font-headline text-title-md text-status-check">
                  Is this the same supplier?
                </h2>
                <div className="flex flex-col divide-y divide-outline-subtle">
                  {similarPairs.map((pair) => (
                    <div
                      key={`${pair.primary.id}-${pair.duplicate.id}`}
                      className="py-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-sm"
                    >
                      <div className="flex flex-col gap-xs min-w-0">
                        <span className="font-body text-body-md font-bold text-on-background break-words">
                          {pair.primary.name} &amp; {pair.duplicate.name}
                        </span>
                        <span className="font-body text-label-sm text-on-surface-variant">
                          {pair.reason}
                        </span>
                      </div>
                      {isOwner ? (
                        <button
                          type="button"
                          onClick={() => {
                            setMergePair(pair);
                            setKeepFirstInMerge(true);
                            setError(null);
                          }}
                          className="self-start sm:self-auto inline-flex items-center justify-center gap-xs min-h-[44px] px-md rounded-full bg-surface text-on-surface mode-frame font-label text-label-sm hover:bg-surface-container shrink-0"
                        >
                          <GitMerge className="w-4 h-4 shrink-0" aria-hidden="true" />
                          <span>Merge</span>
                        </button>
                      ) : (
                        <span className="font-body text-label-sm text-on-surface-variant shrink-0">
                          Owner can merge
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Ruled supplier list */}
            <section
              className="flex flex-col divide-y divide-outline-subtle border-y border-outline"
              aria-label="Saved suppliers"
            >
              {activeSuppliers.map((sup) => {
                const supInvoices = getSupplierInvoices(sup);
                const trust = computeSupplierTrustScore(sup, supInvoices);
                return (
                  <button
                    key={sup.id}
                    type="button"
                    onClick={() => setSelectedSupplierId(sup.id)}
                    className="w-full text-left py-md flex flex-col sm:flex-row sm:items-center sm:justify-between gap-sm hover:bg-surface/60 transition-colors px-xs -mx-xs rounded-md"
                  >
                    <div className="flex flex-col gap-xs min-w-0 flex-1">
                      <span className="font-title text-title-md text-on-surface break-words">
                        {sup.name}
                      </span>
                      <span className="font-body text-label-sm text-on-surface-variant flex flex-wrap items-center gap-x-sm gap-y-xs tabular-nums">
                        <span>{sup.gstin ? `GSTIN ${sup.gstin}` : 'No GSTIN saved'}</span>
                        {sup.phone && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{sup.phone}</span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span>
                          {supInvoices.length} {supInvoices.length === 1 ? 'invoice' : 'invoices'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {trust.score === null
                            ? trust.label
                            : `Trust ${trust.score}/100 (${trust.label})`}
                        </span>
                      </span>
                    </div>

                    <div className="flex items-center gap-sm shrink-0">
                      {sup.bankAccountLast4 ? (
                        <span className="inline-flex items-center gap-xs font-label text-label-sm text-status-ok tabular-nums">
                          <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                          <span>Bank •••• {sup.bankAccountLast4}</span>
                        </span>
                      ) : (
                        <span className="font-body text-label-sm text-on-surface-variant">
                          Bank not verified yet
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </section>
          </div>
        )}
      </main>

      {/* Supplier Detail Bottom Sheet / Side Panel */}
      {selectedSupplier && (
        <div className="fixed inset-0 z-40 flex flex-col justify-end md:flex-row md:justify-end">
          <div
            className="fixed inset-0 bg-on-background/40 animate-fade-in"
            onClick={() => setSelectedSupplierId(null)}
            aria-hidden="true"
          />
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="supplier-detail-title"
            className="relative z-50 w-full md:w-[460px] md:h-full max-h-[88vh] md:max-h-full overflow-y-auto bg-surface border-t-2 md:border-t-0 md:border-l-2 border-outline rounded-t-xl md:rounded-none p-lg md:p-xl flex flex-col gap-lg animate-sheet-up md:animate-panel-in"
          >
            <div className="flex items-start justify-between gap-md">
              <div className="flex flex-col gap-xs min-w-0">
                <h2 id="supplier-detail-title" className="font-headline text-title-lg text-on-surface break-words">
                  {selectedSupplier.name}
                </h2>
                <p className="font-body text-label-sm text-on-surface-variant">
                  {selectedSupplier.gstin ? `GSTIN ${selectedSupplier.gstin}` : 'No GSTIN on file'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSupplierId(null)}
                aria-label="Close supplier details"
                className="inline-flex items-center justify-center w-11 h-11 rounded-full border border-outline-subtle text-on-surface hover:bg-surface-container shrink-0"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            {canWrite && (
              <div>
                <button
                  type="button"
                  onClick={() => openContactSheet(selectedSupplier)}
                  className="inline-flex items-center gap-xs min-h-[44px] px-md rounded-full bg-surface text-on-surface mode-frame font-label text-label-sm hover:bg-surface-container"
                >
                  <Pencil className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Edit contact &amp; callback phone</span>
                </button>
              </div>
            )}

            <div className="flex flex-col divide-y divide-outline-subtle border-y border-outline-subtle">
              <div className="py-md flex items-center justify-between gap-md">
                <span className="font-body text-body-md text-on-surface-variant">Callback phone</span>
                {selectedSupplier.phone ? (
                  <a
                    href={`tel:${selectedSupplier.phone.replace(/[^\d+]/g, '')}`}
                    className="inline-flex items-center gap-xs font-label text-label-md text-on-surface underline underline-offset-4 tabular-nums"
                  >
                    <Phone className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{selectedSupplier.phone}</span>
                  </a>
                ) : (
                  <span className="font-body text-label-sm text-on-surface-variant">
                    Not saved yet
                  </span>
                )}
              </div>

              <div className="py-md flex items-center justify-between gap-md">
                <span className="font-body text-body-md text-on-surface-variant">Verified bank</span>
                <span className="font-label text-label-md text-on-surface tabular-nums text-right">
                  {selectedSupplier.bankAccountLast4
                    ? `${selectedSupplier.bankName || 'Account'} •••• ${selectedSupplier.bankAccountLast4}`
                    : 'Not verified yet'}
                </span>
              </div>

              {selectedSupplier.bankIfsc && (
                <div className="py-md flex items-center justify-between gap-md">
                  <span className="font-body text-body-md text-on-surface-variant">IFSC</span>
                  <span className="font-label text-label-md text-on-surface tabular-nums">
                    {selectedSupplier.bankIfsc}
                  </span>
                </div>
              )}

              <div className="py-md flex items-center justify-between gap-md">
                <span className="font-body text-body-md text-on-surface-variant">Total checked</span>
                <span className="font-label text-label-md text-on-surface tabular-nums">
                  {formatPaise(selectedInvoices.reduce((s, i) => s + (i.totalPaise || 0), 0))}
                </span>
              </div>
            </div>

            {/* Transparent Supplier Trust Score */}
            {selectedTrust && (
              <div className="flex flex-col gap-xs">
                <div className="flex items-baseline justify-between gap-sm">
                  <h3 className="font-headline text-title-md text-on-surface">Trust score</h3>
                  <span className="font-label text-label-md text-on-surface tabular-nums">
                    {selectedTrust.score === null
                      ? selectedTrust.label
                      : `${selectedTrust.score}/100 · ${selectedTrust.label}`}
                  </span>
                </div>
                <ul className="flex flex-col gap-xs list-disc pl-lg font-body text-label-sm text-on-surface-variant">
                  {selectedTrust.reasons.map((reason, idx) => (
                    <li key={idx}>{reason}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex flex-col gap-xs">
              <h3 className="font-label text-label-sm text-on-surface-variant">
                Recent invoices ({selectedInvoices.length})
              </h3>
              {selectedInvoices.length === 0 ? (
                <p className="font-body text-body-md text-on-surface-variant">
                  Not enough data yet.
                </p>
              ) : (
                <div className="flex flex-col divide-y divide-outline-subtle border-t border-outline-subtle">
                  {selectedInvoices.slice(0, 8).map((inv) => (
                    <button
                      key={inv.id}
                      type="button"
                      onClick={() => {
                        setSelectedSupplierId(null);
                        onSelectInvoice(inv);
                      }}
                      className="w-full text-left py-sm flex items-center justify-between gap-md hover:opacity-80"
                    >
                      <span className="font-body text-body-md text-on-surface truncate">
                        {inv.invoiceNumber || formatDisplayDate(inv.invoiceDate) || 'Invoice'}
                      </span>
                      <span className="font-label text-label-md text-on-surface tabular-nums shrink-0">
                        {formatPaise(inv.totalPaise, inv.currencySymbol)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {/* Add / Edit Supplier Contact Sheet */}
      {contactSheetSupplier && (
        <div className="fixed inset-0 z-50 flex items-end md:flex-row md:justify-end">
          <div
            className="fixed inset-0 bg-on-background/50 animate-fade-in"
            onClick={() => setContactSheetSupplier(null)}
            aria-hidden="true"
          />
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="supplier-contact-title"
            className="relative z-50 w-full md:w-[440px] md:h-full max-h-[88vh] md:max-h-full overflow-y-auto bg-surface border-t-2 md:border-t-0 md:border-l-2 border-outline rounded-t-xl md:rounded-none p-lg md:p-xl flex flex-col gap-md animate-sheet-up md:animate-panel-in"
          >
            <div className="flex items-center justify-between gap-md">
              <h2 id="supplier-contact-title" className="font-headline text-title-lg text-on-surface">
                {contactSheetSupplier === 'new' ? 'Add supplier' : 'Edit supplier contact'}
              </h2>
              <button
                type="button"
                onClick={() => setContactSheetSupplier(null)}
                aria-label="Close"
                className="inline-flex items-center justify-center w-11 h-11 rounded-full border border-outline-subtle text-on-surface hover:bg-surface-container shrink-0"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <p className="font-body text-body-md text-on-surface-variant">
              Save a verified callback phone number so your team sees it automatically if this supplier ever sends a new bank account.
            </p>

            <form onSubmit={handleSaveContact} className="flex flex-col gap-md">
              <div className="flex flex-col gap-xs">
                <label htmlFor="sup-name" className="font-label text-label-sm text-on-surface">
                  Supplier name
                </label>
                <input
                  id="sup-name"
                  type="text"
                  required
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  className="w-full min-h-[48px] rounded-md bg-background mode-frame px-md font-body text-[16px] text-on-background"
                />
              </div>

              <div className="flex flex-col gap-xs">
                <label htmlFor="sup-gstin" className="font-label text-label-sm text-on-surface">
                  GSTIN (optional)
                </label>
                <input
                  id="sup-gstin"
                  type="text"
                  maxLength={15}
                  value={gstinInput}
                  onChange={(e) => setGstinInput(e.target.value.toUpperCase())}
                  className="w-full min-h-[48px] rounded-md bg-background mode-frame px-md font-body text-[16px] text-on-background uppercase"
                />
              </div>

              <div className="flex flex-col gap-xs">
                <label htmlFor="sup-phone" className="font-label text-label-sm text-on-surface">
                  Verified callback phone (optional)
                </label>
                <input
                  id="sup-phone"
                  type="tel"
                  inputMode="tel"
                  value={phoneInput}
                  onChange={(e) => setPhoneInput(e.target.value)}
                  placeholder="Phone number for bank-change callbacks"
                  className="w-full min-h-[48px] rounded-md bg-background mode-frame px-md font-body text-[16px] text-on-background tabular-nums"
                />
              </div>

              {error && (
                <p role="alert" className="font-body text-label-sm text-status-serious">
                  {error}
                </p>
              )}

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-md pt-xs">
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center justify-center min-h-[52px] px-xl rounded-full bg-primary text-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-60 btn-pop"
                >
                  {busy ? 'Saving...' : 'Save supplier'}
                </button>
                <button
                  type="button"
                  onClick={() => setContactSheetSupplier(null)}
                  className="inline-flex items-center justify-center min-h-[52px] px-lg rounded-full bg-surface text-on-surface mode-frame font-label text-label-lg hover:bg-surface-container"
                >
                  Cancel
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {/* Owner-only Merge Duplicate Suppliers Sheet */}
      {mergePair && (
        <div className="fixed inset-0 z-50 flex items-end md:flex-row md:justify-end">
          <div
            className="fixed inset-0 bg-on-background/50 animate-fade-in"
            onClick={() => setMergePair(null)}
            aria-hidden="true"
          />
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="merge-supplier-title"
            className="relative z-50 w-full md:w-[460px] md:h-full max-h-[88vh] md:max-h-full overflow-y-auto bg-surface border-t-2 md:border-t-0 md:border-l-2 border-outline rounded-t-xl md:rounded-none p-lg md:p-xl flex flex-col gap-md animate-sheet-up md:animate-panel-in"
          >
            <div className="flex items-center justify-between gap-md">
              <h2 id="merge-supplier-title" className="font-headline text-title-lg text-on-surface">
                Merge duplicate suppliers
              </h2>
              <button
                type="button"
                onClick={() => setMergePair(null)}
                aria-label="Close"
                className="inline-flex items-center justify-center w-11 h-11 rounded-full border border-outline-subtle text-on-surface hover:bg-surface-container shrink-0"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <p className="font-body text-body-md text-on-surface-variant">
              Choose which supplier name to keep. All invoices, purchase orders, callback phone numbers, and verified bank details will be preserved on the kept record.
            </p>

            <div className="flex flex-col gap-sm">
              <button
                type="button"
                onClick={() => setKeepFirstInMerge(true)}
                className={`w-full text-left p-md rounded-lg mode-frame flex flex-col gap-xs ${
                  keepFirstInMerge ? 'bg-primary text-on-primary' : 'bg-background text-on-background'
                }`}
              >
                <span className="font-label text-label-sm">
                  {keepFirstInMerge ? 'Keep this supplier' : 'Tap to keep this supplier'}
                </span>
                <span className="font-title text-title-md break-words">{mergePair.primary.name}</span>
                <span className="font-body text-label-sm opacity-90">
                  {mergePair.primary.gstin || 'No GSTIN'} ·{' '}
                  {mergePair.primary.bankAccountLast4
                    ? `Bank •••• ${mergePair.primary.bankAccountLast4}`
                    : 'Bank unverified'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setKeepFirstInMerge(false)}
                className={`w-full text-left p-md rounded-lg mode-frame flex flex-col gap-xs ${
                  !keepFirstInMerge ? 'bg-primary text-on-primary' : 'bg-background text-on-background'
                }`}
              >
                <span className="font-label text-label-sm">
                  {!keepFirstInMerge ? 'Keep this supplier' : 'Tap to keep this supplier'}
                </span>
                <span className="font-title text-title-md break-words">{mergePair.duplicate.name}</span>
                <span className="font-body text-label-sm opacity-90">
                  {mergePair.duplicate.gstin || 'No GSTIN'} ·{' '}
                  {mergePair.duplicate.bankAccountLast4
                    ? `Bank •••• ${mergePair.duplicate.bankAccountLast4}`
                    : 'Bank unverified'}
                </span>
              </button>
            </div>

            {error && (
              <p role="alert" className="font-body text-label-sm text-status-serious">
                {error}
              </p>
            )}

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-md pt-xs">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConfirmMerge()}
                className="inline-flex items-center justify-center min-h-[52px] px-xl rounded-full bg-primary text-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-60 btn-pop"
              >
                {busy ? 'Merging...' : 'Merge and keep history'}
              </button>
              <button
                type="button"
                onClick={() => setMergePair(null)}
                className="inline-flex items-center justify-center min-h-[52px] px-lg rounded-full bg-surface text-on-surface mode-frame font-label text-label-lg hover:bg-surface-container"
              >
                Cancel
              </button>
            </div>
          </section>
        </div>
      )}
    </>
  );
}

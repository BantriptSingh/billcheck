import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { auth, googleProvider } from './lib/firebase';
import {
  acceptTeamInvite,
  confirmInvoiceBankChange,
  createCompanyAndOwner,
  createTeamInvite,
  ensureInitialUserProfile,
  getFreshIdToken,
  loadCompanyWorkspace,
  loadPendingInvitesForEmail,
  removeCompanyMember,
  revokeTeamInvite,
  saveInvoice,
  saveOrderAndLink,
  saveSupplierBankDetails,
  updateCompanySettings,
  updateInvoiceStatus,
  updateInvoiceVerification,
  updateMemberRole,
  updateUserTheme,
} from './lib/firestoreService';
import { evaluateInvoice, normalizeText } from './lib/verification';
import type {
  CheckingStep,
  Company,
  CompanyMember,
  ExtractedInvoiceData,
  InvoiceRecord,
  MemberRole,
  PurchaseOrder,
  ScreenName,
  SourceType,
  SupplierRecord,
  TeamInvite,
  ThemeMode,
  UserProfile,
} from './types/invoice';
import { DEFAULT_COMPANY_SETTINGS } from './types/invoice';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LandingScreen } from './components/LandingScreen';
import { OnboardingScreen } from './components/OnboardingScreen';
import { ThemeToggle } from './components/ThemeToggle';
import { InvoicesScreen } from './components/InvoicesScreen';
import { CheckingScreen } from './components/CheckingScreen';
import { InvoiceResultScreen } from './components/InvoiceResultScreen';
import { SendBackPanel } from './components/SendBackPanel';
import { SummaryScreen } from './components/SummaryScreen';
import { TeamScreen } from './components/TeamScreen';
import { SettingsScreen } from './components/SettingsScreen';
import { PhotoNotReadableScreen } from './components/PhotoNotReadableScreen';
import { UploadInvoiceModal } from './components/UploadInvoiceModal';
import { AddOrderModal } from './components/AddOrderModal';

const REAL_CHECKING_STEPS: CheckingStep[] = [
  { id: 'read', label: 'Read the invoice', doneStatus: 'ok', doneText: 'OK' },
  { id: 'details', label: 'Check details & math', doneStatus: 'ok', doneText: 'OK' },
  { id: 'gst', label: 'Check GST & GST number', doneStatus: 'ok', doneText: 'OK' },
  { id: 'dup', label: 'Check duplicates & bank', doneStatus: 'ok', doneText: 'OK' },
  { id: 'order', label: 'Compare against orders', doneStatus: 'check', doneText: 'Check' },
];

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read file'));
    reader.readAsDataURL(file);
  });
}

async function copyToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fallback below
    }
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.focus();
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

function invoiceToExtracted(inv: InvoiceRecord): ExtractedInvoiceData {
  return {
    readable: true,
    supplierName: inv.supplierName,
    supplierGstin: inv.supplierGstin,
    invoiceNumber: inv.invoiceNumber,
    poNumber: inv.poNumber,
    invoiceDate: inv.invoiceDate,
    currencySymbol: inv.currencySymbol,
    subtotalAmount: inv.subtotalAmount,
    taxAmount: inv.taxAmount,
    taxRate: inv.taxRate,
    taxLabel: inv.taxLabel,
    totalAmount: inv.totalAmount,
    bankName: inv.bankName,
    bankAccountLast4: inv.bankAccountLast4,
    bankAccountHash: inv.bankAccountHash,
    bankIfsc: inv.bankIfsc,
    lineItems: inv.lineItems,
  };
}

function BillCheckApp() {
  const [authReady, setAuthReady] = useState(false);
  const [fbUser, setFbUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [company, setCompany] = useState<Company | null>(null);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);

  const [theme, setTheme] = useState<ThemeMode>('clear');
  const [screen, setScreen] = useState<ScreenName>('invoices');

  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierRecord[]>([]);
  const [members, setMembers] = useState<CompanyMember[]>([]);
  const [invites, setInvites] = useState<TeamInvite[]>([]);
  const [pendingUserInvites, setPendingUserInvites] = useState<TeamInvite[]>([]);
  const [sessionPreviews, setSessionPreviews] = useState<Record<string, string>>({});

  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);
  const [sendBackInvoice, setSendBackInvoice] = useState<InvoiceRecord | null>(null);
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [showAddOrderModal, setShowAddOrderModal] = useState(false);

  const [checkingSteps, setCheckingSteps] = useState<CheckingStep[]>(REAL_CHECKING_STEPS);
  const [completedStepCount, setCompletedStepCount] = useState(0);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [unreadableReason, setUnreadableReason] = useState<string | undefined>(undefined);
  const [toast, setToast] = useState<string | null>(null);

  const timerIdsRef = useRef<number[]>([]);
  const toastTimerRef = useRef<number | null>(null);

  const clearTimers = useCallback(() => {
    timerIdsRef.current.forEach((id) => window.clearTimeout(id));
    timerIdsRef.current = [];
  }, []);

  useEffect(() => {
    return () => {
      clearTimers();
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, [clearTimers]);

  useEffect(() => {
    document.documentElement.classList.toggle('theme-genz', theme === 'genz');
  }, [theme]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  const hydrateWorkspace = useCallback(async (user: User) => {
    setLoadingWorkspace(true);
    setWorkspaceError(null);
    try {
      const email = user.email || '';
      const userProfile = await ensureInitialUserProfile(
        user.uid,
        email,
        user.displayName || ''
      );
      setProfile(userProfile);
      setTheme(userProfile.theme || 'clear');

      if (!userProfile.companyId) {
        const myInvites = await loadPendingInvitesForEmail(email);
        setPendingUserInvites(myInvites);
        setCompany(null);
        setInvoices([]);
        setOrders([]);
        setSuppliers([]);
        setMembers([]);
        setInvites([]);
        return;
      }

      const ws = await loadCompanyWorkspace(userProfile.companyId);
      setCompany(ws.company);
      setInvoices(ws.invoices);
      setOrders(ws.orders);
      setSuppliers(ws.suppliers);
      setMembers(ws.members);
      setInvites(ws.invites);
      setPendingUserInvites([]);
    } catch {
      setWorkspaceError('Could not load your company workspace. Please refresh and try again.');
    } finally {
      setLoadingWorkspace(false);
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFbUser(user);
      setAuthReady(true);
      if (user) {
        void hydrateWorkspace(user);
      } else {
        setProfile(null);
        setCompany(null);
        setInvoices([]);
        setOrders([]);
        setSuppliers([]);
        setMembers([]);
        setInvites([]);
        setPendingUserInvites([]);
        setSessionPreviews({});
        setSelectedInvoiceId(null);
        setScreen('invoices');
      }
    });
    return unsub;
  }, [hydrateWorkspace]);

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/popup-closed-by-user') {
        setAuthError(null);
      } else if (code === 'auth/popup-blocked') {
        setAuthError('Your browser blocked the sign-in popup. Please allow popups and try again.');
      } else {
        setAuthError('Google sign-in failed. Please try again.');
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    clearTimers();
    await signOut(auth);
  };

  const handleThemeChange = async (next: ThemeMode) => {
    setTheme(next);
    if (fbUser && profile) {
      setProfile({ ...profile, theme: next });
      try {
        await updateUserTheme(fbUser.uid, next);
      } catch {
        // non-blocking preference save
      }
    }
  };

  const handleCreateCompany = async (companyName: string, gstin: string) => {
    if (!fbUser) return;
    const res = await createCompanyAndOwner({
      uid: fbUser.uid,
      email: fbUser.email || '',
      displayName: fbUser.displayName || '',
      companyName,
      gstin,
    });
    setCompany(res.company);
    setProfile(res.profile);
    setMembers([res.member]);
    setInvoices([]);
    setOrders([]);
    setSuppliers([]);
    setInvites([]);
    setScreen('invoices');
  };

  const handleAcceptInvite = async (invite: TeamInvite) => {
    if (!fbUser) return;
    await acceptTeamInvite({
      invite,
      uid: fbUser.uid,
      email: fbUser.email || '',
      displayName: fbUser.displayName || '',
    });
    await hydrateWorkspace(fbUser);
    setScreen('invoices');
    showToast(`Joined ${invite.companyName}`);
  };

  const activeSettings = useMemo(() => {
    if (!company) return DEFAULT_COMPANY_SETTINGS;
    return {
      roundingTolerance: company.roundingTolerance,
      priceTolerancePct: company.priceTolerancePct,
      highValueThreshold: company.highValueThreshold,
      requireOwnerForBankChange: company.requireOwnerForBankChange,
      defaultGstRate: company.defaultGstRate,
    };
  }, [company]);

  const userRole: MemberRole = useMemo(() => {
    if (!fbUser) return 'viewer';
    const mem = members.find((m) => m.uid === fbUser.uid);
    if (mem) return mem.role;
    if (profile?.role && profile.role !== 'none') return profile.role;
    return 'viewer';
  }, [fbUser, members, profile]);

  const pendingInvoices = useMemo(
    () => invoices.filter((inv) => inv.status === 'pending'),
    [invoices]
  );
  const approvedInvoices = useMemo(
    () => invoices.filter((inv) => inv.status === 'approved'),
    [invoices]
  );
  const sentBackInvoices = useMemo(
    () => invoices.filter((inv) => inv.status === 'sent_back'),
    [invoices]
  );

  const selectedInvoice = useMemo(() => {
    const found = invoices.find((inv) => inv.id === selectedInvoiceId);
    if (!found) return null;
    return {
      ...found,
      sessionPreviewUrl: sessionPreviews[found.id] || found.sessionPreviewUrl,
    };
  }, [invoices, selectedInvoiceId, sessionPreviews]);

  const hasSavedBankForSelected = useMemo(() => {
    if (!selectedInvoice) return false;
    const match = suppliers.find((s) => s.normalizedName === selectedInvoice.normalizedSupplier);
    return Boolean(match?.bankAccountHash);
  }, [selectedInvoice, suppliers]);

  const handleUploadFile = async (file: File, sourceType: SourceType) => {
    if (!fbUser || !company) return;
    setShowUploadModal(false);
    setUnreadableReason(undefined);
    setCheckError(null);

    if (file.size > 10 * 1024 * 1024) {
      setUnreadableReason('Please pick a photo or PDF smaller than 10 MB.');
      setScreen('unreadable');
      return;
    }

    const isPdf = file.type === 'application/pdf';
    if (!file.type.startsWith('image/') && !isPdf) {
      setUnreadableReason('Please choose a photo (JPG, PNG, WebP) or PDF invoice.');
      setScreen('unreadable');
      return;
    }

    clearTimers();
    setCheckingSteps(REAL_CHECKING_STEPS);
    setCompletedStepCount(0);
    setScreen('checking');

    // Step progression while real Gemini call completes
    [500, 1100, 1700].forEach((ms, idx) => {
      const id = window.setTimeout(() => setCompletedStepCount(idx + 1), ms);
      timerIdsRef.current.push(id);
    });

    try {
      const [dataUrl, idToken] = await Promise.all([
        readFileAsDataUrl(file),
        getFreshIdToken(),
      ]);

      const resp = await fetch('/api/check-invoice', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          imageBase64: dataUrl,
          mimeType: file.type,
        }),
      });

      const payload = await resp.json().catch(() => ({}));
      clearTimers();

      if (!resp.ok) {
        setCheckError(payload?.error || 'Could not read this invoice right now. Please try again.');
        return;
      }

      if (!payload.readable) {
        setUnreadableReason(payload.unreadableReason || undefined);
        setScreen('unreadable');
        return;
      }

      const extracted = payload as ExtractedInvoiceData;
      const result = evaluateInvoice({
        extracted,
        existingInvoices: invoices,
        suppliers,
        orders,
        settings: activeSettings,
      });

      const saved = await saveInvoice(company.id, {
        uploadedBy: fbUser.uid,
        sourceType,
        supplierName: extracted.supplierName,
        normalizedSupplier: normalizeText(extracted.supplierName),
        supplierGstin: extracted.supplierGstin,
        invoiceNumber: extracted.invoiceNumber,
        normalizedInvoiceNumber: normalizeText(extracted.invoiceNumber),
        poNumber: extracted.poNumber,
        invoiceDate: extracted.invoiceDate,
        currencySymbol: extracted.currencySymbol,
        subtotalAmount: extracted.subtotalAmount,
        taxAmount: extracted.taxAmount,
        taxRate: extracted.taxRate,
        taxLabel: extracted.taxLabel,
        totalAmount: extracted.totalAmount,
        extraAmount: result.extraAmount,
        bankName: extracted.bankName,
        bankAccountLast4: extracted.bankAccountLast4,
        bankAccountHash: extracted.bankAccountHash,
        bankIfsc: extracted.bankIfsc,
        bankChangeConfirmed: false,
        severity: result.severity,
        issueType: result.issueType,
        shortSummary: result.shortSummary,
        headline: result.headline,
        headlineNote: result.headlineNote,
        comparisonTitle: result.comparisonTitle,
        expectedLabel: result.expectedLabel,
        expectedValue: result.expectedValue,
        actualLabel: result.actualLabel,
        actualValue: result.actualValue,
        linkedOrderId: result.linkedOrderId,
        checkedItems: result.checkedItems,
        notCheckedItems: result.notCheckedItems,
        lineItems: extracted.lineItems,
        emailDraft: result.emailDraft,
        status: 'pending',
        handledBy: '',
      });

      // Hold the preview only in session memory (never stored as a large blob in Firestore)
      const previewUrl = isPdf ? URL.createObjectURL(file) : dataUrl;
      setSessionPreviews((prev) => ({ ...prev, [saved.id]: previewUrl }));
      setInvoices((prev) => [saved, ...prev]);

      setCheckingSteps((prev) =>
        prev.map((step, i) =>
          i === prev.length - 1
            ? {
                ...step,
                doneStatus: saved.severity,
                doneText:
                  saved.severity === 'serious'
                    ? 'Serious'
                    : saved.severity === 'check'
                      ? 'Check'
                      : 'OK',
              }
            : step
        )
      );
      setCompletedStepCount(REAL_CHECKING_STEPS.length);

      const doneTimer = window.setTimeout(() => {
        setSelectedInvoiceId(saved.id);
        setScreen('result');
      }, 350);
      timerIdsRef.current.push(doneTimer);
    } catch {
      clearTimers();
      setCheckError('Something went wrong while checking the invoice. Please try again.');
    }
  };

  const handleApproveInvoice = async (inv: InvoiceRecord) => {
    if (!fbUser || !company) return;
    await updateInvoiceStatus(company.id, inv.id, 'approved', fbUser.uid);
    setInvoices((prev) =>
      prev.map((item) =>
        item.id === inv.id ? { ...item, status: 'approved', handledBy: fbUser.uid } : item
      )
    );
    setSelectedInvoiceId(null);
    setScreen('invoices');
    showToast(`${inv.supplierName} approved`);
  };

  const handleCopyAndSendBack = async (inv: InvoiceRecord, emailText: string) => {
    if (!fbUser || !company) return;
    const copied = await copyToClipboard(emailText);
    setSendBackInvoice(null);
    await updateInvoiceStatus(company.id, inv.id, 'sent_back', fbUser.uid, emailText);
    setInvoices((prev) =>
      prev.map((item) =>
        item.id === inv.id
          ? { ...item, status: 'sent_back', handledBy: fbUser.uid, emailDraft: emailText }
          : item
      )
    );
    setSelectedInvoiceId(null);
    setScreen('invoices');
    showToast(copied ? 'Email copied and invoice sent back' : 'Invoice sent back');
  };

  const handleAddOrderAndRecheck = async (input: {
    poNumber: string;
    supplierName: string;
    itemDescription: string;
    orderedQty: number;
    receivedQty: number;
    unitPrice: number;
    gstRate: number;
  }) => {
    if (!fbUser || !company || !selectedInvoice) return;
    const newOrder = await saveOrderAndLink(company.id, fbUser.uid, input);
    const nextOrders = [newOrder, ...orders];
    setOrders(nextOrders);

    const recomputed = evaluateInvoice({
      extracted: invoiceToExtracted(selectedInvoice),
      existingInvoices: invoices,
      suppliers,
      orders: nextOrders,
      settings: activeSettings,
      currentInvoiceId: selectedInvoice.id,
      linkedOrderId: newOrder.id,
      bankChangeConfirmed: selectedInvoice.bankChangeConfirmed,
    });

    await updateInvoiceVerification(company.id, selectedInvoice.id, {
      linkedOrderId: newOrder.id,
      severity: recomputed.severity,
      issueType: recomputed.issueType,
      extraAmount: recomputed.extraAmount,
      shortSummary: recomputed.shortSummary,
      headline: recomputed.headline,
      headlineNote: recomputed.headlineNote,
      comparisonTitle: recomputed.comparisonTitle,
      expectedLabel: recomputed.expectedLabel,
      expectedValue: recomputed.expectedValue,
      actualLabel: recomputed.actualLabel,
      actualValue: recomputed.actualValue,
      checkedItems: recomputed.checkedItems,
      notCheckedItems: recomputed.notCheckedItems,
      emailDraft: recomputed.emailDraft,
    });

    setInvoices((prev) =>
      prev.map((item) =>
        item.id === selectedInvoice.id
          ? {
              ...item,
              linkedOrderId: newOrder.id,
              severity: recomputed.severity,
              issueType: recomputed.issueType,
              extraAmount: recomputed.extraAmount,
              shortSummary: recomputed.shortSummary,
              headline: recomputed.headline,
              headlineNote: recomputed.headlineNote,
              comparisonTitle: recomputed.comparisonTitle,
              expectedLabel: recomputed.expectedLabel,
              expectedValue: recomputed.expectedValue,
              actualLabel: recomputed.actualLabel,
              actualValue: recomputed.actualValue,
              checkedItems: recomputed.checkedItems,
              notCheckedItems: recomputed.notCheckedItems,
              emailDraft: recomputed.emailDraft,
            }
          : item
      )
    );
    showToast('Order added and invoice re-checked');
  };

  const handleSaveSupplierBank = async (note: string) => {
    if (!fbUser || !company || !selectedInvoice) return;
    const saved = await saveSupplierBankDetails(
      company.id,
      fbUser.uid,
      {
        name: selectedInvoice.supplierName,
        gstin: selectedInvoice.supplierGstin,
        bankName: selectedInvoice.bankName,
        bankAccountLast4: selectedInvoice.bankAccountLast4,
        bankAccountHash: selectedInvoice.bankAccountHash,
        bankIfsc: selectedInvoice.bankIfsc,
        note,
      },
      suppliers
    );
    setSuppliers((prev) => {
      const rest = prev.filter((s) => s.id !== saved.id);
      return [saved, ...rest];
    });
    showToast('Supplier bank details saved');
  };

  const handleConfirmBankChange = async (note: string) => {
    if (!fbUser || !company || !selectedInvoice) return;
    const nextSupplierDraft: SupplierRecord = {
      id: 'temp',
      companyId: company.id,
      name: selectedInvoice.supplierName,
      normalizedName: selectedInvoice.normalizedSupplier,
      gstin: selectedInvoice.supplierGstin,
      bankName: selectedInvoice.bankName,
      bankAccountLast4: selectedInvoice.bankAccountLast4,
      bankAccountHash: selectedInvoice.bankAccountHash,
      bankIfsc: selectedInvoice.bankIfsc,
      bankConfirmedBy: fbUser.uid,
      bankConfirmedNote: note,
    };
    const tempSuppliers = [
      nextSupplierDraft,
      ...suppliers.filter((s) => s.normalizedName !== selectedInvoice.normalizedSupplier),
    ];

    const recomputed = evaluateInvoice({
      extracted: invoiceToExtracted(selectedInvoice),
      existingInvoices: invoices,
      suppliers: tempSuppliers,
      orders,
      settings: activeSettings,
      currentInvoiceId: selectedInvoice.id,
      linkedOrderId: selectedInvoice.linkedOrderId || undefined,
      bankChangeConfirmed: true,
    });

    const saved = await confirmInvoiceBankChange({
      companyId: company.id,
      invoice: selectedInvoice,
      ownerUid: fbUser.uid,
      note,
      existingSuppliers: suppliers,
      recomputed,
    });

    setSuppliers((prev) => [saved, ...prev.filter((s) => s.id !== saved.id)]);
    setInvoices((prev) =>
      prev.map((item) =>
        item.id === selectedInvoice.id
          ? {
              ...item,
              bankChangeConfirmed: true,
              severity: recomputed.severity,
              issueType: recomputed.issueType,
              shortSummary: recomputed.shortSummary,
              headline: recomputed.headline,
              headlineNote: recomputed.headlineNote,
              checkedItems: recomputed.checkedItems,
              notCheckedItems: recomputed.notCheckedItems,
            }
          : item
      )
    );
    showToast('Bank change confirmed');
  };

  const handleInvite = async (email: string, role: MemberRole) => {
    if (!fbUser || !company) return;
    const inv = await createTeamInvite({
      companyId: company.id,
      companyName: company.name,
      email,
      role,
      createdBy: fbUser.uid,
    });
    setInvites((prev) => [inv, ...prev]);
    showToast(`Invite sent to ${email}`);
  };

  const handleRevokeInvite = async (inviteId: string) => {
    await revokeTeamInvite(inviteId);
    setInvites((prev) =>
      prev.map((i) => (i.id === inviteId ? { ...i, status: 'revoked' } : i))
    );
    showToast('Invite revoked');
  };

  const handleUpdateRole = async (memberUid: string, role: MemberRole) => {
    if (!company) return;
    await updateMemberRole(company.id, memberUid, role);
    setMembers((prev) => prev.map((m) => (m.uid === memberUid ? { ...m, role } : m)));
    showToast('Role updated');
  };

  const handleRemoveMember = async (memberUid: string) => {
    if (!company) return;
    await removeCompanyMember(company.id, memberUid);
    setMembers((prev) => prev.filter((m) => m.uid !== memberUid));
    showToast('Member removed');
  };

  const handleSaveSettings = async (patch: Partial<Company>) => {
    if (!company) return;
    await updateCompanySettings(company.id, patch);
    setCompany({ ...company, ...patch });
    showToast('Settings saved');
  };

  // Auth loading state
  if (!authReady || (fbUser && loadingWorkspace && !profile)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background text-on-background p-lg">
        <p className="font-headline text-title-md text-on-surface">Loading BillCheck...</p>
      </div>
    );
  }

  // Signed-out first page
  if (!fbUser) {
    return (
      <LandingScreen
        theme={theme}
        onThemeChange={handleThemeChange}
        onContinueWithGoogle={handleGoogleSignIn}
        signingIn={signingIn}
        authError={authError}
      />
    );
  }

  if (workspaceError) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background text-on-background p-lg">
        <div className="max-w-[28rem] w-full bg-surface border border-outline rounded-lg p-xl flex flex-col gap-md">
          <h1 className="font-headline text-title-lg text-on-surface">Could not load workspace</h1>
          <p className="font-body text-body-md text-on-surface-variant">{workspaceError}</p>
          <div className="flex items-center gap-md">
            <button
              type="button"
              onClick={() => void hydrateWorkspace(fbUser)}
              className="inline-flex items-center justify-center min-h-[48px] px-lg rounded-full bg-primary text-on-primary font-label text-label-md"
            >
              Try again
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center justify-center min-h-[48px] px-lg rounded-full bg-surface text-on-surface border border-outline font-label text-label-md"
            >
              Sign out
            </button>
          </div>
        </div>
      </div>
    );
  }

  // First use: ask for company name (or join invited team)
  if (!company) {
    return (
      <OnboardingScreen
        userEmail={fbUser.email || ''}
        theme={theme}
        onThemeChange={handleThemeChange}
        pendingInvites={pendingUserInvites}
        onCreateCompany={handleCreateCompany}
        onAcceptInvite={handleAcceptInvite}
        onSignOut={handleSignOut}
      />
    );
  }

  const navItems: Array<{ id: ScreenName; label: string; icon: string }> = [
    { id: 'invoices', label: 'Invoices', icon: 'receipt_long' },
    { id: 'summary', label: 'Summary', icon: 'bar_chart' },
    { id: 'team', label: 'Team', icon: 'group' },
    { id: 'settings', label: 'Settings', icon: 'settings' },
  ];

  const isNavActive = (id: ScreenName) => {
    if (id === 'invoices') {
      return screen === 'invoices' || screen === 'checking' || screen === 'result' || screen === 'unreadable';
    }
    return screen === id;
  };

  const showMobileBack = screen === 'result' || screen === 'unreadable';
  const showMobileBottomNav =
    screen === 'invoices' || screen === 'summary' || screen === 'team' || screen === 'settings';

  return (
    <div className="min-h-screen flex bg-background text-on-background">
      {/* Desktop Slim Left Navigation */}
      <aside className="hidden md:flex w-[220px] shrink-0 min-h-screen bg-surface border-r border-outline p-lg flex-col justify-between sticky top-0 h-screen">
        <div className="flex flex-col gap-xl min-w-0">
          <div className="flex flex-col gap-xs min-w-0">
            <button
              type="button"
              onClick={() => {
                clearTimers();
                setScreen('invoices');
              }}
              className="text-left font-headline text-title-lg text-on-surface hover:opacity-80 transition-opacity"
            >
              BillCheck
            </button>
            <span className="font-body text-label-sm text-on-surface-variant truncate">
              {company.name}
            </span>
          </div>

          <nav className="flex flex-col gap-sm" aria-label="Main navigation">
            {navItems.map((item) => {
              const active = isNavActive(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    clearTimers();
                    setScreen(item.id);
                  }}
                  aria-current={active ? 'page' : undefined}
                  className={`w-full flex items-center gap-md px-md py-md rounded-lg font-label text-label-lg transition-colors duration-120 ease-out ${
                    active
                      ? 'bg-primary text-on-primary'
                      : 'text-on-surface-variant hover:bg-surface-container'
                  }`}
                >
                  <span
                    className={`material-symbols-outlined text-title-md ${active ? 'icon-filled' : ''}`}
                    aria-hidden="true"
                  >
                    {item.icon}
                  </span>
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </aside>

      {/* Main Area */}
      <div className="flex-1 flex flex-col min-w-0 min-h-screen">
        <header className="px-lg md:px-2xl pt-lg pb-md flex items-center justify-between gap-md">
          {showMobileBack ? (
            <button
              type="button"
              onClick={() => {
                clearTimers();
                setScreen('invoices');
              }}
              className="inline-flex items-center gap-xs text-on-background font-label text-label-lg hover:opacity-80 transition-opacity whitespace-nowrap shrink-0"
            >
              <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                arrow_back
              </span>
              <span className="hidden md:inline">Back to invoices</span>
              <span className="md:hidden">Invoices</span>
            </button>
          ) : (
            <span className="md:hidden font-headline text-title-lg text-on-background truncate">
              BillCheck
            </span>
          )}

          <div className="ml-auto flex items-center">
            <div className="hidden md:block">
              <ThemeToggle theme={theme} onChange={handleThemeChange} />
            </div>
            <div className="md:hidden">
              <ThemeToggle theme={theme} onChange={handleThemeChange} compact />
            </div>
          </div>
        </header>

        <div className="flex-1 flex flex-col min-w-0">
          {screen === 'invoices' && (
            <InvoicesScreen
              totalInvoiceCount={invoices.length}
              pendingInvoices={pendingInvoices}
              approvedInvoices={approvedInvoices}
              sentBackInvoices={sentBackInvoices}
              userRole={userRole}
              theme={theme}
              onSelectInvoice={(inv) => {
                setSelectedInvoiceId(inv.id);
                setScreen('result');
              }}
              onOpenAdd={() => setShowUploadModal(true)}
            />
          )}

          {screen === 'checking' && (
            <CheckingScreen
              steps={checkingSteps}
              completedCount={completedStepCount}
              error={checkError}
              onCancel={() => {
                clearTimers();
                setCheckError(null);
                setScreen('invoices');
              }}
            />
          )}

          {screen === 'result' && selectedInvoice && (
            <InvoiceResultScreen
              invoice={selectedInvoice}
              userRole={userRole}
              requireOwnerForBankChange={company.requireOwnerForBankChange}
              hasSavedBankForSupplier={hasSavedBankForSelected}
              theme={theme}
              onSendBack={() => setSendBackInvoice(selectedInvoice)}
              onApprove={() => void handleApproveInvoice(selectedInvoice)}
              onOpenAddOrder={() => setShowAddOrderModal(true)}
              onSaveSupplierBank={handleSaveSupplierBank}
              onConfirmBankChange={handleConfirmBankChange}
            />
          )}

          {screen === 'summary' && <SummaryScreen invoices={invoices} theme={theme} />}

          {screen === 'team' && (
            <TeamScreen
              currentUserUid={fbUser.uid}
              currentUserRole={userRole}
              members={members}
              invites={invites}
              onInvite={handleInvite}
              onRevokeInvite={handleRevokeInvite}
              onUpdateRole={handleUpdateRole}
              onRemoveMember={handleRemoveMember}
            />
          )}

          {screen === 'settings' && (
            <SettingsScreen
              company={company}
              userEmail={fbUser.email || ''}
              userRole={userRole}
              onSaveSettings={handleSaveSettings}
              onSignOut={handleSignOut}
            />
          )}

          {screen === 'unreadable' && (
            <PhotoNotReadableScreen
              theme={theme}
              reason={unreadableReason}
              onAddAgain={() => setShowUploadModal(true)}
            />
          )}
        </div>

        {/* Mobile Bottom Navigation */}
        {showMobileBottomNav && (
          <nav
            className="md:hidden sticky bottom-0 bg-surface border-t border-outline px-sm py-xs grid grid-cols-4 gap-xs z-10"
            aria-label="Main navigation"
          >
            {navItems.map((item) => {
              const active = isNavActive(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setScreen(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`flex flex-col items-center justify-center gap-0.5 py-xs rounded-lg font-label text-[12px] transition-colors ${
                    active
                      ? 'bg-surface-container text-on-surface'
                      : 'text-on-surface-variant hover:bg-surface-container'
                  }`}
                >
                  <span
                    className={`material-symbols-outlined text-[22px] ${active ? 'icon-filled' : ''}`}
                    aria-hidden="true"
                  >
                    {item.icon}
                  </span>
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        )}
      </div>

      {/* Send Back Overlay */}
      <SendBackPanel
        invoice={sendBackInvoice}
        theme={theme}
        onClose={() => setSendBackInvoice(null)}
        onCopyAndSendBack={(inv, text) => void handleCopyAndSendBack(inv, text)}
      />

      {/* Upload / Add Invoice Modal */}
      <UploadInvoiceModal
        open={showUploadModal}
        theme={theme}
        onClose={() => setShowUploadModal(false)}
        onUploadFile={(file, sourceType) => void handleUploadFile(file, sourceType)}
      />

      {/* Add Order Modal */}
      {showAddOrderModal && selectedInvoice && (
        <AddOrderModal
          key={selectedInvoice.id}
          open={showAddOrderModal}
          invoice={selectedInvoice}
          defaultGstRate={company.defaultGstRate}
          onClose={() => setShowAddOrderModal(false)}
          onSave={handleAddOrderAndRecheck}
        />
      )}

      {/* Confirmation Toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 md:bottom-8 left-1/2 -translate-x-1/2 z-50 px-lg py-sm rounded-full bg-primary text-on-primary font-label text-label-sm border border-outline whitespace-nowrap shadow-sm animate-fade-in"
        >
          {toast}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <BillCheckApp />
    </ErrorBoundary>
  );
}

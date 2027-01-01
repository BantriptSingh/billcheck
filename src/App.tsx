import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { auth, googleProvider } from './lib/firebase';
import { apiRequest } from './lib/apiClient';
import { uploadInvoiceToStorage } from './lib/storageUpload';
import {
  loadCompanyWorkspace,
  loadInvoicesPage,
  loadPendingInvitesForEmail,
  loadUserProfile,
  updateUserTheme,
} from './lib/firestoreService';
import type {
  CheckingStepRecord,
  Company,
  CompanyMember,
  InvoiceRecord,
  MemberRole,
  OrderDeliveryV2,
  OrderV2,
  ScreenName,
  SourceType,
  SupplierV2,
  TeamInvite,
  ThemeMode,
  UserProfile,
} from './types/invoice';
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

const INITIAL_CHECKING_STEPS: CheckingStepRecord[] = [
  { id: 'upload', label: 'Upload file safely', state: 'running' },
  { id: 'file', label: 'Verify file type and size', state: 'waiting' },
  { id: 'read', label: 'Read the invoice', state: 'waiting' },
  { id: 'duplicates', label: 'Check duplicates and math', state: 'waiting' },
  { id: 'orders', label: 'Compare bank, supplier, and orders', state: 'waiting' },
];

function makeRequestKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `req-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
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
  const [nextInvoicesCursor, setNextInvoicesCursor] = useState<string | null>(null);
  const [hasMoreInvoices, setHasMoreInvoices] = useState(false);
  const [loadingMoreInvoices, setLoadingMoreInvoices] = useState(false);
  const [, setOrders] = useState<OrderV2[]>([]);
  const [, setDeliveries] = useState<OrderDeliveryV2[]>([]);
  const [, setSuppliers] = useState<SupplierV2[]>([]);
  const [members, setMembers] = useState<CompanyMember[]>([]);
  const [invites, setInvites] = useState<TeamInvite[]>([]);
  const [pendingUserInvites, setPendingUserInvites] = useState<TeamInvite[]>([]);
  const [sessionPreviews, setSessionPreviews] = useState<Record<string, string>>({});

  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);
  const [sendBackInvoice, setSendBackInvoice] = useState<InvoiceRecord | null>(null);
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [showAddOrderModal, setShowAddOrderModal] = useState(false);

  const [checkingSteps, setCheckingSteps] = useState<CheckingStepRecord[]>(INITIAL_CHECKING_STEPS);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [unreadableReason, setUnreadableReason] = useState<string | undefined>(undefined);
  const [toast, setToast] = useState<string | null>(null);

  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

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
      const existingProfile = await loadUserProfile(user.uid);
      const userProfile: UserProfile = existingProfile || {
        uid: user.uid,
        email,
        displayName: user.displayName || email.split('@')[0] || 'User',
        companyId: '',
        role: 'none',
        theme: 'clear',
      };
      setProfile(userProfile);
      setTheme(userProfile.theme || 'clear');

      if (!userProfile.companyId) {
        const myInvites = await loadPendingInvitesForEmail(email);
        setPendingUserInvites(myInvites);
        setCompany(null);
        setInvoices([]);
        setNextInvoicesCursor(null);
        setHasMoreInvoices(false);
        setOrders([]);
        setDeliveries([]);
        setSuppliers([]);
        setMembers([]);
        setInvites([]);
        return;
      }

      const ws = await loadCompanyWorkspace(userProfile.companyId);
      setCompany(ws.company);
      setInvoices(ws.invoices);
      setNextInvoicesCursor(ws.nextInvoicesCursor);
      setHasMoreInvoices(ws.hasMoreInvoices);
      setOrders(ws.orders);
      setDeliveries(ws.deliveries);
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
        setNextInvoicesCursor(null);
        setHasMoreInvoices(false);
        setOrders([]);
        setDeliveries([]);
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
    await signOut(auth);
  };

  const handleThemeChange = async (next: ThemeMode) => {
    setTheme(next);
    if (fbUser && profile?.companyId) {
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
    const res = await apiRequest<{ company: Company; member: CompanyMember }>('/api/companies', {
      method: 'POST',
      idempotencyKey: makeRequestKey(),
      body: { name: companyName, gstin },
    });
    setCompany(res.company);
    setMembers([res.member]);
    setProfile({
      uid: fbUser.uid,
      email: fbUser.email || '',
      displayName: fbUser.displayName || '',
      companyId: res.company.id,
      role: 'owner',
      theme,
    });
    setInvoices([]);
    setNextInvoicesCursor(null);
    setHasMoreInvoices(false);
    setOrders([]);
    setDeliveries([]);
    setSuppliers([]);
    setInvites([]);
    setScreen('invoices');
  };

  const handleAcceptInvite = async (invite: TeamInvite) => {
    if (!fbUser) return;
    await apiRequest('/api/invites/accept', {
      method: 'POST',
      body: { inviteId: invite.id },
    });
    await hydrateWorkspace(fbUser);
    setScreen('invoices');
    showToast(`Joined ${invite.companyName}`);
  };

  const userRole: MemberRole = useMemo(() => {
    if (!fbUser) return 'viewer';
    const mem = members.find((m) => m.uid === fbUser.uid);
    if (mem) return mem.role;
    if (profile?.role && profile.role !== 'none') return profile.role;
    return 'viewer';
  }, [fbUser, members, profile]);

  const openInvoices = useMemo(
    () =>
      invoices.filter(
        (inv) =>
          inv.status === 'checking' ||
          inv.status === 'needs_check' ||
          inv.status === 'waiting_approval'
      ),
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

  const handleLoadMoreInvoices = async () => {
    if (!company || !nextInvoicesCursor || loadingMoreInvoices) return;
    setLoadingMoreInvoices(true);
    try {
      const page = await loadInvoicesPage(company.id, {
        limit: 25,
        cursor: nextInvoicesCursor,
      });
      setInvoices((prev) => {
        const seen = new Set(prev.map((i) => i.id));
        const extra = page.invoices.filter((i) => !seen.has(i.id));
        return [...prev, ...extra];
      });
      setNextInvoicesCursor(page.nextCursor);
      setHasMoreInvoices(page.hasMore);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not load older invoices.');
    } finally {
      setLoadingMoreInvoices(false);
    }
  };

  const handleUploadFile = async (file: File, sourceType: SourceType) => {
    if (!fbUser || !company) return;
    setShowUploadModal(false);
    setUnreadableReason(undefined);
    setCheckError(null);

    setCheckingSteps(INITIAL_CHECKING_STEPS);
    setScreen('checking');

    let previewObjectUrl = '';
    try {
      // 1. Shrink photo (max 2500px) and upload using a server-issued short-lived signed upload URL
      const uploaded = await uploadInvoiceToStorage(company.id, file);
      previewObjectUrl = uploaded.previewObjectUrl;

      setCheckingSteps([
        { id: 'upload', label: 'Upload file safely', state: 'done', status: 'ok', statusText: 'OK' },
        { id: 'file', label: 'Verify file type and size', state: 'running' },
        { id: 'read', label: 'Read the invoice', state: 'waiting' },
        { id: 'duplicates', label: 'Check duplicates and math', state: 'waiting' },
        { id: 'orders', label: 'Compare bank, supplier, and orders', state: 'waiting' },
      ]);

      // 2. Send ONLY the Storage path; the server creates the invoice ID and checks all steps
      const payload = await apiRequest<{
        readable: boolean;
        reason?: string;
        invoice?: InvoiceRecord;
      }>('/api/invoices/check', {
        method: 'POST',
        body: {
          companyId: company.id,
          storagePath: uploaded.storagePath,
          sourceType,
        },
      });

      if (!payload.readable) {
        if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
        setUnreadableReason(payload.reason || undefined);
        setScreen('unreadable');
        return;
      }

      if (payload.invoice) {
        const saved = payload.invoice;
        setSessionPreviews((prev) => ({ ...prev, [saved.id]: previewObjectUrl }));
        setInvoices((prev) => [saved, ...prev.filter((i) => i.id !== saved.id)]);
        setSelectedInvoiceId(saved.id);
        setScreen('result');
        return;
      }

      if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
      setCheckError('Could not finish checking. Please try again.');
    } catch (err) {
      if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
      setCheckingSteps((prev) =>
        prev.map((step) =>
          step.state === 'running'
            ? { ...step, state: 'failed', status: 'serious', statusText: 'Failed' }
            : step
        )
      );
      setCheckError(
        err instanceof Error
          ? err.message
          : 'Could not finish checking this invoice. Please try again.'
      );
    }
  };

  const handleApproveInvoice = async (inv: InvoiceRecord, reason?: string) => {
    if (!company) return;
    await apiRequest(`/api/invoices/${encodeURIComponent(inv.id)}/approve`, {
      method: 'POST',
      body: { companyId: company.id, reason: reason || '' },
    });
    if (fbUser) {
      await hydrateWorkspace(fbUser);
    }
    setSelectedInvoiceId(null);
    setScreen('invoices');
    showToast(`${inv.supplierName || 'Invoice'} approved`);
  };

  const handleCopyAndSendBack = async (inv: InvoiceRecord, emailText: string) => {
    if (!company) return;
    const copied = await copyToClipboard(emailText);
    setSendBackInvoice(null);
    try {
      await apiRequest(`/api/invoices/${encodeURIComponent(inv.id)}/send-back`, {
        method: 'POST',
        body: { companyId: company.id, emailDraft: emailText },
      });
      if (fbUser) {
        await hydrateWorkspace(fbUser);
      }
      setSelectedInvoiceId(null);
      setScreen('invoices');
      showToast(copied ? 'Email copied and invoice sent back' : 'Invoice sent back');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not send back invoice.');
    }
  };

  const handleArchiveInvoice = async (inv: InvoiceRecord) => {
    if (!company) return;
    await apiRequest(`/api/invoices/${encodeURIComponent(inv.id)}/archive`, {
      method: 'POST',
      body: { companyId: company.id },
    });
    setInvoices((prev) => prev.filter((item) => item.id !== inv.id));
    setSelectedInvoiceId(null);
    setScreen('invoices');
    showToast('Invoice archived');
  };

  const handleAddOrderAndRecheck = async (input: {
    poNumber: string;
    supplierName: string;
    supplierGstin: string;
    items: Array<{
      itemId: string;
      description: string;
      orderedQty: string;
      unitPricePaise: number;
      gstRate: number;
    }>;
    deliveredItems: Array<{
      itemId: string;
      deliveredQty: string;
    }>;
  }) => {
    if (!company || !selectedInvoice) return;
    const { order } = await apiRequest<{ order: OrderV2 }>('/api/orders', {
      method: 'POST',
      idempotencyKey: makeRequestKey(),
      body: {
        companyId: company.id,
        poNumber: input.poNumber,
        supplierName: input.supplierName,
        supplierGstin: input.supplierGstin,
        items: input.items,
      },
    });

    if (input.deliveredItems.length > 0) {
      await apiRequest(`/api/orders/${encodeURIComponent(order.id)}/deliveries`, {
        method: 'POST',
        idempotencyKey: makeRequestKey(),
        body: {
          companyId: company.id,
          receivedDate: new Date().toISOString().slice(0, 10),
          items: input.deliveredItems,
        },
      });
    }

    const { invoice: updated } = await apiRequest<{ invoice: InvoiceRecord }>(
      `/api/invoices/${encodeURIComponent(selectedInvoice.id)}/recheck`,
      {
        method: 'POST',
        body: { companyId: company.id, orderId: order.id },
      }
    );

    setInvoices((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    setOrders((prev) => [order, ...prev]);
    showToast('Order saved and invoice re-checked');
  };

  const handleConfirmBankChange = async (note: string) => {
    if (!company || !selectedInvoice || !fbUser) return;
    await apiRequest(`/api/invoices/${encodeURIComponent(selectedInvoice.id)}/confirm-bank`, {
      method: 'POST',
      body: { companyId: company.id, note },
    });
    await hydrateWorkspace(fbUser);
    showToast('Bank account confirmed');
  };

  const handleInvite = async (email: string, role: MemberRole) => {
    if (!company) return;
    const { invite } = await apiRequest<{ invite: TeamInvite }>('/api/invites', {
      method: 'POST',
      idempotencyKey: makeRequestKey(),
      body: { companyId: company.id, email, role },
    });
    setInvites((prev) => [invite, ...prev]);
    showToast(`Invite sent to ${email}`);
  };

  const handleRevokeInvite = async (inviteId: string) => {
    await apiRequest(`/api/invites/${encodeURIComponent(inviteId)}/revoke`, {
      method: 'POST',
      body: {},
    });
    setInvites((prev) =>
      prev.map((i) => (i.id === inviteId ? { ...i, status: 'revoked' } : i))
    );
    showToast('Invite revoked');
  };

  const handleUpdateRole = async (memberUid: string, role: MemberRole) => {
    if (!company) return;
    await apiRequest(`/api/members/${encodeURIComponent(memberUid)}`, {
      method: 'PATCH',
      body: { companyId: company.id, role },
    });
    setMembers((prev) => prev.map((m) => (m.uid === memberUid ? { ...m, role } : m)));
    showToast('Role updated');
  };

  const handleRemoveMember = async (memberUid: string) => {
    if (!company) return;
    await apiRequest(
      `/api/members/${encodeURIComponent(memberUid)}?companyId=${encodeURIComponent(company.id)}`,
      { method: 'DELETE' }
    );
    setMembers((prev) => prev.filter((m) => m.uid !== memberUid));
    showToast('Member removed');
  };

  const handleSaveSettings = async (patch: Partial<Company>) => {
    if (!company) return;
    await apiRequest('/api/settings', {
      method: 'PATCH',
      body: { companyId: company.id, ...patch },
    });
    setCompany({ ...company, ...patch });
    showToast('Settings saved');
  };

  if (!authReady || (fbUser && loadingWorkspace && !profile)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background text-on-background p-lg">
        <p className="font-headline text-title-md text-on-surface">Loading BillCheck...</p>
      </div>
    );
  }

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
              openInvoices={openInvoices}
              approvedInvoices={approvedInvoices}
              sentBackInvoices={sentBackInvoices}
              userRole={userRole}
              theme={theme}
              hasMoreInvoices={hasMoreInvoices}
              loadingMoreInvoices={loadingMoreInvoices}
              onLoadMoreInvoices={() => void handleLoadMoreInvoices()}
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
              error={checkError}
              onCancel={() => {
                setCheckError(null);
                setScreen('invoices');
              }}
            />
          )}

          {screen === 'result' && selectedInvoice && (
            <InvoiceResultScreen
              invoice={selectedInvoice}
              currentUserUid={fbUser.uid}
              userRole={userRole}
              requireOwnerForBankChange={company.requireOwnerForBankChange}
              theme={theme}
              onSendBack={() => setSendBackInvoice(selectedInvoice)}
              onApprove={(reason) => handleApproveInvoice(selectedInvoice, reason)}
              onArchive={() => handleArchiveInvoice(selectedInvoice)}
              onOpenAddOrder={() => setShowAddOrderModal(true)}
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

import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import type { QueryDocumentSnapshot } from 'firebase/firestore';
import {
  ArrowLeft,
  BarChart3,
  Building2,
  ReceiptText,
  UserCircle2,
  Wallet,
} from 'lucide-react';
import { auth, googleProvider } from './lib/firebase';
import { prepareInvoiceUpload } from './lib/storageUpload';
import {
  acceptTeamInvite,
  approveInvoiceRecord,
  archiveInvoiceRecord,
  checkAndSaveInvoice,
  confirmBankAccountChange,
  confirmInvoiceItemMatch,
  createCompanyWorkspace,
  createOrderWithDelivery,
  createTeamInvite,
  editInvoiceAndRecheck,
  loadCompanyWorkspace,
  loadInvoicesPage,
  loadPendingInvitesForEmail,
  loadUserProfile,
  markInvoicePaid,
  mergeDuplicateSuppliers,
  recheckInvoiceWithOrder,
  recordOrderDelivery,
  removeCompanyMember,
  revokeTeamInvite,
  saveCompanySettings,
  sendBackInvoiceRecord,
  updateCompanyMemberRole,
  updateInvoiceDueDate,
  updateUserTheme,
  upsertSupplierContact,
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
import { InvoicesScreen } from './components/InvoicesScreen';
import { CheckingScreen } from './components/CheckingScreen';
import { SendBackPanel } from './components/SendBackPanel';
import { PhotoNotReadableScreen } from './components/PhotoNotReadableScreen';
import { UploadInvoiceModal } from './components/UploadInvoiceModal';
import { AddOrderModal, type SaveOrderInput } from './components/AddOrderModal';
import type { EditedInvoicePayload } from './components/EditInvoiceSheet';
import { ProfileMenuSheet } from './components/ProfileMenuSheet';
import { OfflineBanner } from './components/OfflineBanner';
import { TabSkeleton, WorkspaceSkeleton } from './components/Skeletons';

const InvoiceResultScreen = lazy(() =>
  import('./components/InvoiceResultScreen').then((m) => ({ default: m.InvoiceResultScreen }))
);
const PaymentsScreen = lazy(() =>
  import('./components/PaymentsScreen').then((m) => ({ default: m.PaymentsScreen }))
);
const SuppliersScreen = lazy(() =>
  import('./components/SuppliersScreen').then((m) => ({ default: m.SuppliersScreen }))
);
const SummaryScreen = lazy(() =>
  import('./components/SummaryScreen').then((m) => ({ default: m.SummaryScreen }))
);
const TeamScreen = lazy(() =>
  import('./components/TeamScreen').then((m) => ({ default: m.TeamScreen }))
);
const SettingsScreen = lazy(() =>
  import('./components/SettingsScreen').then((m) => ({ default: m.SettingsScreen }))
);

const INITIAL_CHECKING_STEPS: CheckingStepRecord[] = [
  { id: 'upload', label: 'Prepare file safely', state: 'running' },
  { id: 'file', label: 'Verify file type and size', state: 'waiting' },
  { id: 'read', label: 'Read the invoice', state: 'waiting' },
  { id: 'duplicates', label: 'Check duplicates and math', state: 'waiting' },
  { id: 'orders', label: 'Compare bank, supplier, and orders', state: 'waiting' },
];

type PrimaryTab = 'invoices' | 'payments' | 'suppliers' | 'summary';

function isPrimaryTab(s: ScreenName): s is PrimaryTab {
  return s === 'invoices' || s === 'payments' || s === 'suppliers' || s === 'summary';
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
  const [lastPrimaryTab, setLastPrimaryTab] = useState<PrimaryTab>('invoices');

  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [lastInvoiceDoc, setLastInvoiceDoc] = useState<QueryDocumentSnapshot | null>(null);
  const [hasMoreInvoices, setHasMoreInvoices] = useState(false);
  const [loadingMoreInvoices, setLoadingMoreInvoices] = useState(false);
  const [orders, setOrders] = useState<OrderV2[]>([]);
  const [deliveries, setDeliveries] = useState<OrderDeliveryV2[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierV2[]>([]);
  const [members, setMembers] = useState<CompanyMember[]>([]);
  const [invites, setInvites] = useState<TeamInvite[]>([]);
  const [pendingUserInvites, setPendingUserInvites] = useState<TeamInvite[]>([]);
  const [sessionPreviews, setSessionPreviews] = useState<Record<string, string>>({});

  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);
  const [sendBackInvoice, setSendBackInvoice] = useState<InvoiceRecord | null>(null);
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [showAddOrderModal, setShowAddOrderModal] = useState(false);
  const [orderModalInvoice, setOrderModalInvoice] = useState<InvoiceRecord | null>(null);
  const [showProfileMenu, setShowProfileMenu] = useState(false);

  const [checkingSteps, setCheckingSteps] = useState<CheckingStepRecord[]>(INITIAL_CHECKING_STEPS);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [unreadableReason, setUnreadableReason] = useState<string | undefined>(undefined);
  const [toast, setToast] = useState<string | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const uploadInFlightRef = useRef(false);
  const hasOpenSheetRef = useRef(false);

  useEffect(() => {
    hasOpenSheetRef.current = Boolean(
      showProfileMenu || showUploadModal || showAddOrderModal || sendBackInvoice
    );
  }, [showProfileMenu, showUploadModal, showAddOrderModal, sendBackInvoice]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('theme-genz', theme === 'genz');
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'genz' ? '#F7F0E4' : '#EBDCBD');
    }
  }, [theme]);

  const navigateTo = useCallback((next: ScreenName, invoiceId?: string | null) => {
    if (isPrimaryTab(next)) {
      setLastPrimaryTab(next);
    }
    if (invoiceId !== undefined) {
      setSelectedInvoiceId(invoiceId);
    }
    setScreen(next);
    try {
      window.history.pushState(
        { billcheck: true, screen: next, invoiceId: invoiceId ?? null },
        ''
      );
    } catch {
      // ignore sandboxed history errors
    }
  }, []);

  useEffect(() => {
    try {
      if (!window.history.state?.billcheck) {
        window.history.replaceState({ billcheck: true, screen: 'invoices', invoiceId: null }, '');
      }
    } catch {
      // ignore
    }

    const onPopState = (event: PopStateEvent) => {
      if (hasOpenSheetRef.current) {
        setShowProfileMenu(false);
        setShowUploadModal(false);
        setShowAddOrderModal(false);
        setOrderModalInvoice(null);
        setSendBackInvoice(null);
        return;
      }

      const state = event.state as {
        billcheck?: boolean;
        screen?: ScreenName;
        invoiceId?: string | null;
      } | null;

      if (state?.billcheck && state.screen) {
        if (state.screen === 'checking') {
          setScreen('invoices');
          return;
        }
        setScreen(state.screen);
        if (isPrimaryTab(state.screen)) {
          setLastPrimaryTab(state.screen);
        }
        if (state.invoiceId !== undefined) {
          setSelectedInvoiceId(state.invoiceId);
        }
      } else {
        setScreen('invoices');
      }
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const pushSheetHistory = useCallback(() => {
    try {
      window.history.pushState({ billcheck: true, sheet: true, screen }, '');
    } catch {
      // ignore
    }
  }, [screen]);

  const openProfileMenu = useCallback(() => {
    setShowProfileMenu(true);
    pushSheetHistory();
  }, [pushSheetHistory]);

  const openUploadModal = useCallback(() => {
    setShowUploadModal(true);
    pushSheetHistory();
  }, [pushSheetHistory]);

  const openAddOrderModal = useCallback(
    (inv: InvoiceRecord | null) => {
      setOrderModalInvoice(inv);
      setShowAddOrderModal(true);
      pushSheetHistory();
    },
    [pushSheetHistory]
  );

  const openSendBackSheet = useCallback(
    (inv: InvoiceRecord) => {
      setSendBackInvoice(inv);
      pushSheetHistory();
    },
    [pushSheetHistory]
  );

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  const hydrateWorkspace = useCallback(async (user: User, silent = false) => {
    if (!silent) {
      setLoadingWorkspace(true);
      setWorkspaceError(null);
    }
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
        setLastInvoiceDoc(null);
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
      setLastInvoiceDoc(ws.lastInvoiceDoc);
      setHasMoreInvoices(ws.hasMoreInvoices);
      setOrders(ws.orders);
      setDeliveries(ws.deliveries);
      setSuppliers(ws.suppliers);
      setMembers(ws.members);
      setInvites(ws.invites);
      setPendingUserInvites([]);
    } catch {
      if (!silent) {
        setWorkspaceError('Could not load your company workspace. Please refresh and try again.');
      }
    } finally {
      if (!silent) {
        setLoadingWorkspace(false);
      }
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
        setLastInvoiceDoc(null);
        setHasMoreInvoices(false);
        setOrders([]);
        setDeliveries([]);
        setSuppliers([]);
        setMembers([]);
        setInvites([]);
        setPendingUserInvites([]);
        setSessionPreviews({});
        setSelectedInvoiceId(null);
        setShowProfileMenu(false);
        setShowUploadModal(false);
        setShowAddOrderModal(false);
        setOrderModalInvoice(null);
        setSendBackInvoice(null);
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
    const res = await createCompanyWorkspace(fbUser, {
      name: companyName,
      gstin,
      theme,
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
    setLastInvoiceDoc(null);
    setHasMoreInvoices(false);
    setOrders([]);
    setDeliveries([]);
    setSuppliers([]);
    setInvites([]);
    navigateTo('invoices', null);
  };

  const handleAcceptInvite = async (invite: TeamInvite) => {
    if (!fbUser) return;
    await acceptTeamInvite(fbUser, invite, theme);
    await hydrateWorkspace(fbUser);
    navigateTo('invoices', null);
    showToast(`Joined ${invite.companyName}`);
  };

  const userRole: MemberRole = useMemo(() => {
    if (!fbUser) return 'viewer';
    const mem = members.find((m) => m.uid === fbUser.uid);
    if (mem) return mem.role;
    if (profile?.role && profile.role !== 'none') return profile.role;
    return 'viewer';
  }, [fbUser, members, profile]);

  const isSoloOwner = useMemo(() => {
    if (userRole !== 'owner') return false;
    const reportedCount = company?.memberCount ?? members.length;
    return members.length <= 1 && reportedCount <= 1;
  }, [userRole, members.length, company?.memberCount]);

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

  const matchedSupplierForSelected = useMemo(() => {
    if (!selectedInvoice) return null;
    const active = suppliers.filter((s) => !s.mergedIntoSupplierId);
    return (
      active.find(
        (s) =>
          (selectedInvoice.supplierId && s.id === selectedInvoice.supplierId) ||
          (selectedInvoice.supplierGstin && s.gstin === selectedInvoice.supplierGstin) ||
          (selectedInvoice.normalizedSupplier &&
            s.normalizedName === selectedInvoice.normalizedSupplier)
      ) || null
    );
  }, [selectedInvoice, suppliers]);

  const handleLoadMoreInvoices = async () => {
    if (!company || !lastInvoiceDoc || loadingMoreInvoices) return;
    setLoadingMoreInvoices(true);
    try {
      const page = await loadInvoicesPage(company.id, {
        limit: 25,
        cursorDoc: lastInvoiceDoc,
      });
      setInvoices((prev) => {
        const seen = new Set(prev.map((i) => i.id));
        const extra = page.invoices.filter((i) => !seen.has(i.id));
        return [...prev, ...extra];
      });
      setLastInvoiceDoc(page.lastDoc);
      setHasMoreInvoices(page.hasMore);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not load older invoices.');
    } finally {
      setLoadingMoreInvoices(false);
    }
  };

  const handleUploadFile = async (file: File, sourceType: SourceType) => {
    if (!fbUser || !company || uploadInFlightRef.current) return;
    uploadInFlightRef.current = true;
    setShowUploadModal(false);
    setUnreadableReason(undefined);
    setCheckError(null);

    setCheckingSteps(INITIAL_CHECKING_STEPS);
    setScreen('checking');

    let previewObjectUrl = '';
    try {
      const prepared = await prepareInvoiceUpload(file);
      previewObjectUrl = prepared.previewObjectUrl;

      const payload = await checkAndSaveInvoice({
        company,
        actorUid: fbUser.uid,
        prepared,
        sourceType,
        suppliers,
        orders,
        deliveries,
        onSteps: setCheckingSteps,
      });

      if (!payload.readable) {
        if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
        setUnreadableReason(payload.reason || undefined);
        navigateTo('unreadable');
        return;
      }

      if (payload.invoice) {
        const saved = payload.invoice;
        setSessionPreviews((prev) => ({ ...prev, [saved.id]: previewObjectUrl }));
        setInvoices((prev) => [saved, ...prev.filter((i) => i.id !== saved.id)]);
        if (payload.deduplicated) {
          showToast('Already checked — opened the existing invoice');
        }
        navigateTo('result', saved.id);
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
    } finally {
      uploadInFlightRef.current = false;
    }
  };

  const handleApproveInvoice = async (inv: InvoiceRecord, reason?: string) => {
    if (!company || !fbUser) return;
    await approveInvoiceRecord({
      company,
      actorUid: fbUser.uid,
      invoice: inv,
      reason,
      isSoloOwner,
    });
    setInvoices((prev) =>
      prev.map((item) =>
        item.id === inv.id
          ? {
              ...item,
              status: 'approved',
              decisionBy: fbUser.uid,
              decisionReason: reason || item.decisionReason,
              decidedAt: new Date().toISOString(),
            }
          : item
      )
    );
    showToast(`${inv.supplierName || 'Invoice'} approved`);
    void hydrateWorkspace(fbUser, true);
  };

  const handleCopyAndSendBack = async (inv: InvoiceRecord, emailText: string) => {
    if (!company || !fbUser) return;
    const copied = await copyToClipboard(emailText);
    setSendBackInvoice(null);
    try {
      await sendBackInvoiceRecord({
        companyId: company.id,
        actorUid: fbUser.uid,
        invoiceId: inv.id,
        emailDraft: emailText,
      });
      setInvoices((prev) =>
        prev.map((item) =>
          item.id === inv.id
            ? {
                ...item,
                status: 'sent_back',
                decisionBy: fbUser.uid,
                emailDraft: emailText,
                decidedAt: new Date().toISOString(),
              }
            : item
        )
      );
      showToast(copied ? 'Email copied and invoice sent back' : 'Invoice sent back');
      void hydrateWorkspace(fbUser, true);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not send back invoice.');
    }
  };

  const handleArchiveInvoice = async (inv: InvoiceRecord) => {
    if (!company || !fbUser) return;
    await archiveInvoiceRecord({
      companyId: company.id,
      actorUid: fbUser.uid,
      invoiceId: inv.id,
    });
    setInvoices((prev) => prev.filter((item) => item.id !== inv.id));
    navigateTo(lastPrimaryTab, null);
    showToast('Invoice archived');
  };

  const handleSaveOrder = async (input: SaveOrderInput) => {
    if (!company || !fbUser) return;
    const { order, delivery } = await createOrderWithDelivery(
      company.id,
      fbUser.uid,
      input,
      suppliers
    );
    const nextDeliveries = delivery ? [delivery, ...deliveries] : deliveries;
    setOrders((prev) => [order, ...prev]);
    if (delivery) setDeliveries(nextDeliveries);

    if (orderModalInvoice) {
      const updated = await recheckInvoiceWithOrder({
        company,
        actorUid: fbUser.uid,
        invoice: orderModalInvoice,
        order,
        deliveries: nextDeliveries,
        suppliers,
      });
      setInvoices((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      showToast('Order saved and invoice re-checked');
    } else {
      showToast('Purchase order saved');
    }
  };

  const handleLinkExistingOrder = async (order: OrderV2) => {
    if (!company || !selectedInvoice || !fbUser) return;
    const updated = await recheckInvoiceWithOrder({
      company,
      actorUid: fbUser.uid,
      invoice: selectedInvoice,
      order,
      deliveries,
      suppliers,
    });
    setInvoices((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    showToast('Order linked and invoice re-checked');
  };

  const handleConfirmBankChange = async (note: string) => {
    if (!company || !selectedInvoice || !fbUser) return;
    await confirmBankAccountChange({
      company,
      actorUid: fbUser.uid,
      invoice: selectedInvoice,
      note,
      suppliers,
      orders,
      deliveries,
      isSoloOwner,
    });
    await hydrateWorkspace(fbUser, true);
    showToast('Bank account confirmed');
  };

  const handleConfirmItemMatch = async (invoiceItemDesc: string, orderItemId: string) => {
    if (!company || !selectedInvoice || !fbUser) return;
    const updated = await confirmInvoiceItemMatch({
      company,
      actorUid: fbUser.uid,
      invoice: selectedInvoice,
      invoiceItemDesc,
      orderItemId,
      orders,
      deliveries,
      suppliers,
    });
    setInvoices((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    showToast('Item match confirmed and invoice re-checked');
  };

  const handleEditInvoice = async (edits: EditedInvoicePayload) => {
    if (!company || !selectedInvoice || !fbUser) return;
    const updated = await editInvoiceAndRecheck({
      company,
      actorUid: fbUser.uid,
      invoice: selectedInvoice,
      edits,
      orders,
      deliveries,
      suppliers,
    });
    setInvoices((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    showToast('Details updated and invoice re-checked');
  };

  const handleMarkInvoicePaid = async (input: {
    invoiceId: string;
    paidAt: string;
    paymentReference: string;
    dueDate?: string;
  }) => {
    if (!company || !fbUser) return;
    await markInvoicePaid({
      companyId: company.id,
      actorUid: fbUser.uid,
      ...input,
    });
    setInvoices((prev) =>
      prev.map((inv) =>
        inv.id === input.invoiceId
          ? {
              ...inv,
              paidAt: input.paidAt,
              paymentReference: input.paymentReference,
              paidBy: fbUser.uid,
              dueDate: input.dueDate !== undefined ? input.dueDate : inv.dueDate,
            }
          : inv
      )
    );
    showToast('Invoice marked as paid');
  };

  const handleUpdateInvoiceDueDate = async (invoiceId: string, dueDate: string) => {
    if (!company || !fbUser) return;
    await updateInvoiceDueDate({
      companyId: company.id,
      actorUid: fbUser.uid,
      invoiceId,
      dueDate,
    });
    setInvoices((prev) =>
      prev.map((inv) => (inv.id === invoiceId ? { ...inv, dueDate } : inv))
    );
    showToast(dueDate ? `Due date set to ${dueDate}` : 'Due date cleared');
  };

  const handleRecordDelivery = async (input: {
    orderId: string;
    receivedDate: string;
    items: Array<{ itemId: string; deliveredQty: string }>;
  }) => {
    if (!company || !fbUser) return;
    const created = await recordOrderDelivery({
      companyId: company.id,
      actorUid: fbUser.uid,
      ...input,
    });
    setDeliveries((prev) => [created, ...prev]);
    showToast('Delivery recorded');
  };

  const handleSaveSupplierContact = async (input: {
    existing?: SupplierV2 | null;
    name: string;
    gstin: string;
    phone: string;
  }) => {
    if (!company || !fbUser) return;
    const saved = await upsertSupplierContact({
      companyId: company.id,
      actorUid: fbUser.uid,
      ...input,
    });
    setSuppliers((prev) => [saved, ...prev.filter((s) => s.id !== saved.id)]);
    showToast(input.existing ? 'Supplier updated' : 'Supplier added');
  };

  const handleMergeSuppliers = async (primary: SupplierV2, duplicate: SupplierV2) => {
    if (!company || !fbUser) return;
    await mergeDuplicateSuppliers({
      companyId: company.id,
      actorUid: fbUser.uid,
      primary,
      duplicate,
      invoices,
      orders,
    });
    await hydrateWorkspace(fbUser, true);
    showToast(`Merged "${duplicate.name}" into "${primary.name}"`);
  };

  const handleInvite = async (email: string, role: MemberRole) => {
    if (!company || !fbUser) return;
    const invite = await createTeamInvite(company, fbUser.uid, email, role);
    setInvites((prev) => [invite, ...prev]);
    showToast(`Invite sent to ${email}`);
  };

  const handleRevokeInvite = async (inviteId: string) => {
    if (!company || !fbUser) return;
    await revokeTeamInvite(company.id, fbUser.uid, inviteId);
    setInvites((prev) =>
      prev.map((i) => (i.id === inviteId ? { ...i, status: 'revoked' } : i))
    );
    showToast('Invite revoked');
  };

  const handleUpdateRole = async (memberUid: string, role: MemberRole) => {
    if (!company || !fbUser) return;
    await updateCompanyMemberRole(company.id, fbUser.uid, memberUid, role);
    setMembers((prev) => prev.map((m) => (m.uid === memberUid ? { ...m, role } : m)));
    showToast('Role updated');
  };

  const handleRemoveMember = async (memberUid: string) => {
    if (!company || !fbUser) return;
    await removeCompanyMember(company.id, fbUser.uid, memberUid, members.length);
    const nextCount = Math.max(1, members.length - 1);
    setMembers((prev) => prev.filter((m) => m.uid !== memberUid));
    setCompany((prev) => (prev ? { ...prev, memberCount: nextCount } : prev));
    showToast('Member removed');
  };

  const handleSaveSettings = async (patch: Partial<Company>) => {
    if (!company || !fbUser) return;
    const updated = await saveCompanySettings(company, fbUser.uid, patch);
    setCompany(updated);
    showToast('Settings saved');
  };

  if (!authReady || (fbUser && loadingWorkspace && !profile)) {
    return <WorkspaceSkeleton />;
  }

  if (!fbUser) {
    return (
      <div className="min-h-screen flex flex-col bg-background text-on-background">
        <OfflineBanner />
        <LandingScreen
          theme={theme}
          onThemeChange={handleThemeChange}
          onContinueWithGoogle={handleGoogleSignIn}
          signingIn={signingIn}
          authError={authError}
        />
      </div>
    );
  }

  if (workspaceError) {
    return (
      <div className="min-h-screen flex flex-col bg-background text-on-background">
        <OfflineBanner onRetry={() => void hydrateWorkspace(fbUser)} />
        <div className="flex-1 flex items-center justify-center p-lg">
          <div className="max-w-[28rem] w-full bg-surface mode-frame rounded-lg p-xl flex flex-col gap-md">
            <h1 className="font-headline text-title-lg text-on-surface">Could not load workspace</h1>
            <p className="font-body text-body-md text-on-surface-variant">{workspaceError}</p>
            <div className="flex flex-wrap items-center gap-md">
              <button
                type="button"
                onClick={() => void hydrateWorkspace(fbUser)}
                className="inline-flex items-center justify-center min-h-[52px] px-xl rounded-full bg-primary text-on-primary font-label text-label-md btn-pop"
              >
                Try again
              </button>
              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex items-center justify-center min-h-[52px] px-xl rounded-full bg-surface text-on-surface mode-frame font-label text-label-md"
              >
                Sign out
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!company) {
    return (
      <div className="min-h-screen flex flex-col bg-background text-on-background">
        <OfflineBanner onRetry={() => void hydrateWorkspace(fbUser)} />
        <OnboardingScreen
          userEmail={fbUser.email || ''}
          theme={theme}
          onThemeChange={handleThemeChange}
          pendingInvites={pendingUserInvites}
          onCreateCompany={handleCreateCompany}
          onAcceptInvite={handleAcceptInvite}
          onSignOut={handleSignOut}
        />
      </div>
    );
  }

  const navItems: Array<{
    id: PrimaryTab;
    label: string;
    Icon: typeof ReceiptText;
  }> = [
    { id: 'invoices', label: 'Invoices', Icon: ReceiptText },
    { id: 'payments', label: 'Payments', Icon: Wallet },
    { id: 'suppliers', label: 'Suppliers', Icon: Building2 },
    { id: 'summary', label: 'Summary', Icon: BarChart3 },
  ];

  const isNavActive = (id: PrimaryTab) => {
    if (id === 'invoices') {
      return (
        screen === 'invoices' ||
        screen === 'checking' ||
        screen === 'unreadable' ||
        (screen === 'result' && lastPrimaryTab === 'invoices')
      );
    }
    if (id === 'payments' && screen === 'result' && lastPrimaryTab === 'payments') {
      return true;
    }
    if (id === 'suppliers' && screen === 'result' && lastPrimaryTab === 'suppliers') {
      return true;
    }
    return screen === id;
  };

  const showBackButton =
    screen === 'result' || screen === 'unreadable' || screen === 'team' || screen === 'settings';
  const showMobileBottomNav = isPrimaryTab(screen);
  const backTargetLabel =
    lastPrimaryTab === 'payments'
      ? 'Payments'
      : lastPrimaryTab === 'suppliers'
        ? 'Suppliers'
        : lastPrimaryTab === 'summary'
          ? 'Summary'
          : 'Invoices';

  return (
    <div className="min-h-screen flex bg-background text-on-background">
      {/* Desktop Slim Left Navigation */}
      <aside className="hidden md:flex w-[224px] shrink-0 min-h-screen bg-surface border-r border-outline p-lg flex-col justify-between sticky top-0 h-screen">
        <div className="flex flex-col gap-xl min-w-0">
          <div className="flex flex-col gap-xs min-w-0">
            <button
              type="button"
              onClick={() => navigateTo('invoices', null)}
              className="text-left font-headline text-title-lg text-on-surface hover:opacity-80 transition-opacity"
            >
              BillCheck
            </button>
            <span className="font-body text-label-sm text-on-surface-variant truncate">
              {company.name}
            </span>
          </div>

          <nav className="flex flex-col gap-xs" aria-label="Main navigation">
            {navItems.map(({ id, label, Icon }) => {
              const active = isNavActive(id);
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => navigateTo(id, null)}
                  aria-current={active ? 'page' : undefined}
                  className={`w-full min-h-[48px] flex items-center gap-md px-md rounded-lg font-label text-label-lg transition-colors duration-150 ${
                    active
                      ? 'bg-primary text-on-primary'
                      : 'text-on-surface-variant hover:bg-surface-container'
                  }`}
                >
                  <Icon className="w-5 h-5 shrink-0" aria-hidden="true" />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <button
          type="button"
          onClick={openProfileMenu}
          className="w-full min-h-[48px] flex items-center gap-sm px-md rounded-lg border border-outline-subtle text-left text-on-surface hover:bg-surface-container transition-colors"
        >
          <UserCircle2 className="w-5 h-5 shrink-0 text-on-surface-variant" aria-hidden="true" />
          <div className="flex flex-col min-w-0 flex-1">
            <span className="font-label text-label-sm text-on-surface truncate">
              Account &amp; team
            </span>
            <span className="font-body text-[12px] text-on-surface-variant truncate">
              {fbUser.email}
            </span>
          </div>
        </button>
      </aside>

      {/* Main Area */}
      <div className="flex-1 flex flex-col min-w-0 min-h-screen">
        <OfflineBanner onRetry={() => void hydrateWorkspace(fbUser)} />

        <header className="px-md md:px-2xl pt-md pb-sm flex items-center justify-between gap-md">
          {showBackButton ? (
            <button
              type="button"
              onClick={() => navigateTo(lastPrimaryTab, null)}
              className="min-h-[44px] inline-flex items-center gap-xs text-on-background font-label text-label-lg hover:opacity-80 transition-opacity whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-5 h-5 shrink-0" aria-hidden="true" />
              <span>Back to {backTargetLabel.toLowerCase()}</span>
            </button>
          ) : (
            <div className="md:hidden flex flex-col min-w-0">
              <span className="font-headline text-title-lg text-on-background truncate">
                BillCheck
              </span>
              <span className="font-body text-[12px] text-on-surface-variant truncate">
                {company.name}
              </span>
            </div>
          )}

          <div className="ml-auto flex items-center gap-sm">
            <button
              type="button"
              onClick={openProfileMenu}
              aria-label="Open profile menu"
              className="inline-flex items-center justify-center gap-xs min-w-[44px] min-h-[44px] px-sm rounded-full bg-surface text-on-surface mode-frame hover:bg-surface-container transition-colors"
            >
              <UserCircle2 className="w-5 h-5 shrink-0" aria-hidden="true" />
              <span className="hidden md:inline font-label text-label-sm pr-xs">Menu</span>
            </button>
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
                setLastPrimaryTab('invoices');
                navigateTo('result', inv.id);
              }}
              onOpenAdd={openUploadModal}
            />
          )}

          {screen === 'checking' && (
            <CheckingScreen
              steps={checkingSteps}
              error={checkError}
              onCancel={() => {
                setCheckError(null);
                navigateTo('invoices', null);
              }}
            />
          )}

          {screen === 'unreadable' && (
            <PhotoNotReadableScreen
              theme={theme}
              reason={unreadableReason}
              onAddAgain={openUploadModal}
            />
          )}

          <Suspense fallback={<TabSkeleton />}>
            {screen === 'payments' && (
              <PaymentsScreen
                approvedInvoices={approvedInvoices}
                suppliers={suppliers}
                userRole={userRole}
                onSelectInvoice={(inv) => {
                  setLastPrimaryTab('payments');
                  navigateTo('result', inv.id);
                }}
                onGoToInvoices={() => navigateTo('invoices', null)}
                onMarkPaid={handleMarkInvoicePaid}
                onUpdateDueDate={handleUpdateInvoiceDueDate}
              />
            )}

            {screen === 'suppliers' && (
              <SuppliersScreen
                suppliers={suppliers}
                invoices={invoices}
                orders={orders}
                deliveries={deliveries}
                userRole={userRole}
                onOpenAdd={openUploadModal}
                onOpenNewOrder={() => openAddOrderModal(null)}
                onSelectInvoice={(inv) => {
                  setLastPrimaryTab('suppliers');
                  navigateTo('result', inv.id);
                }}
                onRecordDelivery={handleRecordDelivery}
                onSaveSupplierContact={handleSaveSupplierContact}
                onMergeSuppliers={handleMergeSuppliers}
              />
            )}

            {screen === 'result' && selectedInvoice && (
              <InvoiceResultScreen
                invoice={selectedInvoice}
                currentUserUid={fbUser.uid}
                userRole={userRole}
                isSoloOwner={isSoloOwner}
                requireOwnerForBankChange={company.requireOwnerForBankChange}
                matchedSupplier={matchedSupplierForSelected}
                orders={orders}
                theme={theme}
                onSendBack={() => openSendBackSheet(selectedInvoice)}
                onApprove={(reason) => handleApproveInvoice(selectedInvoice, reason)}
                onArchive={() => handleArchiveInvoice(selectedInvoice)}
                onOpenAddOrder={() => openAddOrderModal(selectedInvoice)}
                onLinkExistingOrder={handleLinkExistingOrder}
                onConfirmBankChange={handleConfirmBankChange}
                onConfirmItemMatch={handleConfirmItemMatch}
                onEditInvoice={handleEditInvoice}
              />
            )}

            {screen === 'summary' && (
              <SummaryScreen
                invoices={invoices}
                theme={theme}
                onGoToInvoices={() => navigateTo('invoices', null)}
              />
            )}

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
          </Suspense>
        </div>

        {/* Mobile Bottom Navigation */}
        {showMobileBottomNav && (
          <nav
            className="md:hidden sticky bottom-0 bg-surface border-t border-outline px-xs pt-xs pb-[max(0.25rem,env(safe-area-inset-bottom))] grid grid-cols-4 gap-xs z-20"
            aria-label="Main navigation"
          >
            {navItems.map(({ id, label, Icon }) => {
              const active = isNavActive(id);
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => navigateTo(id, null)}
                  aria-current={active ? 'page' : undefined}
                  className={`min-h-[52px] flex flex-col items-center justify-center gap-0.5 rounded-lg font-label text-[12px] transition-colors ${
                    active
                      ? 'bg-primary text-on-primary'
                      : 'text-on-surface-variant hover:bg-surface-container'
                  }`}
                >
                  <Icon className="w-5 h-5 shrink-0" aria-hidden="true" />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>
        )}
      </div>

      {/* Profile Menu Sheet */}
      <ProfileMenuSheet
        open={showProfileMenu}
        company={company}
        userEmail={fbUser.email || ''}
        userRole={userRole}
        theme={theme}
        onThemeChange={handleThemeChange}
        onNavigate={(next) => navigateTo(next)}
        onSignOut={handleSignOut}
        onClose={() => setShowProfileMenu(false)}
      />

      {/* Send Back Sheet / Panel */}
      <SendBackPanel
        invoice={sendBackInvoice}
        theme={theme}
        onClose={() => setSendBackInvoice(null)}
        onCopyAndSendBack={(inv, text) => void handleCopyAndSendBack(inv, text)}
      />

      {/* Upload / Add Invoice Sheet / Panel */}
      <UploadInvoiceModal
        open={showUploadModal}
        theme={theme}
        onClose={() => setShowUploadModal(false)}
        onUploadFile={(file, sourceType) => void handleUploadFile(file, sourceType)}
      />

      {/* Add Order Sheet / Panel (works from Invoice Result OR standalone from Orders hub) */}
      {showAddOrderModal && (
        <AddOrderModal
          key={orderModalInvoice ? orderModalInvoice.id : 'standalone-order'}
          open={showAddOrderModal}
          invoice={orderModalInvoice}
          suppliers={suppliers}
          defaultGstRate={company.defaultGstRate}
          onClose={() => {
            setShowAddOrderModal(false);
            setOrderModalInvoice(null);
          }}
          onSave={handleSaveOrder}
        />
      )}

      {/* Confirmation Toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 md:bottom-8 left-1/2 -translate-x-1/2 z-50 px-lg py-sm rounded-full bg-primary text-on-primary font-label text-label-sm border border-outline whitespace-nowrap animate-fade-in"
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

'use client';

// Dashboard layout shell and shared club/date context.

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, createContext, useContext, type RefObject } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Clock3, Gamepad2, LogOut, Menu, Search, ShieldCheck } from 'lucide-react';
import { useSignOut } from './useSignOut';
import { Sidebar } from './Sidebar';
import { BottomNav, useTypingInField } from './BottomNav';
import { usePendingTeamCount } from './usePendingTeamCount';
import { CommandPalette, QuickAddSheet } from './CommandPalette';
import { SectionBoundary } from './SectionBoundary';
import { LeaveGuardProvider, useLeaveGuardRegistry } from './LeaveGuard';
import { quickActions } from '@/lib/commands';
import { Button, Card, EmptyState, IconButton, InlineAlert, PageSkeleton, PickerTodayProvider, ThemeToggle, TopBarSlotProvider, useTopBarSlot } from '@/components/PresentationFoundation';
import { useBusinessToday } from '@/lib/useBusinessToday';
import { createClient } from '@/lib/supabase/client';
import { loadUserMemberships, relatedClub, SELECTED_CLUB_COOKIE } from '@/lib/supabase/memberships';
import { fetchOwnProfile } from '@/lib/repositories/team';
import { rememberOpenClub } from '@/lib/pageFailures';
import { normalizePaymentMethods } from '@/lib/paymentMethods';
import { PAYMENT_METHODS, type Club, type ClubMembership, type EntryPaymentMethod, type UserRole } from '@/types';
import {
  canAccessPath,
  defaultPathForAccess,
  featureAccessForMembership,
  type FeatureKey,
} from '@/lib/permissions';
import { cn, normalizeBusinessDayStartHour } from '@/lib/utils';
import { useLatestRef } from '@/components/i18n/useLatestRef';
import { DASHBOARD_PATH } from '@/lib/routes';

interface DashboardShellProps {
  initialUserId?: string;
  initialEmail?: string;
  initialFullName?: string;
  initialProfileRole?: UserRole;
  initialMembershipRows?: ClubMembership[];
  initialSelectedClubId?: string;
  children: React.ReactNode;
}

interface ClubOption {
  club: Club;
  role: UserRole;
  featureAccess: FeatureKey[] | null;
}

/** The signed-in person, as loaded by the shell (no extra profile reads needed). */
export interface ShellAccount {
  userId: string;
  email: string;
  fullName: string;
  /** Global profile role; club access comes from `role` on the club context. */
  profileRole: UserRole;
}

interface ClubContextValue {
  account: ShellAccount;
  selectedClubId: string;
  selectedClub: Club | null;
  memberships: ClubOption[];
  role: UserRole;
  featureAccess: FeatureKey[];
  businessDayStartHour: number;
  enabledPaymentMethods: EntryPaymentMethod[];
  loading: boolean;
  setSelectedClubId: (clubId: string) => void;
  /**
   * Re-reads memberships and clubs. Refreshes in place (the current page stays
   * mounted, keeping its toasts and form state); only the very first load
   * shows the shell skeleton. Throws when the membership read fails, leaving
   * the previous memberships untouched.
   */
  refreshClubs: () => Promise<void>;
}

const ClubContext = createContext<ClubContextValue>({
  account: { userId: '', email: '', fullName: '', profileRole: 'viewer' },
  selectedClubId: '',
  selectedClub: null,
  memberships: [],
  role: 'viewer',
  featureAccess: [],
  businessDayStartHour: 0,
  enabledPaymentMethods: [...PAYMENT_METHODS],
  loading: true,
  setSelectedClubId: () => {},
  refreshClubs: async () => {},
});

export function useClub() {
  return useContext(ClubContext);
}

function isUserRole(role: string | null | undefined): role is UserRole {
  return role === 'owner' || role === 'admin' || role === 'viewer';
}

const SELECTED_CLUB_STORAGE_KEY = 'game-club-finance:selected-club-id';
const DESKTOP_QUERY = '(min-width: 1024px)';

function persistSelectedClubId(clubId: string) {
  rememberOpenClub(clubId);
  if (clubId) {
    window.localStorage.setItem(SELECTED_CLUB_STORAGE_KEY, clubId);
    document.cookie = `${SELECTED_CLUB_COOKIE}=${encodeURIComponent(clubId)}; path=/; max-age=31536000; samesite=lax`;
  } else {
    window.localStorage.removeItem(SELECTED_CLUB_STORAGE_KEY);
    document.cookie = `${SELECTED_CLUB_COOKIE}=; path=/; max-age=0; samesite=lax`;
  }
}

function PendingApproval({ fullName }: { fullName: string }) {
  const t = useTranslations('approval');
  const { signOut, signingOut } = useSignOut();

  return (
    <div className="mx-auto flex min-h-[calc(100dvh-8rem)] w-full max-w-xl items-center justify-center">
      <Card padding="lg" className="w-full">
        <EmptyState
          as="h1"
          tone="warning"
          className="py-6"
          icon={Clock3}
          title={t('title')}
          description={(
            <>
              {t('description', { name: fullName || t('fallbackName') })}
              <span className="mt-4 flex items-center justify-center gap-2 rounded-xl bg-gray-100 px-4 py-3 font-medium text-gray-900">
                <ShieldCheck size={17} aria-hidden="true" />
                {t('ownerOnly')}
              </span>
            </>
          )}
          action={(
            <Button variant="outline" onClick={signOut} loading={signingOut} icon={<LogOut size={16} />}>
              {t('signOut')}
            </Button>
          )}
        />
      </Card>
    </div>
  );
}

function membershipOptions(rows: ClubMembership[]): ClubOption[] {
  return rows
    .map((membership) => ({
      club: relatedClub(membership.clubs),
      role: isUserRole(membership.role) ? membership.role : 'viewer',
      featureAccess: Array.isArray(membership.feature_access)
        ? membership.feature_access as FeatureKey[]
        : null,
    }))
    .filter((membership): membership is ClubOption => Boolean(membership.club?.is_active))
    .sort((a, b) => a.club.name.localeCompare(b.club.name));
}

/** Where `PageHeader` portals the open page's title. */
function TopBarTitleSlot() {
  const slot = useTopBarSlot();
  return <div ref={slot?.titleRef} data-top-bar-title className="peer flex min-w-0 flex-1 items-center gap-5 empty:hidden" />;
}

/** Where `PageHeader` portals the open page's actions, compacted to the bar's one line. */
function TopBarActionsSlot() {
  const slot = useTopBarSlot();
  return (
    <div
      ref={slot?.actionsRef}
      data-top-bar-actions
      className="flex shrink-0 items-center gap-2 border-r border-gray-200 pr-3 empty:hidden [&_[data-range-label]]:hidden [&_[data-range-trigger]]:min-h-11 [&_[data-range-trigger]]:py-1 [&_[data-field-label]]:sr-only"
    />
  );
}

function subscribeOnline(change: () => void) {
  window.addEventListener('online', change);
  window.addEventListener('offline', change);
  return () => {
    window.removeEventListener('online', change);
    window.removeEventListener('offline', change);
  };
}

/**
 * Whether the browser reports a network connection. A club's Wi-Fi drops now
 * and then; without a word about it a save simply fails and a page keeps
 * showing figures from before. True on the server and until told otherwise.
 */
function useOnline() {
  return useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
}

const subscribeNever = () => () => {};

/** The palette's shortcut as this keyboard writes it: ⌘K on Apple devices, Ctrl K elsewhere. */
function useShortcutHint() {
  return useSyncExternalStore(
    subscribeNever,
    () => (/Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent) ? '⌘K' : 'Ctrl K'),
    () => '⌘K',
  );
}

function subscribeDesktop(change: () => void) {
  const query = window.matchMedia(DESKTOP_QUERY);
  query.addEventListener('change', change);
  return () => query.removeEventListener('change', change);
}

function useIsDesktop() {
  return useSyncExternalStore(subscribeDesktop, () => window.matchMedia(DESKTOP_QUERY).matches, () => false);
}

/** Widths of `element`'s children laid side by side with `gap` between them. */
function childrenWidth(element: Element | null | undefined, gap: number) {
  const children = [...element?.children ?? []].filter((child) => child.getBoundingClientRect().width > 0);
  return children.reduce((total, child) => total + child.getBoundingClientRect().width, 0) + gap * Math.max(0, children.length - 1);
}

/**
 * Whether the page's actions would overflow the top bar's one line. Worked out
 * from the widths everything needs wherever the actions sit now (bar or page),
 * with a little slack so the answer doesn't flicker at the edge.
 *
 * Tabs and actions do not measure the same in the page as in the bar, so near
 * the edge the two places can each claim the other one fits. Moving them out
 * is therefore final until the bar is resized or another page opens: a change
 * of content alone may only ever make the bar crowded, never roomy again.
 * Without that the actions bounced between bar and page on every frame.
 */
function useTopBarCrowded(barRef: RefObject<HTMLElement | null>, enabled: boolean, pathname: string) {
  const [crowded, setCrowded] = useState(false);

  useEffect(() => {
    const bar = barRef.current;
    if (!enabled || !bar) return;
    // A new page starts in the bar and is measured there.
    setCrowded(false);

    const check = (mayRelax: boolean) => {
      const actions = document.querySelector('[data-page-actions]');
      const tabs = document.querySelector('[data-page-tabs]');
      if (!actions && !tabs) return;
      // Title, then the tabs 20px after it, wherever the tabs are now.
      const titleWidth = (bar.querySelector('[data-top-bar-title] h1')?.scrollWidth ?? 0)
        + (tabs ? 20 + childrenWidth(tabs.firstElementChild, 12) : 0);
      const own = [...bar.children].filter((child) => !child.matches('[data-top-bar-title], [data-top-bar-actions]'));
      const ownWidth = own.reduce((total, child) => total + child.getBoundingClientRect().width, 0);
      const visibleItems = own.filter((child) => child.getBoundingClientRect().width > 0).length + 2;
      // Actions slot: its children, 12px padding and a 1px divider.
      const needed = titleWidth + ownWidth + childrenWidth(actions, 8) + 13 + 12 * (visibleItems - 1);
      const style = getComputedStyle(bar);
      const room = bar.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      setCrowded((previous) => (previous ? !mayRelax || needed + 8 > room : needed > room));
    };

    const resized = new ResizeObserver(() => check(true));
    const changed = new MutationObserver(() => check(false));
    resized.observe(bar);
    changed.observe(bar, { childList: true, subtree: true });
    check(false);
    return () => {
      resized.disconnect();
      changed.disconnect();
    };
  }, [barRef, enabled, pathname]);

  return enabled && crowded;
}

export function DashboardShell({
  initialUserId = '',
  initialEmail = '',
  initialFullName = '',
  initialProfileRole = 'viewer',
  initialMembershipRows = [],
  initialSelectedClubId = '',
  children,
}: DashboardShellProps) {
  const router = useRouter();
  const pathname = usePathname();
  const tc = useTranslations('common');
  const tn = useTranslations('nav');
  const tnRef = useLatestRef(tn);
  const initialMemberships = useMemo(() => membershipOptions(initialMembershipRows), [initialMembershipRows]);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const topBarRef = useRef<HTMLDivElement>(null);
  const isDesktop = useIsDesktop();
  const shortcutHint = useShortcutHint();
  const topBarCrowded = useTopBarCrowded(topBarRef, isDesktop, pathname);
  const [profileRole, setProfileRole] = useState<UserRole>(initialProfileRole);
  const [fullName, setFullName] = useState(initialFullName || initialEmail);
  const [userId, setUserId] = useState(initialUserId);
  const [email, setEmail] = useState(initialEmail);
  const [memberships, setMemberships] = useState<ClubOption[]>(initialMemberships);
  const [selectedClubId, setSelectedClubIdState] = useState(() =>
    initialMemberships.some((membership) => membership.club.id === initialSelectedClubId)
      ? initialSelectedClubId
      : initialMemberships[0]?.club.id ?? '',
  );
  const [clubLoading, setClubLoading] = useState(false);
  const [shellError, setShellError] = useState('');
  const [navigatingTo, setNavigatingTo] = useState('');
  const mainRef = useRef<HTMLElement>(null);
  const membershipsLoadedRef = useRef(initialMemberships.length > 0);

  const selectedMembership = useMemo(
    () => memberships.find((membership) => membership.club.id === selectedClubId) ?? null,
    [memberships, selectedClubId],
  );
  const role = selectedMembership?.role ?? profileRole;
  const featureAccess = useMemo(
    () => featureAccessForMembership(role, selectedMembership?.featureAccess),
    [role, selectedMembership?.featureAccess],
  );
  const selectedClub = selectedMembership?.club ?? null;
  const businessDayStartHour = normalizeBusinessDayStartHour(selectedClub?.business_day_start_hour);
  const enabledPaymentMethods = useMemo(
    () => normalizePaymentMethods(selectedClub?.enabled_payment_methods),
    [selectedClub?.enabled_payment_methods],
  );

  const selectedClubIdRef = useLatestRef(selectedClubId);
  const setSelectedClubId = useCallback((clubId: string) => {
    const changed = clubId !== selectedClubIdRef.current;
    setSelectedClubIdState(clubId);
    persistSelectedClubId(clubId);
    // Server-rendered pages (diagnostics) read the club from the cookie;
    // re-render them for the newly selected club. The dashboard refetches its
    // snapshot on the client, so refreshing there would run the RPC twice.
    if (changed && pathname !== DASHBOARD_PATH) router.refresh();
  }, [pathname, router, selectedClubIdRef]);

  const loadClubs = useCallback(async (supabase: ReturnType<typeof createClient>, firstLoad: boolean) => {
    const { data: { session } } = await supabase.auth.getSession();

    if (!session?.user) {
      router.replace('/login');
      return;
    }

    setUserId(session.user.id);
    setEmail(session.user.email ?? initialEmail);

    // A failed membership read throws: it must not look like "no memberships"
    // (which would show the pending-approval screen to an existing member).
    const [profileRes, membershipRows] = await Promise.all([
      fetchOwnProfile(supabase, session.user.id),
      loadUserMemberships(supabase, session.user.id),
    ]);

    if (!profileRes.error) {
      setFullName(profileRes.data?.full_name ?? session.user.email ?? initialEmail);
      setProfileRole(isUserRole(profileRes.data?.role) ? profileRes.data.role : 'viewer');
    }

    const nextMemberships = membershipOptions(membershipRows);

    membershipsLoadedRef.current = nextMemberships.length > 0 || !firstLoad;
    setShellError('');
    setMemberships(nextMemberships);
    setSelectedClubIdState((currentClubId) => {
      const storedClubId = window.localStorage.getItem(SELECTED_CLUB_STORAGE_KEY) ?? '';
      const preferredClubId = currentClubId || storedClubId;
      const nextClubId =
        nextMemberships.find((membership) => membership.club.id === preferredClubId)?.club.id ??
        nextMemberships[0]?.club.id ??
        '';

      persistSelectedClubId(nextClubId);

      return nextClubId;
    });
  }, [initialEmail, router]);

  const refreshClubs = useCallback(async () => {
    const supabase = createClient();
    // Only the first load swaps the page for a skeleton. Later refreshes (after
    // renaming a club, changing access, …) keep the page mounted.
    const showSkeleton = !membershipsLoadedRef.current;
    if (showSkeleton) setClubLoading(true);
    try {
      await loadClubs(supabase, showSkeleton);
    } finally {
      if (showSkeleton) setClubLoading(false);
    }
  }, [loadClubs]);

  useEffect(() => {
    // Keep the cookie in sync with the server-chosen initial club.
    if (selectedClubId) persistSelectedClubId(selectedClubId);
    // Only on mount; later changes go through setSelectedClubId.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    // The layout may not pass the user id; the local session has it.
    if (userId) return;
    let cancelled = false;
    async function loadSessionUser() {
      const { data: { session } } = await createClient().auth.getSession();
      const user = session?.user;
      if (cancelled || !user) return;
      setUserId(user.id);
      setEmail((current) => current || user.email || '');
    }
    loadSessionUser().catch(() => {
      // Only used to recognise the signed-in person; a club refresh sets it again.
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  useEffect(() => {
    // The server bootstrap already returned memberships; nothing to re-read.
    if (initialMembershipRows.length > 0) return;

    let cancelled = false;
    refreshClubs().catch(() => {
      if (!cancelled) setShellError(tnRef.current('shellLoadError'));
    });

    return () => {
      cancelled = true;
    };
  }, [initialMembershipRows.length, refreshClubs, tnRef]);

  useEffect(() => {
    // Route changed: clear the pending indicator, close the drawer (also on
    // Back/Forward and redirects), and move focus to the new page content.
    setNavigatingTo('');
    setSidebarOpen(false);
    setPaletteOpen(false);
    setQuickAddOpen(false);
    if (window.matchMedia('(max-width: 1023px)').matches) {
      mainRef.current?.focus({ preventScroll: true });
    }
  }, [pathname]);

  useEffect(() => {
    if (!navigatingTo) return;
    // Aborted or redirected navigations never change `pathname`; don't let the
    // progress bar and highlighted item stick forever.
    const timer = window.setTimeout(() => setNavigatingTo(''), 10000);
    return () => window.clearTimeout(timer);
  }, [navigatingTo]);

  const toggleSidebar = useCallback(() => {
    if (window.matchMedia(DESKTOP_QUERY).matches) {
      setSidebarCollapsed((collapsed) => !collapsed);
    } else {
      setSidebarOpen((open) => !open);
    }
  }, []);

  useEffect(() => {
    // ⌘B / Ctrl+B toggles the sidebar (the mobile drawer on small screens).
    function handleKeyDown(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      const key = event.key.toLowerCase();
      if (key === 'b') {
        event.preventDefault();
        toggleSidebar();
      } else if (key === 'k') {
        // ⌘K / Ctrl+K opens the command palette from anywhere, and closes it again.
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [toggleSidebar]);

  // A page with unsaved work (closing stock) is asked before the club changes under it.
  const leaveGuard = useLeaveGuardRegistry();
  async function handleSelectClub(clubId: string) {
    if (clubId !== selectedClubId && !(await leaveGuard.confirmLeave())) return;
    setSelectedClubId(clubId);
    setSidebarOpen(false);
  }

  function handleNavigate(href: string) {
    if (href !== pathname) setNavigatingTo(href);
    setSidebarOpen(false);
  }

  const navigationPending = Boolean(navigatingTo && navigatingTo !== pathname);
  // Phones get a bottom bar once there is a club to navigate. It steps aside
  // while a field is being typed in, and pages leave room for it through
  // --bottom-nav (their own sticky bars sit on top of it).
  const online = useOnline();
  const typingInField = useTypingInField();
  // Re-counted on club change and when the team page approves or rejects someone.
  const pendingTeamCount = usePendingTeamCount(role === 'owner', selectedClubId);
  const shellReady = memberships.length > 0 && !shellError && !clubLoading;
  const bottomNavShown = shellReady && !typingInField;
  const hasQuickActions = useMemo(() => quickActions(role, featureAccess).length > 0, [role, featureAccess]);
  const pathAllowed = canAccessPath(role, selectedMembership?.featureAccess, pathname);
  const fallbackPath = pathAllowed ? null : defaultPathForAccess(role, selectedMembership?.featureAccess);

  useEffect(() => {
    if (memberships.length === 0 || pathAllowed || !fallbackPath || fallbackPath === pathname) return;
    setNavigatingTo(fallbackPath);
    router.replace(fallbackPath);
  }, [fallbackPath, memberships.length, pathAllowed, pathname, router]);

  const account = useMemo<ShellAccount>(
    () => ({ userId, email, fullName, profileRole }),
    [email, fullName, profileRole, userId],
  );

  // Date pickers mark and preset "today" as the club's business date, not the device's calendar day.
  const pickerToday = useBusinessToday(businessDayStartHour);

  const clubContextValue = useMemo(
    () => ({
      account,
      selectedClubId,
      selectedClub,
      memberships,
      role,
      featureAccess,
      businessDayStartHour,
      enabledPaymentMethods,
      loading: clubLoading,
      setSelectedClubId,
      refreshClubs,
    }),
    [account, businessDayStartHour, clubLoading, enabledPaymentMethods, featureAccess, memberships, refreshClubs, role, selectedClub, selectedClubId, setSelectedClubId],
  );

  return (
      <ClubContext.Provider value={clubContextValue}>
      <LeaveGuardProvider value={leaveGuard}>
      <PickerTodayProvider today={pickerToday}>
      <TopBarSlotProvider>
      <div className={cn('relative min-h-dvh overflow-x-clip bg-gray-50', bottomNavShown && 'max-lg:[--bottom-nav:calc(3.5rem+env(safe-area-inset-bottom))]')}>
        <a
          href="#main-content"
          className="sr-only z-[100] rounded-lg bg-surface px-4 py-2 text-sm font-semibold text-gray-950 shadow-lg focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
        >
          {tn('skipToContent')}
        </a>
        {navigationPending && (
          <div
            className="pointer-events-none fixed inset-x-0 top-0 z-[60] h-0.5 overflow-hidden bg-gray-200"
            role="status"
            aria-label={tc('loading')}
          >
            <div className="fade-in h-full w-full bg-accent-500" />
          </div>
        )}
        <Sidebar
          role={role}
          fullName={fullName}
          memberships={memberships}
          selectedClubId={selectedClubId}
          activePathname={navigatingTo || pathname}
          featureAccess={featureAccess}
          onSelectClub={handleSelectClub}
          mobileOpen={sidebarOpen}
          collapsed={sidebarCollapsed}
          onToggleCollapsed={toggleSidebar}
          onClose={() => setSidebarOpen(false)}
          onNavigate={handleNavigate}
          pendingCount={pendingTeamCount}
        />

        <div className={cn('flex min-w-0 flex-1 flex-col transition-[padding] duration-200 ease-linear motion-reduce:transition-none', sidebarCollapsed ? 'lg:pl-0' : 'lg:pl-64')}>
          {/* Top bar: the drawer button, the open page's title (the club name on phones until a page sets one), and the light/dark toggle.
              On phones it is opaque with no backdrop blur: iOS Safari paints the strip behind the clock in this bar's
              colour. It cannot read one from a blurred bar, which can leave page content or the old theme's colour there. */}
          <div ref={topBarRef} className="fixed inset-x-0 top-0 z-30 flex h-[calc(3.5rem+env(safe-area-inset-top))] items-center gap-3 border-b border-gray-200 bg-gray-50 pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] pt-[env(safe-area-inset-top)] lg:sticky lg:mx-auto lg:h-14 lg:w-full lg:max-w-screen-2xl lg:border-b-0 lg:bg-gray-50/90 lg:px-8 lg:backdrop-blur">
            {/* On desktop the toggle only appears once the sidebar is collapsed. */}
            <IconButton
              className={sidebarCollapsed ? undefined : 'lg:hidden'}
              variant="ghost"
              label={tn('openNavigation')}
              icon={<Menu size={20} />}
              onClick={toggleSidebar}
              aria-expanded={sidebarOpen}
              aria-controls="mobile-nav"
              aria-haspopup="dialog"
            />
            <TopBarTitleSlot />
            <div className="flex min-w-0 items-center gap-2.5 peer-[:not(:empty)]:hidden lg:hidden">
              <div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-gray-950 text-gray-50">
                <Gamepad2 size={16} aria-hidden="true" />
              </div>
              <p className="truncate text-sm font-semibold text-gray-950">{selectedClub?.name ?? tn('appName')}</p>
            </div>
            {isDesktop && !topBarCrowded && <TopBarActionsSlot />}
            {shellReady && (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  className="ml-auto shrink-0 max-lg:hidden"
                  onClick={() => setPaletteOpen(true)}
                  aria-label={tn('openSearch')}
                  aria-haspopup="dialog"
                  title={tn('openSearch')}
                  icon={<Search size={17} aria-hidden="true" />}
                >
                  <span className="font-normal text-gray-500">{tn('search')}</span>
                  <kbd className="rounded-md border border-gray-200 px-1.5 py-0.5 text-xs font-medium text-gray-500">{shortcutHint}</kbd>
                </Button>
                <IconButton
                  variant="ghost"
                  className="ml-auto lg:hidden"
                  label={tn('openSearch')}
                  icon={<Search size={20} />}
                  onClick={() => setPaletteOpen(true)}
                  aria-haspopup="dialog"
                />
              </>
            )}
            <ThemeToggle className={cn('shrink-0', !shellReady && 'ml-auto')} />
          </div>

          <main id="main-content" ref={mainRef} tabIndex={-1} className="min-w-0 flex-1 overflow-x-clip outline-none">
            {/* Capped and centred, so a very wide screen does not stretch cards and lines of text. */}
            {/* A phone on its side has the camera cut-out and rounded corners at the left and right edges; with
                viewport-fit=cover the content keeps clear of them, so the actions at a row's end stay tappable. */}
            <div className="mx-auto w-full max-w-screen-2xl pb-[max(1.5rem,env(safe-area-inset-bottom),calc(var(--bottom-nav,0px)+1rem))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-[calc(4.5rem+env(safe-area-inset-top))] sm:pl-[max(1.5rem,env(safe-area-inset-left))] sm:pr-[max(1.5rem,env(safe-area-inset-right))] lg:px-8 lg:pb-8 lg:pt-2">
              {!online && (
                <InlineAlert variant="warning" title={tn('offlineTitle')} className="mb-4">
                  {tn('offlineBody')}
                </InlineAlert>
              )}
              {shellError ? (
                <InlineAlert
                  variant="danger"
                  className="mx-auto max-w-xl"
                  action={<Button size="sm" variant="outline" onClick={() => window.location.reload()}>{tc('retry')}</Button>}
                >
                  {shellError}
                </InlineAlert>
              ) : clubLoading ? (
                <PageSkeleton />
              ) : memberships.length === 0 ? (
                <PendingApproval fullName={fullName} />
              ) : !pathAllowed && fallbackPath ? (
                <PageSkeleton />
              ) : !pathAllowed ? (
                <Card className="mx-auto max-w-xl">
                  <EmptyState icon={ShieldCheck} title={tc('accessDeniedTitle')} description={tc('accessDeniedDescription')} compact />
                </Card>
              ) : (
                // Staggers the page's top-level sections into place (globals.css, "Motion system").
                <div className="page-enter">{children}</div>
              )}
            </div>
          </main>
        </div>
        {/* The open drawer already lists every screen; one set of links at a time. */}
        {bottomNavShown && !sidebarOpen && (
          <BottomNav
            role={role}
            featureAccess={featureAccess}
            activePathname={navigatingTo || pathname}
            menuOpen={sidebarOpen}
            onOpenMenu={() => setSidebarOpen(true)}
            menuBadge={pendingTeamCount}
            onQuickAdd={hasQuickActions ? () => setQuickAddOpen(true) : undefined}
            onNavigate={handleNavigate}
          />
        )}
        {/* They open over any page from a shortcut or a button, so one that fails closes and leaves the page (SHELL-R67). */}
        <SectionBoundary dialog section={null} resetKey={paletteOpen} onError={() => setPaletteOpen(false)}>
          {shellReady ? () => (
            <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} role={role} featureAccess={featureAccess} clubId={selectedClubId} onNavigate={handleNavigate} />
          ) : null}
        </SectionBoundary>
        <SectionBoundary dialog section={null} resetKey={quickAddOpen} onError={() => setQuickAddOpen(false)}>
          {shellReady ? () => (
            <QuickAddSheet open={quickAddOpen} onClose={() => setQuickAddOpen(false)} role={role} featureAccess={featureAccess} onNavigate={handleNavigate} />
          ) : null}
        </SectionBoundary>
      </div>
      </TopBarSlotProvider>
      </PickerTodayProvider>
      </LeaveGuardProvider>
      </ClubContext.Provider>
  );
}

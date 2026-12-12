'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useLatestRef } from '@/components/i18n/useLatestRef';

/** Resolves true when the page may be left (nothing unsaved, or the user chose to discard it). */
export type LeaveCheck = () => Promise<boolean>;

interface LeaveGuardValue {
  register: (check: LeaveCheck | null) => void;
  confirmLeave: LeaveCheck;
}

const LeaveGuardContext = createContext<LeaveGuardValue>({
  register: () => {},
  confirmLeave: async () => true,
});

/**
 * The shell's side: one page at a time may hold unsaved work, and the shell
 * asks it before switching the club (`confirmLeave`). Everything under
 * `LeaveGuardProvider` (section tabs, the command palette) asks the same way.
 */
export function useLeaveGuardRegistry(): LeaveGuardValue {
  const check = useRef<LeaveCheck | null>(null);
  const register = useCallback((next: LeaveCheck | null) => { check.current = next; }, []);
  const confirmLeave = useCallback(() => (check.current ? check.current() : Promise.resolve(true)), []);
  return useMemo(() => ({ register, confirmLeave }), [register, confirmLeave]);
}

export function LeaveGuardProvider({ value, children }: { value: LeaveGuardValue; children: ReactNode }) {
  return <LeaveGuardContext.Provider value={value}>{children}</LeaveGuardContext.Provider>;
}

/** Asks the page holding unsaved work, if any, before an in-app move away from it. */
export function useConfirmLeave(): LeaveCheck {
  return useContext(LeaveGuardContext).confirmLeave;
}

/**
 * While `active`, the page is asked (`ask`) before it is left inside the app:
 * a club switch, a section tab, a command-palette jump, or a click on any
 * in-app link (sidebar, bottom bar, top bar). Declining keeps the page as it
 * is. Reloads and closing the tab are the browser's own `beforeunload`.
 */
export function useLeaveGuard(active: boolean, ask: LeaveCheck) {
  const { register } = useContext(LeaveGuardContext);
  const router = useRouter();
  const askRef = useLatestRef(ask);
  // Set while a confirmed click is replayed, so the guard lets it through.
  const replaying = useRef(false);

  useEffect(() => {
    if (!active) return;
    register(() => askRef.current());
    return () => register(null);
  }, [active, askRef, register]);

  useEffect(() => {
    if (!active) return;
    function onClick(event: MouseEvent) {
      if (replaying.current || event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!(anchor instanceof HTMLAnchorElement) || anchor.hasAttribute('download')) return;
      if (anchor.target && anchor.target !== '_self') return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      // A link to this very page (or a part of it) does not leave it.
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      // Captured on the document, before the link's own handlers run.
      event.preventDefault();
      event.stopPropagation();
      void askRef.current().then((leave) => {
        if (!leave) return;
        if (!anchor.isConnected) {
          router.push(`${url.pathname}${url.search}${url.hash}`);
          return;
        }
        // Replay the click so the link's own handlers (closing the sidebar, the pending page) still run.
        replaying.current = true;
        try {
          anchor.click();
        } finally {
          replaying.current = false;
        }
      });
    }
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [active, askRef, router]);
}

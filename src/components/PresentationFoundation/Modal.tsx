'use client';

import { createPortal } from 'react-dom';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { SCRIM_CLASS, backdropMotion, sheetMotion, useHeldWhileClosing, usePresence } from './motion';

type ModalSize = 'sm' | 'md' | 'lg' | 'xl';

const sizeClasses: Record<ModalSize, string> = {
  sm: 'sm:max-w-sm',
  md: 'sm:max-w-md',
  lg: 'sm:max-w-lg',
  xl: 'sm:max-w-2xl',
};

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  description?: ReactNode;
  size?: ModalSize;
  /** Sticky footer, usually the action buttons. */
  footer?: ReactNode;
  /** Prevent closing via backdrop, Escape and the X button (while saving). */
  locked?: boolean;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  /** `none` leaves the body edge to edge, for a list or table that brings its own padding. */
  padding?: 'md' | 'none';
  /** Accessible name when there is no visible `title` (e.g. confirm dialogs render their own heading). */
  ariaLabelledBy?: string;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Open dialogs, innermost last. Only the top dialog reacts to Escape and owns
 * the focus trap, so a confirm dialog or date picker opened over a form modal
 * closes on its own without discarding the form underneath.
 */
const modalStack: symbol[] = [];

export function isTopModal(id: symbol) {
  return modalStack[modalStack.length - 1] === id;
}

/** Registers a dialog layer for the lifetime of `open`; returns its stack id. */
export function useModalLayer(open: boolean) {
  const [id] = useState(() => Symbol('modal'));
  useEffect(() => {
    if (!open) return;
    modalStack.push(id);
    return () => {
      const index = modalStack.lastIndexOf(id);
      if (index >= 0) modalStack.splice(index, 1);
    };
  }, [id, open]);
  return id;
}

function focusedElement(): HTMLElement | null {
  return typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null);
}

/**
 * The element that had focus when `open` became true, to give focus back to on
 * close. It is read while rendering, before React commits the dialog, because
 * an `autoFocus` control inside the dialog (the confirm button) takes focus
 * during the commit, before any effect could look.
 */
export function useFocusOrigin(open: boolean): HTMLElement | null {
  const [origin, setOrigin] = useState<HTMLElement | null>(() => (open ? focusedElement() : null));
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setOrigin(focusedElement());
  }
  return origin;
}

/**
 * The part of the screen the keyboard leaves visible, while `open`. iOS Safari
 * keeps fixed elements sized to the whole layout viewport when the keyboard
 * comes up, so a bottom sheet ends up behind the keyboard or floating mid-screen
 * with the page showing below it. Pinning the overlay to the visual viewport
 * keeps the sheet's footer right above the keyboard. Null when nothing is
 * covered (no keyboard, desktop, no `visualViewport`).
 */
export function useVisibleViewport(open: boolean) {
  const [box, setBox] = useState<{ top: number; height: number } | null>(null);
  useEffect(() => {
    const viewport = typeof window === 'undefined' ? undefined : window.visualViewport;
    if (!open || !viewport) return;
    function update() {
      if (!viewport) return;
      // A difference of a toolbar or less is not a keyboard, and a pinch zoom is not one either.
      const covered = viewport.scale <= 1.01 && window.innerHeight - viewport.height > 80;
      setBox(covered ? { top: viewport.offsetTop, height: viewport.height } : null);
      if (covered) {
        const active = document.activeElement as HTMLElement | null;
        // Bring the field being typed into back into the shrunken sheet.
        requestAnimationFrame(() => active?.scrollIntoView?.({ block: 'nearest' }));
      }
    }
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
      setBox(null);
    };
  }, [open]);
  return box;
}

/** Keeps Tab / Shift+Tab inside `container` while it is the top dialog. */
export function trapFocus(event: KeyboardEvent, container: HTMLElement | null) {
  if (event.key !== 'Tab' || !container) return;
  const items = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (element) => element.offsetParent !== null || element === document.activeElement,
  );
  if (items.length === 0) {
    event.preventDefault();
    container.focus();
    return;
  }
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement;
  if (event.shiftKey && (active === first || !container.contains(active))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (active === last || !container.contains(active))) {
    event.preventDefault();
    first.focus();
  }
}

/**
 * Accessible dialog: bottom sheet on phones, centered card on larger screens.
 * Handles Escape, backdrop click, body scroll lock, and initial focus. It
 * slides up (phones) or fades and scales in, and plays the reverse on close
 * while still showing its last open content.
 */
export function Modal({
  open,
  onClose,
  title,
  description,
  size = 'md',
  footer,
  locked = false,
  children,
  className,
  bodyClassName,
  padding = 'md',
  ariaLabelledBy,
}: ModalProps) {
  const tc = useTranslations('common');
  const titleId = useId();
  const descriptionId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const layerId = useModalLayer(open);
  const focusOrigin = useFocusOrigin(open);
  const { mounted, visible } = usePresence(open);
  const keyboardBox = useVisibleViewport(open);
  const keyboardUp = keyboardBox !== null;
  const content = useHeldWhileClosing(open, { title, description, footer, children });
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    // A control marked `autoFocus` (e.g. the confirm button) already took focus
    // during the commit; respect it. Otherwise start at the first field or action.
    const panel = panelRef.current;
    if (!(panel && panel !== document.activeElement && panel.contains(document.activeElement))) {
      const focusTarget = panel?.querySelector<HTMLElement>(
        'input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]):not([data-modal-close])',
      );
      (focusTarget ?? panel)?.focus({ preventScroll: true });
    }

    return () => {
      document.body.style.overflow = previousOverflow;
      focusOrigin?.focus?.({ preventScroll: true });
    };
  }, [focusOrigin, open]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (!isTopModal(layerId)) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!locked) onCloseRef.current();
        return;
      }
      trapFocus(event, panelRef.current);
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [layerId, locked, open]);

  if (!mounted) return null;

  function requestClose() {
    if (open && !locked) onClose();
  }

  return createPortal(
    <div
      className={cn('fixed inset-x-0 top-0 z-[70] flex h-full items-end justify-center sm:items-center sm:p-4', !open && 'pointer-events-none')}
      style={keyboardBox ? { top: keyboardBox.top, height: keyboardBox.height } : undefined}
      aria-hidden={!open || undefined}
    >
      <div
        className={cn('absolute inset-0', SCRIM_CLASS, backdropMotion(visible))}
        onMouseDown={requestClose}
        aria-hidden="true"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={content.title ? titleId : ariaLabelledBy}
        aria-describedby={content.description ? descriptionId : undefined}
        aria-busy={locked || undefined}
        tabIndex={-1}
        className={cn(
          'relative z-10 flex w-full flex-col overflow-hidden rounded-t-3xl bg-surface shadow-pop outline-none sm:rounded-3xl',
          // Under the keyboard the sheet takes the whole visible height, so no page shows above it.
          keyboardUp ? 'h-full max-h-full rounded-t-none' : 'max-h-[calc(100dvh-1rem)]',
          sizeClasses[size],
          sheetMotion(visible),
          className,
        )}
      >
        {(content.title || content.description) && (
          <div className={cn('flex items-start justify-between gap-4 border-b border-gray-200 px-5 py-4 short:py-2 sm:px-6', keyboardUp && 'py-2')}>
            <div className="min-w-0">
              {content.title && <h2 id={titleId} className="display-tight break-words text-[length:var(--type-display)] leading-tight text-gray-950">{content.title}</h2>}
              {content.description && <p id={descriptionId} className={cn('mt-1 text-sm text-gray-500 short:sr-only', keyboardUp && 'sr-only')}>{content.description}</p>}
            </div>
            <button
              type="button"
              data-modal-close
              onClick={requestClose}
              disabled={locked}
              aria-label={tc('close')}
              className="-mr-2 -mt-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-gray-500 transition duration-fast hover:bg-gray-100 hover:text-gray-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:opacity-50"
            >
              <X size={18} />
            </button>
          </div>
        )}
        <div className={cn('min-h-0 flex-1 overflow-y-auto', padding === 'md' && 'px-5 py-5 short:py-3 sm:px-6', padding === 'md' && !content.footer && 'pb-[max(1.25rem,env(safe-area-inset-bottom))]', bodyClassName)}>{content.children}</div>
        {content.footer && (
          <div
            className={cn(
              'flex flex-col-reverse gap-2 border-t border-gray-200 bg-surface px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] short:flex-row short:justify-end short:py-2 short:[&>*]:flex-1 sm:flex-row sm:justify-end sm:px-6 sm:short:[&>*]:flex-none',
              // Above the keyboard: one compact row of actions, no home-indicator padding.
              keyboardUp && 'flex-row py-2 pb-2 [&>*]:flex-1',
            )}
          >
            {content.footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

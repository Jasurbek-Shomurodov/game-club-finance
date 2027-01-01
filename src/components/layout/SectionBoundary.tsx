'use client';

import { Component, type ReactNode } from 'react';
import type { ClientErrorSection } from '@/lib/clientErrors';
import { reportClientError } from '@/lib/supabase/clientErrors';
import { cn } from '@/lib/utils';

export interface SectionBoundaryProps {
  /** The section's name in the error record (`client_errors.section`); null for a part that has none there. */
  section: ClientErrorSection | null;
  /** A section that failed is tried again when this changes, and when the page shows it anew after not showing it. */
  resetKey?: unknown;
  /** The section's skeleton while it loads; anything else shows the section. */
  loading?: ReactNode;
  /** Stands in the section's place until the boundary is on the page: on a page the server drew, until its scripts run. */
  placeholder?: ReactNode;
  /** Stands where the section would; nothing by default. */
  fallback?: ReactNode;
  /** Runs after a failure was recorded, for what the page has to do about it. */
  onError?: () => void;
  /** A dialog: it draws into the document's body, so it has no box of its own in the page. */
  dialog?: boolean;
  /** Lays out the section's box where the page would lay out the section itself. */
  className?: string;
  /**
   * A function, called inside the boundary: what it works out for the section may fail too.
   * Null while the page does not show the section. Keep the boundary itself on the page then.
   */
  children: (() => ReactNode) | null;
}

function Content({ render }: { render: () => ReactNode }) {
  return render();
}

/**
 * The fallback, put into the page one step after this boundary of its own. One that the page refuses as well leaves
 * nothing in the section's place; without this it would fail the section again, which puts it in again. The section's
 * own error is the record.
 */
class Fallback extends Component<{ children: ReactNode }, { failed: boolean; ready: boolean }> {
  state = { failed: false, ready: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidMount() {
    this.setState({ ready: true });
  }

  render() {
    return this.state.ready && !this.state.failed ? this.props.children : null;
  }
}

/**
 * Keeps an error in one section of a page from taking the page down
 * (SHELL-R65): the fallback takes the section's place and the error is recorded
 * with the section's name. It covers drawing the section, putting it into the
 * page and taking it or its skeleton out again. State the page must not lose
 * stays above it, and the boundary stays mounted while the section comes and goes.
 */
export class SectionBoundary extends Component<SectionBoundaryProps, { failed: boolean; ready: boolean }> {
  /**
   * React hands an error of putting nodes into the page to a boundary that was there before them, never to one that
   * arrives with them. So a section waits until its boundary is on the page: one step, before anything is painted.
   */
  state = { failed: false, ready: false };
  /** The section's boxes that may be on the page, the one in use last: React draws a new one when the section fails. */
  private boxes: HTMLDivElement[] = [];
  private keepBox = (box: HTMLDivElement | null) => {
    if (box) this.boxes.push(box);
  };
  /** One failure can reach `componentDidCatch` several times (each part that failed, then taking them out); the first is the record. */
  private recorded = false;

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidMount() {
    this.setState({ ready: true });
  }

  componentDidCatch(error: unknown) {
    // A failed box that could not be taken out of the page would stand beside the fallback and take clicks for nothing.
    // React has nothing in it any more.
    for (const failed of this.boxes.splice(0, this.boxes.length - 1)) {
      try {
        failed.textContent = '';
      } catch {
        // It stays on screen; the fallback works all the same.
      }
    }
    if (this.recorded) return;
    this.recorded = true;
    reportClientError('page', error, this.props.section);
    this.props.onError?.();
  }

  componentDidUpdate(previous: SectionBoundaryProps, before: { failed: boolean }) {
    const asked = !Object.is(previous.resetKey, this.props.resetKey) || (previous.children === null) !== (this.props.children === null);
    // Only a section that had failed already: one that fails on being asked for would be tried for ever.
    if (before.failed && this.state.failed && asked) {
      this.setState({ failed: false }, () => { this.recorded = false; });
    }
  }

  render() {
    const { loading, placeholder, fallback, dialog, className, children } = this.props;
    const { failed, ready } = this.state;
    const shown = failed ? null : loading || (children && (ready ? <Content render={children} /> : placeholder));
    return (
      <>
        {dialog ? shown : <div ref={this.keepBox} className={cn('section-box empty:hidden', className)}>{shown}</div>}
        {failed && fallback && (loading || children) ? <Fallback>{fallback}</Fallback> : null}
      </>
    );
  }
}

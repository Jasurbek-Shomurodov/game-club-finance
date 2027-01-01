'use client';

import { Component, createRef, type ReactNode } from 'react';
import type { ClientErrorSection } from '@/lib/clientErrors';
import { reportClientError } from '@/lib/supabase/clientErrors';

export interface SectionBoundaryProps {
  /** The section's name in the error record (`client_errors.section`). */
  section: ClientErrorSection;
  /** A section that failed is tried again when this changes, and when the page shows it anew after not showing it. */
  resetKey?: unknown;
  /** The section's skeleton while it loads; anything else shows the section. */
  loading?: ReactNode;
  /** Stands where the section would; nothing by default. */
  fallback?: ReactNode;
  /** Runs after a failure was recorded, for what the page has to do about it. */
  onError?: () => void;
  /** A dialog: it draws into the document's body, so it has no box of its own in the page. */
  dialog?: boolean;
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
  private box = createRef<HTMLDivElement>();
  /** One failure can reach `componentDidCatch` several times (each part that failed, then taking them out); the first is the record. */
  private recorded = false;

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidMount() {
    this.setState({ ready: true });
  }

  componentDidCatch(error: unknown) {
    if (this.recorded) return;
    this.recorded = true;
    try {
      // What could not be taken out of the page would stand beside the fallback and take clicks for nothing.
      // React has nothing in the box now.
      if (this.box.current) this.box.current.textContent = '';
    } catch {
      // It stays on screen; the fallback works all the same.
    }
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
    const { loading, fallback, dialog, children } = this.props;
    const { failed, ready } = this.state;
    const shown = failed ? null : loading || (ready && children && <Content render={children} />);
    return (
      <>
        {dialog ? shown : <div ref={this.box} className="section-box empty:hidden">{shown}</div>}
        {failed && (loading || children) ? fallback : null}
      </>
    );
  }
}

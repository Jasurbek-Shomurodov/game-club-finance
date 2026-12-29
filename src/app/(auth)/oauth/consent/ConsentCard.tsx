'use client';

import { useTranslations } from 'next-intl';
import { Button, DetailList, InlineAlert, LoadErrorAlert, Skeleton, SkeletonStatus } from '@/components/PresentationFoundation';
import type { ConsentState } from '@/lib/mcp/consent';

export interface ConsentCardProps {
  state: ConsentState;
  busy: 'allow' | 'deny' | 'account' | null;
  onDecide: (decision: 'allow' | 'deny') => void;
  onRetry: () => void;
  onOtherAccount: () => void;
}

/** The page while the request is read: the title, what the app may do, the facts and the two buttons. */
export function ConsentSkeleton() {
  return (
    <SkeletonStatus>
      <Skeleton className="h-8 w-56 max-w-full" />
      <Skeleton className="mt-3 h-4 w-full bg-gray-100" />
      <div className="mt-6 space-y-2">
        {[0, 1, 2, 3].map((line) => <Skeleton key={line} className="h-10 w-full bg-gray-100" />)}
      </div>
      <Skeleton className="mt-6 h-32 w-full rounded-xl bg-gray-100" />
      <div className="mt-6 grid grid-cols-2 gap-3">
        <Skeleton className="h-12 w-full rounded-xl bg-gray-100" />
        <Skeleton className="h-12 w-full rounded-xl" />
      </div>
    </SkeletonStatus>
  );
}

/** Which app asks, for which account and clubs, where the answer goes, what it can see; then Allow or Deny. */
export function ConsentCard({ state, busy, onDecide, onRetry, onOtherAccount }: ConsentCardProps) {
  const t = useTranslations('agentAccess');

  // Leaving for the app or the login page keeps the placeholder up.
  if (state.kind === 'loading' || state.kind === 'return' || state.kind === 'signedOut') return <ConsentSkeleton />;

  const title = (text: string) => <h1 className="text-2xl font-bold tracking-tight text-gray-950">{text}</h1>;

  if (state.kind === 'noAccess') {
    return (
      <div>
        {title(t('noAccessTitle'))}
        <p className="mt-3 text-sm leading-6 text-gray-600">{t('noAccess')}</p>
        <DetailList className="mt-6" items={[{ label: t('account'), value: state.email }]} />
        <Button fullWidth size="lg" className="mt-6" loading={busy === 'account'} onClick={onOtherAccount}>{t('otherAccount')}</Button>
      </div>
    );
  }

  if (state.kind !== 'ask') {
    return (
      <div>
        {title(t('title'))}
        <div className="mt-6">
          {state.kind === 'failed' && <LoadErrorAlert onRetry={onRetry}>{t('failed')}</LoadErrorAlert>}
          {state.kind === 'missing' && <InlineAlert variant="danger">{t('missing')}</InlineAlert>}
          {state.kind === 'unknownAddress' && <InlineAlert variant="danger">{t('unknownAddress')}</InlineAlert>}
          {state.kind === 'denied' && <InlineAlert variant="info">{t('denied')}</InlineAlert>}
        </div>
      </div>
    );
  }

  const { agentName, email, clubs, returnsTo, known } = state.request;
  return (
    <div>
      {title(t('title'))}
      <p className="mt-3 break-words text-sm font-medium text-gray-950">{t('asks', { name: agentName || t('unnamed') })}</p>
      <ul className="mt-4 list-disc space-y-2 pl-5 text-sm leading-6 text-gray-600">
        <li>{t('canSee')}</li>
        <li>{t('cannotChange')}</li>
        <li>{t('salaries')}</li>
        <li>{t('goesTo')}</li>
      </ul>
      <DetailList
        className="mt-6"
        items={[
          { label: t('account'), value: email },
          { label: t('clubs'), value: clubs.map((club) => <span key={club} className="block">{club}</span>) },
          { label: t('returnsTo'), value: returnsTo },
        ]}
      />
      {!known && <InlineAlert variant="danger" className="mt-4">{t('unknownAddress')}</InlineAlert>}
      <div className="mt-6 grid grid-cols-2 gap-3">
        <Button variant="outline" size="lg" loading={busy === 'deny'} disabled={busy !== null} onClick={() => onDecide('deny')}>{t('deny')}</Button>
        <Button size="lg" loading={busy === 'allow'} disabled={busy !== null || !known} onClick={() => onDecide('allow')}>{t('allow')}</Button>
      </div>
    </div>
  );
}

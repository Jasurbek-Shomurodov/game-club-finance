'use client';

import { useTranslations } from 'next-intl';
import { Bot, Copy, Unplug } from 'lucide-react';
import { Button, Card, EmptyState, IconButton, IconChip, InlineAlert, LoadErrorAlert, Skeleton, SkeletonCard } from '@/components/PresentationFoundation';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import { formatDateOnly } from '@/lib/formatters';
import type { ConnectedApp } from '@/lib/supabase/connectedApps';
import { SettingsSection } from './SettingsSection';

export interface ConnectedAppsCardProps {
  /** The MCP server's address, which the person gives to the app. */
  address: string;
  /** `unavailable`: Supabase's OAuth server is off, so no app can connect yet. */
  status: 'loading' | 'error' | 'unavailable' | 'ready';
  apps: readonly ConnectedApp[];
  /** The app being disconnected. */
  disconnecting: string | null;
  error?: string;
  onCopy: (address: string) => void;
  onDisconnect: (app: ConnectedApp) => void;
  onRetry: () => void;
}

/** The skeleton of this card: the section heading, the address row and one app. */
export function ConnectedAppsCardSkeleton() {
  return (
    <div className="space-y-2.5" aria-hidden="true">
      <div className="flex min-h-8 items-center px-1">
        <Skeleton className="h-3 w-32" />
      </div>
      <SkeletonCard padded={false} className="divide-y divide-gray-100 overflow-hidden">
        <div className="space-y-3 px-5 py-4">
          <div className="space-y-2">
            <Skeleton className="h-4 w-40 max-w-full" />
            <Skeleton className="h-3 w-80 max-w-full bg-gray-100" />
          </div>
          <Skeleton className="h-11 w-full rounded-lg bg-gray-100" />
        </div>
        <div className="flex items-center gap-3 px-5 py-3">
          <Skeleton className="h-9 w-9 shrink-0 rounded-xl" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-4 w-28 max-w-full" />
            <Skeleton className="h-3 w-40 max-w-full bg-gray-100" />
          </div>
          <Skeleton className="h-9 w-24 rounded-lg bg-gray-100" />
        </div>
      </SkeletonCard>
    </div>
  );
}

/** Settings → Connected apps: the address an AI app connects to, and the apps this person connected, each with a way to end it. */
export function ConnectedAppsCard({ address, status, apps, disconnecting, error, onCopy, onDisconnect, onRetry }: ConnectedAppsCardProps) {
  const t = useTranslations('settings.connectedApps');
  const { locale } = useAppLocale();

  if (status === 'loading') return <ConnectedAppsCardSkeleton />;

  return (
    <SettingsSection title={t('title')}>
      <Card padding="none" className="divide-y divide-gray-100 overflow-hidden">
        <div className="space-y-3 px-5 py-4">
          <div>
            <p className="text-sm font-semibold text-gray-950">{t('addressTitle')}</p>
            <p className="mt-0.5 max-w-xl text-xs leading-5 text-gray-500">{t('addressHelp')}</p>
          </div>
          <div className="flex items-center gap-2">
            <p className="min-w-0 flex-1 select-all break-all rounded-lg bg-gray-50 px-4 py-3 font-mono text-sm text-gray-950">{address}</p>
            <IconButton label={t('copy')} icon={<Copy size={16} aria-hidden="true" />} onClick={() => onCopy(address)} />
          </div>
        </div>

        {status === 'error' && (
          <div className="px-5 py-4">
            <LoadErrorAlert onRetry={onRetry}>{t('loadError')}</LoadErrorAlert>
          </div>
        )}
        {status === 'unavailable' && <p className="px-5 py-4 text-sm text-gray-500">{t('unavailable')}</p>}
        {status === 'ready' && (apps.length === 0 ? (
          <EmptyState compact icon={Bot} title={t('empty')} />
        ) : (
          <ul aria-label={t('title')} className="divide-y divide-gray-100">
            {apps.map((app) => {
              const name = app.name || t('unnamed');
              return (
                <li key={app.id} className="flex items-center gap-3 px-5 py-3">
                  <IconChip icon={Bot} tone="neutral" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-gray-950">{name}</p>
                    <p className="mt-0.5 text-xs text-gray-500">{t('connectedOn', { date: formatDateOnly(app.connectedAt, locale) })}</p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    icon={<Unplug size={15} aria-hidden="true" />}
                    aria-label={`${t('disconnect')}: ${name}`}
                    loading={disconnecting === app.id}
                    disabled={disconnecting !== null}
                    onClick={() => onDisconnect(app)}
                  >
                    {t('disconnect')}
                  </Button>
                </li>
              );
            })}
          </ul>
        ))}

        {error && (
          <div className="bg-gray-50/60 px-5 py-3">
            <InlineAlert variant="danger" hideIcon size="sm">{error}</InlineAlert>
          </div>
        )}
      </Card>
    </SettingsSection>
  );
}

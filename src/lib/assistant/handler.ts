import 'server-only';
import { AssistantError, createAssistantHandler, type AssistantProvider } from 'hoggish-assistant/server';
import { createSupabaseQuotaStore } from 'hoggish-assistant/supabase';
import { createServiceClient } from '@/lib/supabase/service';
import { normalizeBusinessDayStartHour, serverTodayIso } from '@/lib/utils';
import { authorizeAssistant, type AssistantAccess } from './access';
import { assistantDailyRequestLimit, withDailyRequestCap } from './dailyCap';
import { allowedDatasets, type AssistantDataset } from './datasets';
import { createTranslator } from './i18n';
import { createDatasetLoader } from './loaders';
import { ASSISTANT_SYSTEM_PROMPT, assistantContextPrompt } from './prompt';
import { clubFinanceProvider } from './provider';
import { assistantTools } from './tools';

interface AssistantContext extends AssistantAccess {
  businessToday: string;
  datasets: AssistantDataset[];
}

/** Claude by default; the free Gemini tier and Groq only with their opt-ins (`clubFinanceProvider`). */
export function assistantProvider(env: Record<string, string | undefined> = process.env): AssistantProvider {
  const provider = clubFinanceProvider(env, { log: 'assistant' });
  if (!provider) throw new AssistantError('NOT_CONFIGURED');
  return withDailyRequestCap(provider, assistantDailyRequestLimit(env));
}

/**
 * Daily request counts (migration 080), shared by the whole deployment.
 * Best effort: without the service key or the migration the badge is hidden
 * and the daily cap is not counted.
 */
function quotaStore() {
  try {
    return createSupabaseQuotaStore(createServiceClient());
  } catch {
    return undefined;
  }
}

export const assistant = createAssistantHandler<AssistantContext>({
  async authorize(_request, context) {
    const access = await authorizeAssistant(context);
    if (!access) return null;
    return {
      ...access,
      businessToday: serverTodayIso(new Date(), normalizeBusinessDayStartHour(access.club?.business_day_start_hour)),
      datasets: allowedDatasets(access.membership.role, access.membership.feature_access),
    };
  },
  provider: () => assistantProvider(),
  system: ASSISTANT_SYSTEM_PROMPT,
  context: (ctx) => assistantContextPrompt({
    clubName: ctx.club?.name ?? '',
    businessToday: ctx.businessToday,
    locale: ctx.locale,
    datasets: ctx.datasets,
    hasQr: ctx.hasQr,
  }),
  tools: (ctx) => assistantTools({
    datasets: ctx.datasets,
    loader: createDatasetLoader({
      supabase: ctx.supabase,
      clubId: ctx.clubId,
      businessToday: ctx.businessToday,
      role: ctx.membership.role,
      featureAccess: ctx.membership.feature_access,
    }),
    translate: createTranslator(ctx.locale),
    locale: ctx.locale,
    hasQr: ctx.hasQr,
  }),
  quotaStore: quotaStore(),
});

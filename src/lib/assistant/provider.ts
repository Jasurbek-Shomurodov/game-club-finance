import 'server-only';
import { providerFromEnv, type AssistantProvider } from 'hoggish-assistant/server';

type Env = Record<string, string | undefined>;

interface ClubFinanceUse {
  /** Names the caller in the log, as `[assistant]`. */
  log: string;
  /** The request carries a photo. Groq's models read text only, so they are left out whatever the settings. */
  photos?: boolean;
}

const isAllowed = (value: string | undefined) => value?.trim().toLowerCase() === 'true';

/**
 * The deployment's models (Claude by default) that may be sent club finances,
 * which are private. Each outside service needs its own opt-in, and one never
 * stands for the other:
 *
 * - Groq only with ASSISTANT_ALLOW_GROQ=true. Without it the rest of the
 *   chain keeps working.
 * - The free Gemini tier, where Google may use what is sent, only with
 *   ASSISTANT_ALLOW_FREE_GEMINI=true. Without it there is no provider at all:
 *   null. A paid Gemini model (ASSISTANT_MODEL) needs no opt-in.
 *
 * With no key, or when leaving Groq out leaves nothing, the provider is not
 * `configured`.
 */
export function clubFinanceProvider(env: Env, { log, photos = false }: ClubFinanceUse): AssistantProvider | null {
  const build = (source: Env) => {
    const provider = providerFromEnv(source, { provider: 'anthropic' });
    // In a chain each model has its own provider; a single provider names only itself.
    const from = (name: string) => provider.models.filter((entry) => (entry.provider ?? provider.name) === name);
    return { provider, from };
  };

  let { provider, from } = build(env);
  if (provider.configured && from('groq').length > 0 && (photos || !isAllowed(env.ASSISTANT_ALLOW_GROQ))) {
    if (!photos) console.error(`[${log}] Groq is left out: it needs ASSISTANT_ALLOW_GROQ=true`);
    // Built without the key, so what is left has its own quota day and retries, as if Groq was never named.
    ({ provider, from } = build({ ...env, GROQ_API_KEY: undefined }));
  }
  if (provider.configured && from('gemini').some((entry) => entry.dailyLimit !== undefined) && !isAllowed(env.ASSISTANT_ALLOW_FREE_GEMINI)) {
    console.error(`[${log}] free-tier Gemini needs ASSISTANT_ALLOW_FREE_GEMINI=true`);
    return null;
  }
  return provider;
}

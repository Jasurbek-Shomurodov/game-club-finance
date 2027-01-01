import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GEMINI_FREE_MODELS, GROQ_FREE_MODELS, providerFromEnv } from 'hoggish-assistant/server';
import { assistantProvider } from './handler';
import { clubFinanceProvider } from './provider';

const KEYS = { ANTHROPIC_API_KEY: 'secret-anthropic', GEMINI_API_KEY: 'secret-gemini', GROQ_API_KEY: 'secret-groq' };
const BOTH = { ASSISTANT_ALLOW_FREE_GEMINI: 'true', ASSISTANT_ALLOW_GROQ: 'true' };
const GEMINI = GEMINI_FREE_MODELS.map(({ model }) => model);
const GROQ = GROQ_FREE_MODELS.map(({ model }) => model);

const choose = (env: Record<string, string | undefined>, photos = false) => clubFinanceProvider({ ...KEYS, ...env }, { log: 'test', photos });
const modelsOf = (env: Record<string, string | undefined>, photos = false) => choose(env, photos)?.models.map(({ model }) => model);

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  log = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('clubFinanceProvider', () => {
  it('is Claude when nothing is named, also with every key and opt-in set', () => {
    expect(choose(BOTH)).toMatchObject({ name: 'anthropic', configured: true });
    expect(log).not.toHaveBeenCalled();
  });

  it('asks Groq after Gemini when both are allowed', () => {
    expect(modelsOf({ ASSISTANT_PROVIDER: 'gemini,groq', ...BOTH })).toEqual([...GEMINI, ...GROQ]);
    expect(modelsOf({ ASSISTANT_PROVIDER: 'gemini,groq', ...BOTH, ASSISTANT_ALLOW_GROQ: ' TRUE ' })).toEqual([...GEMINI, ...GROQ]);
    expect(log).not.toHaveBeenCalled();
  });

  it('leaves Groq out of a chain without its own opt-in, and keeps the rest as if Groq was never named', () => {
    for (const ASSISTANT_ALLOW_GROQ of [undefined, '', 'false', '1']) {
      expect(modelsOf({ ASSISTANT_PROVIDER: 'gemini,groq', ...BOTH, ASSISTANT_ALLOW_GROQ })).toEqual(GEMINI);
    }
    expect(log).toHaveBeenCalledWith(expect.stringContaining('ASSISTANT_ALLOW_GROQ'));
    expect(JSON.stringify(log.mock.calls)).not.toContain('secret');

    // Gemini's quota day, not that of the Groq models that came first.
    const gemini = providerFromEnv({ ...KEYS, ASSISTANT_PROVIDER: 'gemini' });
    expect(choose({ ASSISTANT_PROVIDER: 'groq,gemini', ASSISTANT_ALLOW_FREE_GEMINI: 'true' })).toMatchObject({ configured: true, quotaTimeZone: gemini.quotaTimeZone });
    expect(modelsOf({ ASSISTANT_PROVIDER: 'anthropic,groq' })).toEqual(['claude-opus-5-5']);
  });

  it('refuses the free Gemini tier without its own opt-in, also when Groq is allowed', () => {
    for (const ASSISTANT_PROVIDER of ['gemini', 'gemini,groq', 'groq,gemini', 'anthropic,gemini']) {
      expect(choose({ ASSISTANT_PROVIDER, ASSISTANT_ALLOW_GROQ: 'true' })).toBeNull();
      expect(log).toHaveBeenLastCalledWith(expect.stringContaining('ASSISTANT_ALLOW_FREE_GEMINI'));
    }
  });

  it('does not take the daily limits of Groq for the free Gemini tier', () => {
    expect(modelsOf({ ASSISTANT_PROVIDER: 'anthropic,groq', ASSISTANT_ALLOW_GROQ: 'true' })).toEqual(['claude-opus-5-5', ...GROQ]);
    expect(modelsOf({ ASSISTANT_PROVIDER: 'gemini,groq', ASSISTANT_MODEL: 'paid-gemini', ASSISTANT_ALLOW_GROQ: 'true' })).toEqual(['paid-gemini', ...GROQ]);
    expect(modelsOf({ ASSISTANT_PROVIDER: 'groq', ASSISTANT_ALLOW_GROQ: 'true' })).toEqual(GROQ);
    expect(log).not.toHaveBeenCalled();
  });

  it('needs the opt-in for Groq alone, with its own models or a pinned one', () => {
    for (const ASSISTANT_MODEL of [undefined, 'openai/gpt-oss-120b']) {
      const alone = { ASSISTANT_PROVIDER: 'groq', ASSISTANT_MODEL };
      expect(choose(alone)).toMatchObject({ configured: false });
      expect(choose({ ...alone, ASSISTANT_ALLOW_FREE_GEMINI: 'true' })).toMatchObject({ configured: false });
      expect(log).toHaveBeenLastCalledWith(expect.stringContaining('ASSISTANT_ALLOW_GROQ'));
      expect(choose({ ...alone, ASSISTANT_ALLOW_GROQ: 'true' })).toMatchObject({ name: 'groq', configured: true });
    }
  });

  it('works without the key of Groq, and is not configured when no key is left', () => {
    const missing = { GROQ_API_KEY: '', ...BOTH };
    expect(modelsOf({ ...missing, ASSISTANT_PROVIDER: 'gemini,groq' })).toEqual(GEMINI);
    expect(choose({ ...missing, ASSISTANT_PROVIDER: 'groq' })).toMatchObject({ configured: false });
    expect(choose({ ...missing, ASSISTANT_PROVIDER: 'gemini,groq', GEMINI_API_KEY: '' })).toMatchObject({ configured: false });
    expect(log).not.toHaveBeenCalled();
  });

  it('never gives a photo to Groq, whatever the settings', () => {
    expect(modelsOf({ ASSISTANT_PROVIDER: 'gemini,groq', ...BOTH }, true)).toEqual(GEMINI);
    expect(modelsOf({ ASSISTANT_PROVIDER: 'groq,anthropic', ...BOTH }, true)).toEqual(['claude-opus-5-5']);
    for (const ASSISTANT_MODEL of [undefined, 'openai/gpt-oss-120b']) {
      expect(choose({ ASSISTANT_PROVIDER: 'groq', ASSISTANT_MODEL, ...BOTH }, true)).toMatchObject({ configured: false });
    }
    expect(log).not.toHaveBeenCalled();
  });
});

describe('assistantProvider with Groq', () => {
  it('keeps the limits the Groq models carry, and caps a pinned one', () => {
    const limits = (env: Record<string, string>) => assistantProvider({ ...KEYS, ...env }).models.map(({ dailyLimit }) => dailyLimit);
    expect(limits({ ASSISTANT_PROVIDER: 'anthropic,groq', ASSISTANT_ALLOW_GROQ: 'true' })).toEqual([300, ...GROQ_FREE_MODELS.map(({ dailyLimit }) => dailyLimit)]);
    expect(limits({ ASSISTANT_PROVIDER: 'groq', ASSISTANT_ALLOW_GROQ: 'true', ASSISTANT_MODEL: 'openai/gpt-oss-120b' })).toEqual([300]);
  });
});

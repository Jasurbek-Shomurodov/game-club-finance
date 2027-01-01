> The settings in this plan were replaced by the library's `assistantModels` on 1 January 2027: a deployment holds only the API keys.

# Groq as a backup for the assistant

## Goal

The owner has a Groq key. When the free Gemini chain is used up or down, Groq may answer the assistant's
question and write a Google review reply. It is set on the deployment: `GROQ_API_KEY`,
`ASSISTANT_ALLOW_GROQ=true`, `ASSISTANT_PROVIDER=gemini,groq`. Nothing changes until `ASSISTANT_PROVIDER`
names `groq`; review replies need only that and the key, the assistant needs all three.

`hoggish-assistant` 0.5.0 has the provider (`groq` in `ASSISTANT_PROVIDER`; models `openai/gpt-oss-120b`,
then `openai/gpt-oss-20b`; 8 000 tokens a minute each).

## Placement

No page, copy, schema or migration changes. Server-side provider choice only.

## Design

One new server-only module, `src/lib/assistant/provider.ts`, decides which models may be used for club
finances. `assistantProvider` (`handler.ts`) and `createTerminalReportReader` (`terminalReports/read.ts`)
both use it instead of each having its own free-tier check.

- It starts from `providerFromEnv(env, { provider: 'anthropic' })`.
- A model belongs to `entry.provider ?? provider.name`: in a chain each model has its own name, a single
  provider has only the chain's.
- **Groq** models are left out unless `ASSISTANT_ALLOW_GROQ=true` (trimmed, any case), with or without
  `ASSISTANT_MODEL`. The rest of the chain keeps working; the reason is logged without any content. When
  nothing is left, the provider counts as not configured.
- **Free Gemini** (a Gemini model with a `dailyLimit`) still needs `ASSISTANT_ALLOW_FREE_GEMINI=true`, and
  without it the whole provider is still refused (AI-R13 unchanged). Groq's own `dailyLimit` no longer counts
  as the free Gemini tier, so `anthropic,groq` or a paid Gemini model with Groq is not refused for it. One
  opt-in never stands for the other.
- **Photos** of terminal reports never go to Groq, whatever the settings: its models read text only. With
  only Groq configured the reader is off (null), as without a key.
- **Review replies** (`replyWriter.ts`) stay as they are: reviews are public text, so no opt-in, as for the
  free Gemini tier today.
- `withDailyRequestCap` is unchanged: models that carry a limit keep it.

`package-lock.json` moves `hoggish-assistant` to 0.5.0. CI installs from the lockfile, and the tests need it.

## Tests

- `src/lib/assistant/provider.test.ts`: each rule above, both opt-ins on their own, Groq alone with and
  without `ASSISTANT_MODEL`, a missing `GROQ_API_KEY`.
- `read.test.ts`: with `gemini,groq` allowed, a photo is never sent to a Groq model even when every Gemini
  model fails; only Groq gives null.
- `route.test.ts`: the existing provider tests keep passing unchanged.

## Requirements and docs

- Changed: AI-R13 in `docs/modules/assistant.md` (the Groq opt-in). No other requirement changes.
- `.env.example`; `docs/runbooks/payments-bot.md` (photos never go to Groq);
  `docs/runbooks/google-business-profile.md` (Groq may write replies).

## Slices

1. All of the above, in one change.

## Risks

- The assistant's first request is about 5 000 tokens, so a question that reads much data can go over Groq's
  limit and end as "busy". Groq is a backup for short questions.
- The question badge adds Groq's 200 requests a day to what is left.

# One bot: @hoggish_hisobchi_bot answers its admin in private

## Goal

The owner asked why a second bot is needed. For payments it is not.
`@hoggish_hisobchi_bot` keeps reading the payment groups silently and answers
its admin in a private chat: `/payments` and the result of `/start` in a group.
No new bot, no new Vercel variable (`TELEGRAM_PAYMENTS_BOT_TOKEN` is already in
Vercel, Production) and no change to the live webhook (`message` updates cover
it).

**Not in scope:** the morning message, the day and "mark as collected" buttons,
callback updates, and every other owner-bot command. The owner money bot's own
route and behaviour stay as they are, and it stays off.

## Flow

1. Settings → Telegram gives the owner a one-time code for `@hoggish_hisobchi_bot`.
2. They send it to the bot in private, once.
3. `/start@hoggish_hisobchi_bot square click` in each group; the answer comes in private.
4. `/payments 01.12-25.12` in private.

Why the link stays: the database gives club data only through the linked app
account (`owner_telegram_links`, `owner_bot_act_as`), and a club has several
owners, so a Telegram id alone does not say whose clubs to show.

## Slice 1 (the only one)

- **Who.** In private the bot answers only `TELEGRAM_PAYMENTS_ADMIN_USER_ID`,
  and is silent to everyone else. Clubs are those the linked account owns,
  checked by the same database functions as today.
- **Commands in private:** `/start` and `/help` (welcome and examples; when not
  linked, how to link), `/start <code>` and `/link <code>` (the existing code
  redemption), `/payments …` in every form it has now. Anything else gets the
  same short help. With or without `@hoggish_hisobchi_bot` after the command.
  A command for another bot is ignored.
- **Reuse.** `/payments`, the link redemption and the use case are called, not
  copied. Help texts must not list commands this bot does not have.
- **Token.** Private messages about payments (the `/start` answer, notices about
  a new service, the answers above) are sent with `TELEGRAM_PAYMENTS_BOT_TOKEN`,
  no longer with the owner bot's. The morning message and the owner-bot route
  keep `TELEGRAM_OWNER_BOT_TOKEN` and stay off without it.
- **Webhook.** The payments-bot route handles these private messages after its
  own secret check. Every failure there (missing token, chat never opened,
  handler throws) is logged without message text and answered 200. It never
  affects saving a payment, and a group link is still saved when its answer
  cannot be sent.
- **Groups stay silent.** Nothing is ever sent to a payment group.
- **Settings card.** Shown with the payments bot's username when
  `NEXT_PUBLIC_TELEGRAM_OWNER_BOT_USERNAME` is not set (one constant for the
  name). Its text is true for this bot in en, ru and uz: it answers about online
  payments, and only to the owner set up for it.
- No migration.

## Tests

Payments route: private `/payments`, `/start`, `/start <code>`, `/link`, help,
unknown text, another person (silence), not linked, a missing token, a handler
that throws, a chat never opened (403), a payment saved right after a failed
command, nothing sent to a group. The Settings card with and without the env
name. The morning message stays off without the owner token. `e2e/` where it
visits the Settings card or the payments bot.

## Docs in the same commit

`docs/runbooks/payments-bot.md`, `docs/runbooks/owner-money-bot.md`,
`.env.example`, and the module files in `docs/modules/` whose requirements
change.

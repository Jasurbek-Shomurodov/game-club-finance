# One bot: @hoggish_hisobchi_bot answers its admin in private

**Status, 26 December 2026:** slices 1 to 3 are live. Slices 4 and 5 are built (migration
242), not shipped yet.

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

## Slice 2: `/start` in a group is never answered with silence

On 26 December the owner wrote a correct `/start` in a group before linking
their account in Settings, saw nothing, and could not tell whether it worked.

- **Reaction.** The bot sets a reaction on the admin's own `/start` message in
  the group (`setMessageReaction`): 👍 when the group is linked (also when it
  already was, or when the bot is still waiting for the service's first
  message), 👎 when nothing was linked, whatever the reason. Still no message in
  the group.
- **Reason in private.** Every 👎 has its reason and the next step in the private
  chat. New: the admin's Telegram is not linked in the app yet (Settings →
  Payments bot → get the code, then `/start` in the group again), and the linked
  account owns no club. The other answers stay as they are.
- **Only the admin.** Only `TELEGRAM_PAYMENTS_ADMIN_USER_ID` gets a reaction or an
  answer; anyone else, a command for another bot and an edited message get
  silence as today.
- **Never in the way.** The link is saved first. A failed or slow reaction and a
  failed private answer are independent of each other, are logged without
  message text, answer 200 and change nothing about the link or about payments.
  Both share the route's deadline.
- No migration, no new variable, no change to the webhook.
- Tests: 👍 and 👎 for each outcome, the exact chat and message id, not linked,
  no club, a stranger, another bot's command, a reaction that fails or hangs (the
  link and private answer remain), a private answer that fails (the reaction
  remains), a database error (👎 and "try again"), a payment right after.
- Docs in the same commit: `docs/runbooks/payments-bot.md`,
  `docs/modules/telegram-report.md`.

## Slice 3: `/payments` written in a payment group

On 26 December the owner wrote `/payments` in the Payme group and got nothing.

- When `TELEGRAM_PAYMENTS_ADMIN_USER_ID` writes `/payments` in a linked payment group, in any
  form, with or without `@hoggish_hisobchi_bot`, the answer goes to their private chat,
  exactly as if it had been written there (same function, no copy), wrong words included.
- Reaction on the command: 👍 when the private answer was delivered, 👎 when it
  could not be. So here the reaction waits for the answer, within the route's deadline.
- Still no message in the group, and no figure in it. Anyone else, an anonymous
  admin, a command for another bot, an edited or forwarded message, and a group
  that is not linked: silence, as today.
- Never in the way of saving payments; every failure is logged without text and
  answered 200.
- `/help` and other commands in a group stay ignored.
- Docs: `docs/runbooks/payments-bot.md`, `docs/modules/telegram-report.md`.

## Slice 4 (after slice 3, pushed only after the owner's own yes): the group's admins may ask

The owner, 26 December: "Can admins ask the bot via /payments in that group to see
how much was it if needed too?"

- In a linked payment group, `/payments` with or without the bot's name, also with a
  day or period, from a Telegram administrator or the creator of that group
  (`getChatMember`, asked each time; when it fails, silence), gets a reply in the group.
- The reply has ONLY that group's own source in that group's own club: number, total, and
  the period with its moments. Never another source, a sum over sources, a Terminal amount,
  another club, held payments or flags: people from outside the club, such as a
  provider's staff, are in these groups. A named club or source other than the group's
  own gets the short help with periods only. The group decides club and source, never
  the message.
- Ordinary members, bots, forwarded and edited messages: silence. An anonymous admin
  (`sender_chat` is the group itself) is an admin.
- Different questions are answered right away, one after another. Per group: the same
  question once in 30 seconds and at most 6 replies a minute, kept so that it also holds
  between server instances. Beyond that: no reply.
- The owner's own `/payments` in a group gets the same group reply, and the full answer
  in the private chat (slice 3).
- This reply is the only text the bot ever writes in a group.
- Never in the way of saving payments, as in slices 2 and 3.

## Slice 5 (with slice 4; the owner said yes to both on 26 December): the clubs' staff groups

The owner, 26 December: "I want to add this bot to the groups so in pixel gaming groups
adming can ask how much for current date? Like /payments".

- The group is the club's own report group, `targetChatId` in `clubChat.ts` (one per club:
  Square, Algoritm), so no linking command is needed. The staff group both clubs share
  (`staffChatId`) and the owners' group get no answer. If one chat id is set for two
  clubs, silence and a log line without the id.
- `/payments` from a Telegram administrator there: that club's current payment day, each
  source with number and total, and since when it counts; a day or period too. Only that
  club; no Terminal amount, held payments or flags. A club without linked payment groups:
  "no payment groups linked", never 0.
- Everything else in a staff group is dropped at once: never read as a payment, saved,
  flagged or logged.
- Same administrator check, limits and failure rules as slice 4. "Admins and managers"
  (the owner, 26 December) are the people who are administrators of the Telegram group:
  the bot knows nobody's role in the app, so a manager is made an administrator there.
- `/payments 01.12-25.12` in the group: number and total of each source and of all of
  them, for both end days and those between, each by its closing.

## Slices 4 and 5 as built

- Without a day or period the groups get the current payment day only; today, yesterday and
  the month together stay in the private chat.
- In a payment group the reply has no "Всего", no list of days and no remarks about closings;
  in a club's group it has them, and "Для сверки, в доход не входит".
- The owner gets the private answer (slice 3) for a command in a payment group, not for one in
  a club's own group. The reply in the group needs them to be its administrator as well.
- The limits are one additive migration, 242: a row per group with at most 6 answers of the last
  minute. Before it is applied the groups get silence, and the private answer works.
- The bot must be an administrator of the clubs' own groups for `getChatMember` to be reliable.
- `/start` in a club's, staff or owners' group: 👎, and the reason in private.

import { clubCommands, type NamedClub } from '../clubWords';
import { lines } from '../messageParts';
import { HELP_REASONS, PERIOD_FORMS } from '../ownerBot/paymentsText';
import { HOW_TO_LINK, PAYMENTS_COMMANDS } from '../ownerBot/texts';
import { russianCount } from '../russianCount';
import { PAYMENTS_BOT_USERNAME } from './config';
import type { LinkRefusal, LinkStatus } from './link';

/**
 * What the payments admin is told, in their private chat with the payments bot,
 * and the short answers in a group that have no figures.
 * Russian, every line starts with an emoji, plain text (sent without a parse
 * mode, so names and words need no escaping).
 */

const group = (title: string | null) => (title ? `Группа «${title}»` : 'Группа');
const named = (services: readonly string[]) => services.map((name) => `«${name}»`).join(', ');
const EXAMPLE_SOURCE = 'click';
/** A bot as a person can check it: its name can be anything, its username is its own. */
const botName = ({ name, username }: { name: string; username: string | null }) => `«${name}»${username ? ` (@${username})` : ''}`;

const PRIVATE_COMMANDS = [
  ...PAYMENTS_COMMANDS,
  `🔗 Привязать группу: напишите в ней /start@${PAYMENTS_BOT_USERNAME}, клуб и источник, например ${EXAMPLE_SOURCE}`,
];

/** The answer to /start, /help and anything that is no command, once the account is linked. */
export function privateHelpText(): string {
  return lines('👋 Я считаю онлайн-оплаты из групп платёжных сервисов.', ...PRIVATE_COMMANDS);
}

export function accountLinkedText(): string {
  return lines('✅ Telegram подключён.', ...PRIVATE_COMMANDS);
}

export function linkedGroupText(status: LinkStatus, { title, club, previousClub, source, bot, countedPayments }: {
  title: string | null;
  club: string;
  previousClub: string | null;
  source: string;
  /** The source's bot, or null while it has not posted. */
  bot: { name: string; username: string | null } | null;
  countedPayments: number;
}): string {
  const heading = {
    linked: `✅ ${group(title)} привязана к клубу ${club}.`,
    unchanged: `👌 ${group(title)} уже привязана к клубу ${club}.`,
    changed: `🔁 ${group(title)} теперь привязана к клубу ${club}${previousClub ? ` (раньше ${previousClub})` : ''}.`,
  }[status];
  return lines(
    heading,
    `🧾 Источник ${source}: ${bot ? `✅ бот ${botName(bot)}` : '⏳ жду его первый платёж'}`,
    countedPayments > 0
      ? `📥 Учтены и платежи, сохранённые раньше: ${russianCount(countedPayments, 'платёж', 'платежа', 'платежей')}.`
      : null,
    status === 'changed' ? '📌 Это для новых платежей, уже учтённые остаются как были.' : null,
    status === 'linked' ? '📲 Онлайн-оплаты: /payments' : null,
  );
}

/** Nothing was changed, and why. */
export function refusedLinkText(refusal: LinkRefusal, { title, club, source, services }: {
  title: string | null;
  club: NamedClub;
  source: string | null;
  services: readonly string[];
}): string {
  const nothing = `${group(title)}: ничего не изменено.`;
  const command = clubCommands('start', [club]);
  switch (refusal) {
    case 'ambiguous':
      return lines(
        `❓ ${nothing}`,
        `🤖 Под «${source}» подходят несколько ботов: ${named(services)}.`,
        `✏️ Напишите другое слово, которое есть в имени только одного: ${command} и это слово.`,
      );
    case 'contradiction':
      return lines(
        `❌ ${nothing}`,
        `🤖 Источник «${source}» не подходит: платежи сюда присылает ${named(services)}.`,
        `✏️ Напишите ${command} и слово из имени этого бота. Если бот в группе новый, повторите после его первого сообщения.`,
      );
    case 'source_needed':
      return lines(
        `❓ ${nothing}`,
        services.length > 0 ? `🤖 Платежи сюда присылают несколько ботов: ${named(services)}.` : '🤖 Платежей в этой группе пока не было.',
        `✏️ Укажите, откуда платежи, словом из имени бота, например: ${command} ${EXAMPLE_SOURCE}`,
      );
  }
}

export function unknownClubText(words: string, clubs: readonly NamedClub[]): string {
  return lines(
    words ? `❓ Не понял, какой клуб: «${words}». Ничего не изменено.` : '❓ Не указан клуб. Ничего не изменено.',
    `✏️ Напишите в группе: ${clubCommands('start', clubs)}, затем источник, например ${EXAMPLE_SOURCE}`,
  );
}

const WRITE_AGAIN = '🔁 Потом напишите /start в группе ещё раз.';

/** The admin's own Telegram is not linked to an app account yet, so whose clubs to look in is not known. */
export function groupNotLinkedAccountText(title: string | null): string {
  return lines(`🔒 ${group(title)}: ничего не изменено, ваш Telegram ещё не подключён к приложению.`, HOW_TO_LINK, WRITE_AGAIN);
}

/** The linked account owns no club at all, or (`club`) no longer the one named. */
export function groupNotOwnerText(title: string | null, club: string | null): string {
  return lines(
    `🚫 ${group(title)}: ничего не изменено.`,
    `👤 Ваш Telegram подключён к аккаунту, который ${club ? `больше не владелец клуба ${club}` : 'не владеет ни одним активным клубом'}.`,
    '🔗 Отвяжите его там в приложении (Настройки → Telegram), получите код в аккаунте владельца и отправьте его сюда: /link КОД',
    WRITE_AGAIN,
  );
}

/** One of the clubs' own groups is never a payment group; `answers`: its administrators can ask `/payments` there. */
export function clubsOwnGroupText(title: string | null, answers: boolean): string {
  return lines(
    `🚫 ${group(title)}: ничего не изменено, это группа клуба, а не группа платежей.`,
    '🔗 /start нужен только в группах, куда пишут платёжные сервисы.',
    answers && '📲 Здесь привязывать ничего не нужно: администраторы группы пишут /payments.',
  );
}

/** In a group: words that are no day, period, or name of the group's own. Nothing of what was written, and no other club or source. */
export function groupHelpText(reason: keyof typeof HELP_REASONS): string {
  return lines(`❓ ${HELP_REASONS[reason]}. Здесь можно спросить о дне или периоде.`, '📲 Сегодня: /payments', ...PERIOD_FORMS);
}

/** In a club's own group, when no payment group is linked to the club. */
export function noPaymentGroupsText(club: string): string {
  return `🔗 ${club}: группы платежей ещё не привязаны, показывать пока нечего.`;
}

/** The command was right or wrong, but could not be looked at. */
export function linkFailedText(): string {
  return lines('⚠️ Не получилось выполнить команду. Попробуйте ещё раз через минуту.', '📥 Платежи при этом сохраняются как обычно.');
}

export function invalidSourceText(club: NamedClub): string {
  return lines(
    '❓ Источник пишется одним словом, от 2 до 20 букв или цифр. Ничего не изменено.',
    `✏️ Например: ${clubCommands('start', [club])} ${EXAMPLE_SOURCE}`,
  );
}

/** The bot that a waiting group's source turned out to be, once; `title` when the message just saved came from that group. */
export function foundSourceText(bot: { name: string; username: string | null }, { title, source, club }: {
  title: string | null;
  source: string;
  club: NamedClub | null;
}): string {
  return lines(
    `✅ Источник ${source} найден: бот ${botName(bot)}.`,
    `📥 Его платежи ${title ? `из группы «${title}» ` : ''}теперь считаются${club ? ` для клуба ${club.label}` : ''}.`,
    `⚠️ Если это не тот бот, уберите его из группы и напишите в ней ${club ? clubCommands('start', [club]) : '/start, клуб'} и другое слово из имени нужного.`,
  );
}

/** Once per new service; `title` when its first message is the one just saved. */
export function newServiceText(service: string, title: string | null, clubs: readonly NamedClub[]): string {
  return lines(
    `🆕 Новый сервис «${service}» пишет в ${title ? `группе «${title}»` : 'группе платежей'}.`,
    '⏳ Его платежи сохраняются, но пока не считаются.',
    `✏️ Чтобы они считались, напишите в той группе: ${clubs.length > 0 ? clubCommands('start', clubs) : '/start и название клуба'}`,
    '🏷 После клуба добавьте источник: одно слово из имени этого бота. Так он будет назван в итогах.',
  );
}

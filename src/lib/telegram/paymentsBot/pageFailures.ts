import type { SupabaseClient, User } from '@supabase/supabase-js';
import { formatClubDateTime } from '@/lib/formatters';
import { fetchClubBusinessDayStartHour } from '@/lib/repositories/clubs';
import { fetchPageFailureTelegramIds } from '@/lib/repositories/ownerBot';
import { serverTodayIso } from '@/lib/utils';
import ru from '@/messages/ru.json';
import type { UserRole } from '@/types';
import { ROLE_LABELS } from '../activityNotification';
import { actorName } from '../actorName';
import { branchLabel } from '../branchLabel';
import { lines } from '../messageParts';
import { escapeTelegramHtml } from '../reviewReplyNotification';
import { sendTelegramMessage, TelegramSendError } from '../sendDailyFinanceReport';

/**
 * Tells a club's owners in their private chats with the payments bot that a
 * page failed in someone's browser (SHELL-R69): only owners who switched it on
 * in Settings, and once per club, page and business date: a part of it and all
 * of it apart, so a small failure never hides a later big one.
 */

const { nav, reports, salaries, showcase, dashboard } = ru;

/**
 * Every page of the admin app that draws something, by its path with ids
 * masked, as the app names it in Russian; a tab whose name says little alone
 * comes after its section's. Also the list of pages a browser may report.
 */
const PAGE_NAMES: Record<string, string> = {
  '/dashboard': nav.dashboard,
  '/financial-analysis': nav.financialAnalysis,
  '/assistant': nav.assistant,
  '/game-club-money-details': dashboard.gameClubMoneyCalculation,
  '/bar-money-details': dashboard.barMoneyCalculation,
  '/daily-cash': nav.dailyCash,
  '/closing-stock': nav.closingStock,
  '/write-offs': nav.writeOffs,
  '/stock-purchase': nav.stockPurchase,
  '/products': nav.products,
  '/promotions': nav.promotions,
  '/reports': reports.title,
  '/collected': `${reports.title} · ${reports.collectedTab}`,
  '/daily-report': nav.dailyReport,
  '/monthly-report': nav.monthlyReport,
  '/debts': nav.debts,
  '/money-taken': nav.moneyTaken,
  '/money-taken/history': `${nav.moneyTaken} · ${nav.ownerProfitHistory}`,
  '/reserve': nav.reserve,
  '/salaries': nav.salaries,
  '/salaries/employees': `${nav.salaries} · ${salaries.employees}`,
  '/salaries/employees/:id': `${nav.salaries} · ${salaries.employee}`,
  '/salaries/operations': `${nav.salaries} · ${salaries.dailyOperations}`,
  '/salaries/history': `${nav.salaries} · ${salaries.history}`,
  '/team': nav.team,
  '/history': nav.history,
  '/settings': nav.settings,
  '/showcase': nav.showcase,
  '/showcase/games': `${nav.showcase} · ${showcase.libraryTitle}`,
  '/showcase/google': `${nav.showcase} · ${showcase.tabGoogle}`,
  '/showcase/brand': `${nav.showcase} · ${showcase.brandTitle}`,
  '/test-checklist': nav.testChecklist,
};

export const isReportablePage = (page: unknown): page is string => typeof page === 'string' && Object.hasOwn(PAGE_NAMES, page);

/** A name typed by someone: on one line, short, and never markup. */
const typedName = (value: string) => escapeTelegramHtml(Array.from(value.replace(/\s+/g, ' ').trim()).slice(0, 100).join(''));

/** The message, in Telegram HTML. Nothing of the error itself: no message, amount or anything typed. */
export function pageFailureText({ page, part, club, person, role, browser, at }: {
  /** One of the pages above. */
  page: string;
  /** The rest of the page works. */
  part: boolean;
  /** Null when its name could not be read. */
  club: string | null;
  person: string;
  role: UserRole;
  /** As `browserName` writes it: "Chrome 143, Windows". */
  browser: string;
  at: Date;
}): string {
  return lines(
    `${part ? '⚠️ <b>Не работает часть страницы' : '🚨 <b>Не открылась страница'} «${escapeTelegramHtml(PAGE_NAMES[page])}»</b>`,
    club && `🏠 ${typedName(club)}`,
    `👤 ${typedName(person)} · ${ROLE_LABELS[role]}`,
    `💻 ${browser.replace(/^Other/, 'Другой браузер').replace(/Other$/, 'другая система')}`,
    `🕒 ${formatClubDateTime(at, 'ru')}`,
  );
}

const describe = (error: unknown) => (error instanceof Error ? error.message : String((error as { message?: unknown } | null)?.message ?? 'unknown'));

export interface PageFailure {
  clubId: string;
  page: string;
  part: boolean;
  /** Whose browser it was, and their role in the club. */
  user: User;
  role: UserRole;
  browser: string;
  at: Date;
}

/**
 * Sends the message with the service client. Best effort: what fails is logged,
 * never thrown. The day's one message is claimed before it is sent and given
 * back only when Telegram certainly posted it to nobody, for a later failure
 * of the page to try again.
 */
export async function tellOwnersPageFailed(db: SupabaseClient, { clubId, page, part, user, role, browser, at }: PageFailure, deadlineAt: number): Promise<void> {
  const botToken = process.env.TELEGRAM_PAYMENTS_BOT_TOKEN;
  if (!botToken) return;
  try {
    const owners = await fetchPageFailureTelegramIds(db, clubId);
    if (owners.length === 0) return;
    const [startHour, club, person] = await Promise.all([
      fetchClubBusinessDayStartHour(db, clubId), branchLabel(clubId, '[telegram/page-failure]'), actorName(db, user),
    ]);
    const text = pageFailureText({ page, part, club, person, role, browser, at });

    const notice = { p_club_id: clubId, p_page: page, p_part: part, p_date: serverTodayIso(at, startHour) };
    const { data: claimed, error } = await db.rpc('claim_page_failure_notice', notice);
    if (error) throw error;
    if (claimed !== true) return;

    const perhapsTold = await Promise.all(owners.map(async (telegramUserId) => {
      try {
        await sendTelegramMessage({ botToken, chatId: String(telegramUserId), text, parseMode: 'HTML', maxAttempts: 2, timeoutMs: 5_000, deadlineAt });
        return true;
      } catch (sendError) {
        // Its messages never contain the token.
        console.error('[telegram/page-failure] owner not told', { clubId, page, error: describe(sendError) });
        return !(sendError instanceof TelegramSendError) || sendError.requiresManualReview;
      }
    }));
    if (perhapsTold.includes(true)) return;
    const { error: releaseError } = await db.rpc('release_page_failure_notice', notice);
    if (releaseError) throw releaseError;
  } catch (error) {
    console.error('[telegram/page-failure] not delivered', { clubId, page, error: describe(error) });
  }
}

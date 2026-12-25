import type { NextRequest } from 'next/server';
import { cronAuthorizationStatus } from '@/lib/cronAuth';
import { createServiceClient } from '@/lib/supabase/service';
import { serverTodayIso } from '@/lib/utils';
import {
  isTelegramReportTargetKey,
  TELEGRAM_REPORT_TARGET_ENV,
  type TelegramReportTargetKey,
} from '@/lib/telegram/clubChat';
import {
  buildDailyFinanceTelegramReport,
  getClubBusinessDayStartHour,
  isIsoDate,
  isTelegramImageRejection,
  shouldRetryUnansweredUpload,
  previousClubBusinessDateIso,
  sendTelegramMessage,
  sendTelegramPhoto,
  sendTelegramPhotoAlbum,
  TelegramSendError,
  type TelegramSendAttempt,
  type TelegramSendResult,
} from '@/lib/telegram/sendDailyFinanceReport';
import {
  loadAwaitingReviewDigestPhoto,
  loadReviewDigestPhotoForReport,
  type ReviewDigestPhoto,
} from '@/lib/googleBusiness/reviewDigestPhoto';
import { deliverActivityNotices, expireActivityNotices } from '@/lib/telegram/activityDelivery';
import { deliverPaymentDayMessages, expirePaymentDayMessages, queueLatePaymentDays } from '@/lib/telegram/paymentDayDelivery';
import { sendOwnerBotMorningMessages } from '@/lib/telegram/ownerBot/morning';
import {
  closedBusinessDates,
  scheduledReportCandidates,
  settledScheduledDates,
} from '@/lib/telegram/reportSchedule';
import {
  completeReviewDigest,
  recordReviewDigestResend,
  releaseOlderAwaitingReviewDigests,
} from '@/lib/googleBusiness/reviewDigestRows';
import {
  beginReportDispatch,
  claimReportDelivery,
  completeReportDelivery,
  describeUnknownError,
  resolveDeliveryKey,
  retryReportBuild,
  type ReportDeliveryClaim,
} from '@/lib/telegram/reportDelivery';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const fetchCache = 'force-no-store';
export const runtime = 'nodejs';
export const maxDuration = 60;

// Stop starting new build/Telegram attempts once less than this much of
// maxDuration remains, leaving time to record the outcome in the ledger.
const FINALIZE_RESERVE_MS = 15_000;
// A scheduled delivery is only started (claimed) with at least this much time
// left before the deadline, so a claim is never left half done; otherwise the
// next hourly run takes it.
const DELIVERY_START_RESERVE_MS = 20_000;
// Activity notices a page's call left pending go out after the report, one
// round this size per club, so the report never competes with them for the
// group's Telegram rate limit or this run's time. The rest waits for the
// next page call or the next night.
const ACTIVITY_NOTICE_BATCH = 10;

function jsonNoStore(body: unknown, init?: ResponseInit) {
  const headers = new Headers(init?.headers);
  headers.set('cache-control', 'no-store, no-cache, max-age=0, must-revalidate');
  headers.set('pragma', 'no-cache');
  headers.set('expires', '0');

  return Response.json(body, {
    ...init,
    headers,
  });
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

interface TelegramReportTarget {
  key: TelegramReportTargetKey;
  chatId: string;
  clubId: string;
}

function getTelegramReportTargets(): TelegramReportTarget[] {
  const targets = TELEGRAM_REPORT_TARGET_ENV.flatMap(({ key, chatEnvName, clubEnvName }) => {
    const chatId = process.env[chatEnvName];
    const clubId = process.env[clubEnvName];

    if (!chatId && !clubId) return [];
    if (!chatId || !clubId) {
      throw new Error(`Missing ${chatEnvName} or ${clubEnvName}`);
    }
    return [{ key, chatId, clubId }];
  });

  if (targets.length === 0) {
    throw new Error('No Telegram report targets configured');
  }

  return targets;
}

function filterTargets(
  targets: TelegramReportTarget[],
  targetKey: string | null,
): TelegramReportTarget[] {
  if (!targetKey) return targets;

  if (!isTelegramReportTargetKey(targetKey)) {
    throw new Error('target must be pixel or main');
  }

  const selectedTarget = targets.find((target) => target.key === targetKey);
  if (!selectedTarget) {
    throw new Error(`Target ${targetKey} is not configured`);
  }

  return [selectedTarget];
}

function logDeliveryEvent(
  level: 'info' | 'warn' | 'error',
  event: string,
  fields: Record<string, unknown>,
) {
  const entry = JSON.stringify({
    event,
    timestamp: new Date().toISOString(),
    ...fields,
  });

  if (level === 'error') console.error(entry);
  else if (level === 'warn') console.warn(entry);
  else console.info(entry);
}

function failurePayload(stage: string, error: unknown) {
  return {
    stage,
    message: describeUnknownError(error).slice(0, 1_000),
  };
}

async function finalizeClaim(
  supabase: ReturnType<typeof createServiceClient>,
  claim: Extract<ReportDeliveryClaim, { outcome: 'claimed' }>,
  input: {
    outcome: 'sent' | 'failed' | 'manual_review';
    telegramAttemptCount: number;
    attemptHistory: Array<Record<string, unknown>>;
    telegramResult?: Record<string, unknown> | null;
    error?: Record<string, unknown> | null;
    retryNotBefore?: string | null;
  },
) {
  await retryReportBuild(
    () => completeReportDelivery(supabase, {
      deliveryId: claim.deliveryId,
      claimToken: claim.claimToken,
      ...input,
    }),
    { attempts: 3, delayMs: 200 },
  );
}

export async function GET(request: NextRequest) {
  const authorizationStatus = cronAuthorizationStatus(request);

  if (authorizationStatus === 'invalid_configuration') {
    logDeliveryEvent('error', 'telegram_report_cron_auth_misconfigured', {
      cronSecretPresent: Boolean(process.env.CRON_SECRET),
      cronSecretLength: process.env.CRON_SECRET?.length ?? 0,
    });
    return jsonNoStore(
      { ok: false, error: 'CRON_SECRET must be a header-safe random string of at least 16 characters' },
      { status: 500 },
    );
  }

  if (authorizationStatus === 'unauthorized') {
    const authorization = request.headers.get('authorization');
    logDeliveryEvent('error', 'telegram_report_cron_auth_failed', {
      authorizationPresent: Boolean(authorization),
      bearerTokenLength: authorization?.startsWith('Bearer ')
        ? authorization.length - 'Bearer '.length
        : null,
      userAgent: request.headers.get('user-agent'),
    });
    return new Response('Unauthorized', {
      status: 401,
      headers: {
        'cache-control': 'no-store, no-cache, max-age=0, must-revalidate',
      },
    });
  }

  try {
    const requestStartedAt = Date.now();
    const deadlineAt = requestStartedAt + maxDuration * 1_000 - FINALIZE_RESERVE_MS;
    const requestedDate = request.nextUrl.searchParams.get('date');
    const dryRun = request.nextUrl.searchParams.get('dryRun') === '1';
    const targetKey = request.nextUrl.searchParams.get('target');
    const force = request.nextUrl.searchParams.get('force');
    const requestId = request.nextUrl.searchParams.get('requestId');

    if (requestedDate !== null && !isIsoDate(requestedDate)) {
      return jsonNoStore({ ok: false, error: 'date must be YYYY-MM-DD' }, { status: 400 });
    }

    let deliveryKey: string;
    try {
      deliveryKey = resolveDeliveryKey({
        force,
        requestId,
        requestedDate,
        targetKey,
        dryRun,
      });
    } catch (error) {
      return jsonNoStore({ ok: false, error: describeUnknownError(error) }, { status: 400 });
    }

    const targets = filterTargets(getTelegramReportTargets(), targetKey);
    const supabase = createServiceClient();

    // Each club has its own business day. Without a date, report that club's
    // last closed business day. A scheduled (non-forced) send for an explicit
    // date must also be for a closed day: a still-open day would burn the
    // one-per-day `scheduled` ledger slot on a partial report.
    // The cron runs hourly. A scheduled run without a date takes the newest
    // business date whose report is due (primary) and the ones before it
    // (catch-up, `scheduledReportCandidates`); a date is only delivered once
    // the admin has saved its daily cash.
    const now = new Date(requestStartedAt);
    const scheduledDelivery = !dryRun && force !== '1';
    const resolvedTargets = await Promise.all(targets.map(async (target) => {
      if (requestedDate !== null && !scheduledDelivery) {
        return {
          target,
          businessDate: requestedDate,
          catchUpDates: [] as string[],
          currentBusinessDate: null,
          lastClosedBusinessDate: null,
        };
      }
      try {
        const startHour = await retryReportBuild(
          () => getClubBusinessDayStartHour(supabase, target.clubId),
          { attempts: 3, delayMs: 200, deadlineAt },
        );
        const lastClosedBusinessDate = previousClubBusinessDateIso(now, startHour);
        const candidates = requestedDate === null && scheduledDelivery
          ? scheduledReportCandidates(now, startHour)
          : null;
        return {
          target,
          businessDate: requestedDate
            ?? (candidates ? candidates[candidates.length - 1] ?? null : lastClosedBusinessDate),
          catchUpDates: candidates ? candidates.slice(0, -1) : [],
          currentBusinessDate: serverTodayIso(now, startHour),
          lastClosedBusinessDate,
        };
      } catch (error) {
        return { target, businessDate: requestedDate, error };
      }
    }));

    const openDay = requestedDate === null ? undefined : resolvedTargets.find((resolved) =>
      typeof resolved.currentBusinessDate === 'string'
      && requestedDate >= resolved.currentBusinessDate);
    if (openDay) {
      return jsonNoStore({
        ok: false,
        error: `date must be before ${openDay.target.key}'s current business date `
          + `${openDay.currentBusinessDate}; use dryRun=1 to preview an open day`,
      }, { status: 400 });
    }

    const resolvedDates = new Set(resolvedTargets.map((resolved) => resolved.businessDate));
    const responseBusinessDate = requestedDate
      ?? (resolvedDates.size === 1 ? [...resolvedDates][0] : null);

    const businessDateFailure = (resolved: (typeof resolvedTargets)[number]) => {
      const failure = failurePayload('business_date', 'error' in resolved ? resolved.error : null);
      logDeliveryEvent('error', 'telegram_report_business_date_failed', {
        target: resolved.target.key,
        error: failure.message,
      });
      return {
        ok: false,
        target: resolved.target.key,
        businessDate: resolved.businessDate,
        ...failure,
      };
    };

    const buildReport = (target: TelegramReportTarget, businessDate: string) => retryReportBuild(
      () => buildDailyFinanceTelegramReport(supabase, {
        businessDate,
        chatId: target.chatId,
        clubId: target.clubId,
        now,
      }),
      { deadlineAt },
    );

    if (dryRun) {
      const reports = await Promise.all(resolvedTargets.map(async (resolved) => {
        if ('error' in resolved || resolved.businessDate === null) {
          return businessDateFailure(resolved);
        }
        const { target, businessDate } = resolved;

        try {
          const report = await buildReport(target, businessDate);
          return {
            ok: true,
            target: target.key,
            businessDate: report.businessDate,
            message: report.message,
            caption: report.caption,
            image: {
              format: report.imagePng ? 'png' : 'text-fallback',
              fileName: report.imagePng ? report.imageFileName : null,
              bytes: report.imagePng?.byteLength ?? 0,
            },
            monthImage: report.monthImage
              ? { fileName: report.monthImage.fileName, bytes: report.monthImage.png.byteLength }
              : null,
            forecastImage: report.forecastImage
              ? { fileName: report.forecastImage.fileName, bytes: report.forecastImage.png.byteLength }
              : null,
            writeOffsImage: report.adjustmentsImage
              ? { fileName: report.adjustmentsImage.fileName, bytes: report.adjustmentsImage.png.byteLength, caption: report.adjustmentsImage.caption }
              : null,
          };
        } catch (error) {
          return {
            ok: false,
            target: target.key,
            businessDate,
            error: describeUnknownError(error),
          };
        }
      }));
      const hasFailure = reports.some((report) => !report.ok);

      return jsonNoStore({
        ok: !hasFailure,
        dryRun: true,
        businessDate: responseBusinessDate,
        reports,
      }, { status: hasFailure ? 500 : 200 });
    }

    const botToken = requireEnv('TELEGRAM_BOT_TOKEN');
    // The owner bot's morning message for a club whose scheduled report is
    // delivered (docs/runbooks/owner-money-bot.md). Once per club, date and
    // owner, recorded in the database, so the hourly runs complete a missed
    // one and never send it twice. It never throws and never fails the report;
    // a forced resend, a catch-up, or a run for any day but the one that earns
    // it does not send it.
    const sendOwnerMessages = async (
      clubId: string,
      businessDate: string,
      ownerBotDate: string | null | undefined,
    ) => {
      // Only for the day the morning report covers (a scheduled run's primary
      // date): an older date (?date=… or a catch-up) must not give owners live
      // buttons for that day.
      if (!scheduledDelivery || !ownerBotDate || businessDate !== ownerBotDate) return null;
      try {
        const sent = await sendOwnerBotMorningMessages(supabase, { clubId, businessDate, now, deadlineAt });
        return sent.skipped ? null : { sent: sent.sent, alreadySent: sent.alreadySent, failed: sent.failed };
      } catch (error) {
        logDeliveryEvent('error', 'owner_bot_morning_failed', { businessDate, clubId, error: describeUnknownError(error) });
        return null;
      }
    };
    // One scheduled or forced delivery of one business date to one target:
    // claim, build, dispatch, send, finalize, then the owner bot.
    // `ownerBotDate` is the date whose delivery earns the owner bot's morning
    // message; `carriesReviewDigest` lets a scheduled delivery take the waiting
    // AI bot image (a catch-up never does).
    const deliver = async (
      target: TelegramReportTarget,
      businessDate: string,
      { ownerBotDate, carriesReviewDigest }: {
        ownerBotDate: string | null | undefined;
        carriesReviewDigest: boolean;
      },
    ) => {
      let claim: ReportDeliveryClaim;
      let claimAttempts = 0;

      try {
        claim = await retryReportBuild(
          () => {
            claimAttempts += 1;
            return claimReportDelivery(supabase, {
              businessDate,
              targetKey: target.key,
              clubId: target.clubId,
              chatId: target.chatId,
              deliveryKey,
            });
          },
          { attempts: 3, delayMs: 250, deadlineAt },
        );
      } catch (error) {
        const failure = failurePayload('claim', error);
        logDeliveryEvent('error', 'telegram_report_delivery_claim_failed', {
          businessDate,
          target: target.key,
          deliveryKey,
          error: failure.message,
        });
        return { ok: false, target: target.key, businessDate, ...failure };
      }

      if (claim.outcome === 'already_sent') {
        logDeliveryEvent('info', 'telegram_report_delivery_skipped', {
          businessDate,
          target: target.key,
          deliveryId: claim.deliveryId,
          reason: 'already_sent',
        });
        const ownerBotMessages = await sendOwnerMessages(target.clubId, businessDate, ownerBotDate);
        return {
          ok: true,
          target: target.key,
          businessDate,
          deliveryId: claim.deliveryId,
          status: 'already_sent',
          format: claim.telegramResult.deliveryType === 'photo'
            || claim.telegramResult.deliveryType === 'text'
            ? claim.telegramResult.deliveryType
            : null,
          skipped: true,
          sentAt: claim.sentAt,
          telegram: claim.telegramResult,
          ownerBotMessages,
        };
      }

      if (claim.outcome === 'in_progress' && claimAttempts > 1) {
        // An earlier claim attempt errored, so it may have committed with its
        // response lost: this invocation could own the lease it now sees as
        // in progress. Nothing was sent; report a failure so the run is not
        // mistaken for a success, and let the lease expire for recovery.
        logDeliveryEvent('warn', 'telegram_report_delivery_claim_ambiguous', {
          businessDate,
          target: target.key,
          deliveryId: claim.deliveryId,
          claimAttempts,
          claimExpiresAt: claim.claimExpiresAt,
        });
        return {
          ok: false,
          target: target.key,
          businessDate,
          deliveryId: claim.deliveryId,
          status: 'in_progress',
          stage: 'claim',
          message: 'Delivery claim was retried and is now in progress; its owner is unknown',
          claimExpiresAt: claim.claimExpiresAt,
        };
      }

      if (claim.outcome === 'in_progress') {
        logDeliveryEvent('info', 'telegram_report_delivery_skipped', {
          businessDate,
          target: target.key,
          deliveryId: claim.deliveryId,
          reason: 'in_progress',
          claimExpiresAt: claim.claimExpiresAt,
        });
        return {
          ok: true,
          target: target.key,
          businessDate,
          deliveryId: claim.deliveryId,
          status: 'in_progress',
          skipped: true,
          claimExpiresAt: claim.claimExpiresAt,
        };
      }

      if (claim.outcome === 'retry_deferred') {
        logDeliveryEvent('info', 'telegram_report_delivery_skipped', {
          businessDate,
          target: target.key,
          deliveryId: claim.deliveryId,
          reason: 'retry_deferred',
          retryNotBefore: claim.retryNotBefore,
        });
        return {
          ok: true,
          target: target.key,
          businessDate,
          deliveryId: claim.deliveryId,
          status: 'retry_deferred',
          skipped: true,
          retryNotBefore: claim.retryNotBefore,
        };
      }

      if (claim.outcome === 'manual_review') {
        logDeliveryEvent('error', 'telegram_report_delivery_manual_review', {
          businessDate,
          target: target.key,
          deliveryId: claim.deliveryId,
          dispatchStartedAt: claim.dispatchStartedAt,
          error: claim.lastError,
        });
        return {
          ok: false,
          target: target.key,
          businessDate,
          deliveryId: claim.deliveryId,
          status: 'manual_review',
          stage: 'manual_review',
          dispatchStartedAt: claim.dispatchStartedAt,
          error: claim.lastError,
        };
      }

      logDeliveryEvent('info', 'telegram_report_delivery_claimed', {
        businessDate,
        target: target.key,
        deliveryId: claim.deliveryId,
        claimCount: claim.claimCount,
      });

      let report;
      try {
        report = await buildReport(target, businessDate);
      } catch (error) {
        const failure = failurePayload('build', error);
        const attemptHistory = [{
          stage: 'build',
          outcome: 'failed',
          timestamp: new Date().toISOString(),
          error: failure.message,
        }];
        let ledgerFinalized = true;

        try {
          await finalizeClaim(supabase, claim, {
            outcome: 'failed',
            telegramAttemptCount: 0,
            attemptHistory,
            error: failure,
          });
        } catch (finalizeError) {
          ledgerFinalized = false;
          logDeliveryEvent('error', 'telegram_report_delivery_finalize_failed', {
            businessDate,
            target: target.key,
            deliveryId: claim.deliveryId,
            error: describeUnknownError(finalizeError),
          });
        }

        logDeliveryEvent('error', 'telegram_report_delivery_failed', {
          businessDate,
          target: target.key,
          deliveryId: claim.deliveryId,
          stage: 'build',
          error: failure.message,
          ledgerFinalized,
        });
        return {
          ok: false,
          target: target.key,
          businessDate,
          deliveryId: claim.deliveryId,
          ledgerFinalized,
          ...failure,
        };
      }

      try {
        await retryReportBuild(
          () => beginReportDispatch(supabase, {
            deliveryId: claim.deliveryId,
            claimToken: claim.claimToken,
          }),
          { attempts: 3, delayMs: 200 },
        );
        logDeliveryEvent('info', 'telegram_report_dispatch_started', {
          businessDate,
          target: target.key,
          deliveryId: claim.deliveryId,
        });
      } catch (error) {
        const failure = failurePayload('begin_dispatch', error);
        logDeliveryEvent('error', 'telegram_report_dispatch_start_failed', {
          businessDate,
          target: target.key,
          deliveryId: claim.deliveryId,
          error: failure.message,
        });
        return {
          ok: false,
          target: target.key,
          businessDate,
          deliveryId: claim.deliveryId,
          ledgerStateUnknown: true,
          ...failure,
        };
      }

      // The Google Maps "AI bot" image the morning review run left for this
      // report (migration 173). A forced resend carries only the digest of its
      // own report (dated that report's scheduled run day), waiting or already
      // sent; a waiting digest of another date is left for its own report.
      // Best-effort: the report never waits on it.
      let reviewDigest: ReviewDigestPhoto | null = null;
      let reviewDigestResent = false;
      try {
        if (force === '1') {
          const startHour = await getClubBusinessDayStartHour(supabase, target.clubId);
          const dated = await loadReviewDigestPhotoForReport(supabase, target.clubId, businessDate, startHour);
          reviewDigest = dated;
          reviewDigestResent = dated !== null && !dated.awaitingReport;
        } else if (carriesReviewDigest) {
          reviewDigest = await loadAwaitingReviewDigestPhoto(supabase, target.clubId);
        }
      } catch (error) {
        logDeliveryEvent('error', 'telegram_report_review_digest_failed', {
          businessDate,
          target: target.key,
          deliveryId: claim.deliveryId,
          stage: 'load',
          error: describeUnknownError(error),
        });
      }

      try {
        // The day image, the month image, the forecast image, the
        // write-offs/corrections image and the AI bot image go out together as
        // one album whenever there is more than the day image.
        const albumPhotos = report.imagePng
          ? [
              { png: report.imagePng, fileName: report.imageFileName },
              ...(report.monthImage ? [{ png: report.monthImage.png, fileName: report.monthImage.fileName }] : []),
              ...(report.forecastImage ? [{ png: report.forecastImage.png, fileName: report.forecastImage.fileName }] : []),
              ...(report.adjustmentsImage ? [{ png: report.adjustmentsImage.png, fileName: report.adjustmentsImage.fileName }] : []),
              ...(reviewDigest ? [{ png: reviewDigest.png, fileName: reviewDigest.fileName }] : []),
            ]
          : [];
        const wantsAlbum = albumPhotos.length >= 2;
        const albumCaption = reviewDigest ? report.captionWith(reviewDigest.reportLine) : report.caption;
        const sendImages = () => wantsAlbum
          ? sendTelegramPhotoAlbum({
              botToken,
              chatId: report.chatId,
              photos: albumPhotos,
              caption: albumCaption,
              deadlineAt,
            })
          : sendTelegramPhoto({
              botToken,
              chatId: report.chatId,
              imagePng: report.imagePng!,
              imageFileName: report.imageFileName,
              caption: report.caption,
              deadlineAt,
            });
        const sendText = () => sendTelegramMessage({
          botToken,
          chatId: report.chatId,
          text: report.message,
          deadlineAt,
        });
        // Telegram sometimes refuses to process an uploaded image
        // (IMAGE_PROCESS_FAILED). That rejection posts nothing, so the images
        // are tried once more and then the same report goes out as text
        // rather than the club getting no report that day.
        let deliveryType: 'photo' | 'text' = report.imagePng ? 'photo' : 'text';
        let rejectedAttempts: TelegramSendAttempt[] = [];
        let telegram: TelegramSendResult;
        if (!report.imagePng) {
          telegram = await sendText();
        } else {
          try {
            telegram = await sendImages();
          } catch (error) {
            if (!isTelegramImageRejection(error)) throw error;
            rejectedAttempts = error.attempts;
            logDeliveryEvent('error', 'telegram_report_image_rejected', {
              businessDate,
              target: target.key,
              deliveryId: claim.deliveryId,
              error: error.message,
            });
            try {
              telegram = await sendImages();
            } catch (retryError) {
              if (!isTelegramImageRejection(retryError)) {
                if (retryError instanceof TelegramSendError) {
                  throw new TelegramSendError(retryError.message, [...rejectedAttempts, ...retryError.attempts], retryError.retryable, retryError.requiresManualReview);
                }
                throw retryError;
              }
              rejectedAttempts = [...rejectedAttempts, ...retryError.attempts];
              deliveryType = 'text';
              try {
                telegram = await sendText();
              } catch (textError) {
                if (textError instanceof TelegramSendError) {
                  throw new TelegramSendError(textError.message, [...rejectedAttempts, ...textError.attempts], textError.retryable, textError.requiresManualReview);
                }
                throw textError;
              }
            }
          }
          telegram = { ...telegram, attempts: [...rejectedAttempts, ...telegram.attempts] };
        }
        const album = wantsAlbum && deliveryType === 'photo';
        const telegramResult = {
          deliveryType,
          ...(album ? { photoCount: albumPhotos.length } : {}),
          messageId: telegram.result.message_id,
          chatId: telegram.result.chat.id,
          chatTitle: telegram.result.chat.title ?? null,
          chatType: telegram.result.chat.type,
          telegramDate: telegram.result.date,
        };

        try {
          await finalizeClaim(supabase, claim, {
            outcome: 'sent',
            telegramAttemptCount: telegram.attempts.length,
            attemptHistory: telegram.attempts,
            telegramResult,
          });
        } catch (error) {
          const failure = failurePayload('finalize', error);
          logDeliveryEvent('error', 'telegram_report_delivery_finalize_failed', {
            businessDate,
            target: target.key,
            deliveryId: claim.deliveryId,
            error: failure.message,
          });
          return {
            ok: false,
            target: target.key,
            businessDate,
            deliveryId: claim.deliveryId,
            telegramDelivered: true,
            ...failure,
          };
        }

        logDeliveryEvent('info', 'telegram_report_delivery_sent', {
          businessDate,
          target: target.key,
          deliveryId: claim.deliveryId,
          messageId: telegram.result.message_id,
          attempts: telegram.attempts.length,
        });

        // When the report itself fell back to text, the write-offs image
        // follows it once; a failure is logged and never fails the report.
        let writeOffsImageSent = album && Boolean(report.adjustmentsImage);
        if (report.adjustmentsImage && !album) {
          try {
            await sendTelegramPhoto({
              botToken,
              chatId: String(telegram.result.chat.id),
              imagePng: report.adjustmentsImage.png,
              imageFileName: report.adjustmentsImage.fileName,
              caption: report.adjustmentsImage.caption,
              maxAttempts: 1,
              deadlineAt,
            });
            writeOffsImageSent = true;
          } catch (error) {
            logDeliveryEvent('error', 'telegram_report_write_offs_image_failed', {
              businessDate,
              target: target.key,
              deliveryId: claim.deliveryId,
              error: describeUnknownError(error),
            });
          }
        }
        // The AI bot image rode in the album; after a text-only report it
        // follows on its own. Either way the digest stops waiting. A resent
        // digest only moves to the new message; a failed resend is logged and
        // leaves the earlier send's record alone.
        let reviewDigestSent = false;
        if (reviewDigest) {
          let digestResult: { messageId: number | null } | { error: string } = { messageId: telegram.result.message_id };
          if (!album) {
            try {
              const sent = await sendTelegramPhoto({
                botToken,
                chatId: String(telegram.result.chat.id),
                imagePng: reviewDigest.png,
                imageFileName: reviewDigest.fileName,
                caption: reviewDigest.caption,
                maxAttempts: 1,
                deadlineAt,
              });
              digestResult = { messageId: sent.result.message_id };
            } catch (error) {
              digestResult = { error: describeUnknownError(error).slice(0, 500) };
            }
          }
          reviewDigestSent = !('error' in digestResult);
          try {
            if (!reviewDigestResent) {
              await completeReviewDigest(supabase, target.clubId, reviewDigest.digestDate, digestResult);
              // Only the newest waiting digest rides; an older one still
              // waiting is stale and must never ride a later report.
              await releaseOlderAwaitingReviewDigests(supabase, target.clubId, reviewDigest.digestDate);
            } else if ('error' in digestResult) {
              logDeliveryEvent('error', 'telegram_report_review_digest_failed', {
                businessDate,
                target: target.key,
                deliveryId: claim.deliveryId,
                stage: 'resend',
                error: digestResult.error,
              });
            } else {
              await recordReviewDigestResend(supabase, target.clubId, reviewDigest.digestDate, digestResult.messageId);
            }
          } catch (error) {
            logDeliveryEvent('error', 'telegram_report_review_digest_failed', {
              businessDate,
              target: target.key,
              deliveryId: claim.deliveryId,
              stage: 'record',
              error: describeUnknownError(error),
            });
          }
        }
        const ownerBotMessages = await sendOwnerMessages(target.clubId, businessDate, ownerBotDate);
        return {
          ok: true,
          target: target.key,
          businessDate: report.businessDate,
          deliveryId: claim.deliveryId,
          status: 'sent',
          format: deliveryType,
          messageId: telegram.result.message_id,
          telegramChatId: telegram.result.chat.id,
          telegramChatTitle: telegram.result.chat.title ?? null,
          telegramChatType: telegram.result.chat.type,
          telegramDate: telegram.result.date,
          attempts: telegram.attempts.length,
          writeOffsImageSent,
          reviewDigestSent,
          ownerBotMessages,
        };
      } catch (error) {
        const telegramAttempts = error instanceof TelegramSendError ? error.attempts : [];
        // An upload Telegram never answered on a scheduled report's first
        // claim is left for the next hourly run (a rare duplicate over a
        // missing report); every other unknown outcome waits for a person.
        const retryUnanswered = shouldRetryUnansweredUpload(error, {
          deliveryKey,
          claimCount: claim.claimCount,
        });
        const requiresManualReview = !retryUnanswered
          && (!(error instanceof TelegramSendError) || error.requiresManualReview);
        const retryNotBefore = !requiresManualReview
          && error instanceof TelegramSendError
          && error.retryAfterSeconds !== null
          ? new Date(Date.now() + error.retryAfterSeconds * 1_000).toISOString()
          : null;
        const failure = {
          ...failurePayload('telegram', error),
          retryable: retryUnanswered || (error instanceof TelegramSendError ? error.retryable : true),
          requiresManualReview,
        };
        let ledgerFinalized = true;

        try {
          await finalizeClaim(supabase, claim, {
            outcome: requiresManualReview ? 'manual_review' : 'failed',
            telegramAttemptCount: telegramAttempts.length,
            attemptHistory: telegramAttempts,
            error: failure,
            retryNotBefore,
          });
        } catch (finalizeError) {
          ledgerFinalized = false;
          logDeliveryEvent('error', 'telegram_report_delivery_finalize_failed', {
            businessDate,
            target: target.key,
            deliveryId: claim.deliveryId,
            error: describeUnknownError(finalizeError),
          });
        }

        logDeliveryEvent('error', 'telegram_report_delivery_failed', {
          businessDate,
          target: target.key,
          deliveryId: claim.deliveryId,
          stage: 'telegram',
          attempts: telegramAttempts.length,
          error: failure.message,
          ledgerFinalized,
        });
        return {
          ok: false,
          target: target.key,
          businessDate,
          deliveryId: claim.deliveryId,
          attempts: telegramAttempts.length,
          ledgerFinalized,
          status: requiresManualReview ? 'manual_review' : 'failed',
          retryNotBefore,
          ...failure,
        };
      }
    };

    // A scheduled date whose daily cash is not saved yet is held: nothing is
    // claimed, built or sent, and a later hourly run sends it once it is.
    const waitingForDayClose = (target: TelegramReportTarget, businessDate: string) => {
      logDeliveryEvent('info', 'telegram_report_delivery_skipped', {
        businessDate,
        target: target.key,
        reason: 'day_not_closed',
      });
      return {
        ok: true,
        target: target.key,
        businessDate,
        status: 'waiting_day_close',
        skipped: true,
      };
    };

    // Too little of the run is left to start a delivery safely: nothing is
    // claimed, and the next hourly run sends it.
    const deferredNoTime = (target: TelegramReportTarget, businessDate: string) => {
      logDeliveryEvent('warn', 'telegram_report_delivery_skipped', {
        businessDate,
        target: target.key,
        reason: 'deferred_no_time',
        msLeft: deadlineAt - Date.now(),
      });
      return {
        ok: true,
        target: target.key,
        businessDate,
        status: 'deferred_no_time',
        skipped: true,
      };
    };
    const hasTimeToDeliver = () => deadlineAt - Date.now() >= DELIVERY_START_RESERVE_MS;

    type TargetResult =
      | Awaited<ReturnType<typeof deliver>>
      | ReturnType<typeof waitingForDayClose>
      | ReturnType<typeof deferredNoTime>
      | ReturnType<typeof businessDateFailure>;

    const deliverTarget = async (resolved: (typeof resolvedTargets)[number]): Promise<TargetResult[]> => {
      if ('error' in resolved) return [businessDateFailure(resolved)];
      const { target, businessDate, catchUpDates, lastClosedBusinessDate } = resolved;
      // Nothing is due yet for this club.
      if (businessDate === null) return [];
      if (!scheduledDelivery) {
        return [await deliver(target, businessDate, {
          ownerBotDate: lastClosedBusinessDate,
          carriesReviewDigest: true,
        })];
      }

      let closed: Set<string>;
      let settled: Set<string>;
      try {
        [closed, settled] = await Promise.all([
          retryReportBuild(
            () => closedBusinessDates(supabase, target.clubId, [...catchUpDates, businessDate]),
            { attempts: 3, delayMs: 200, deadlineAt },
          ),
          retryReportBuild(
            () => settledScheduledDates(supabase, target.key, target.clubId, catchUpDates),
            { attempts: 3, delayMs: 200, deadlineAt },
          ),
        ]);
      } catch (error) {
        // Fail closed: send nothing for this target; the next hour retries.
        const failure = failurePayload('day_closed', error);
        logDeliveryEvent('error', 'telegram_report_day_closed_check_failed', {
          businessDate,
          target: target.key,
          error: failure.message,
        });
        return [{ ok: false, target: target.key, businessDate, ...failure }];
      }

      // The primary date first: the day's report, with the waiting AI bot
      // image and the owner bot's morning message. Without a date that is the
      // run's primary date itself; a scheduled run for an explicit date only
      // earns the morning message when it is the club's last closed day.
      const delivered: TargetResult[] = [];
      if (!closed.has(businessDate)) {
        delivered.push(waitingForDayClose(target, businessDate));
      } else if (!hasTimeToDeliver()) {
        delivered.push(deferredNoTime(target, businessDate));
      } else {
        delivered.push(await deliver(target, businessDate, {
          ownerBotDate: requestedDate === null ? businessDate : lastClosedBusinessDate,
          carriesReviewDigest: true,
        }));
      }
      // Then catch-up dates, newest to oldest: only a closed day whose
      // scheduled report never went out, with no AI bot image and no morning
      // message. Left out of the results otherwise (also when time runs
      // short), so the hourly runs stay quiet.
      for (const catchUpDate of [...catchUpDates].reverse()) {
        if (!closed.has(catchUpDate) || settled.has(catchUpDate)) continue;
        if (!hasTimeToDeliver()) break;
        delivered.push(await deliver(target, catchUpDate, { ownerBotDate: null, carriesReviewDigest: false }));
      }
      return delivered;
    };

    const results = (await Promise.all(resolvedTargets.map(deliverTarget))).flat();
    // Safety net for activity notices (183), after every report is out: drop
    // what is too old for any club, then one small round per club. Every send
    // must end by the run's deadline; unsent rows go back to pending.
    // Best effort; it never throws.
    await expireActivityNotices(supabase);
    await Promise.all(targets.map((target) => deliverActivityNotices(supabase, target.clubId, {
      batchSize: ACTIVITY_NOTICE_BATCH,
      maxBatches: 1,
      deadlineAt,
    })));
    // The same net for the messages about a day's online payments (240), and
    // the only place that asks whether payments reached a saved day later.
    await expirePaymentDayMessages(supabase);
    await Promise.all(targets.map(async (target) => {
      await queueLatePaymentDays(supabase, target.clubId, now);
      await deliverPaymentDayMessages(supabase, target.clubId, { deadlineAt });
    }));

    const hasFailure = results.some((result) => !result.ok);
    // Catch-up deliveries can give one target several results; the top-level
    // date is then the one they share, or null.
    const resultDates = new Set(results.map((result) => result.businessDate));
    const batchBusinessDate = requestedDate
      ?? (results.length === 0 ? responseBusinessDate : resultDates.size === 1 ? [...resultDates][0] : null);
    const singleResult = results.length === 1 ? results[0] : null;
    const singleStatus = singleResult && 'status' in singleResult
      ? singleResult.status
      : hasFailure ? 'failed' : null;
    const singleFormat = singleResult && 'format' in singleResult
      && (singleResult.format === 'photo' || singleResult.format === 'text')
      ? singleResult.format
      : null;

    logDeliveryEvent(hasFailure ? 'error' : 'info', 'telegram_report_delivery_batch_completed', {
      businessDate: batchBusinessDate,
      force: force === '1',
      targets: results.map((result) => ({
        target: result.target,
        ok: result.ok,
        status: 'status' in result ? result.status : 'failed',
      })),
    });

    return jsonNoStore({
      ok: !hasFailure,
      businessDate: batchBusinessDate,
      forced: force === '1',
      status: singleStatus,
      format: singleFormat,
      sent: results,
    }, { status: hasFailure ? 500 : 200 });
  } catch (error) {
    logDeliveryEvent('error', 'telegram_report_delivery_request_failed', {
      error: describeUnknownError(error).slice(0, 1_000),
    });
    return jsonNoStore(
      {
        ok: false,
        error: describeUnknownError(error),
      },
      { status: 500 },
    );
  }
}

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  resolve(process.cwd(), 'migrations/041_supabase_daily_report_cron_and_delivery_audit.sql'),
  'utf8',
);
const adminDomainMigration = readFileSync(
  resolve(process.cwd(), 'migrations/110_daily_report_cron_admin_domain.sql'),
  'utf8',
);
const senderSource = readFileSync(
  resolve(process.cwd(), 'src/lib/telegram/sendDailyFinanceReport.ts'),
  'utf8',
);
const vercelConfig = JSON.parse(readFileSync(resolve(process.cwd(), 'vercel.json'), 'utf8'));

describe('daily finance image deployment configuration', () => {
  it('statically imports the renderer so Vercel traces sharp', () => {
    expect(senderSource).toMatch(
      /import \{ renderDailyFinanceReportPng, renderForecastReportPng, renderMonthlyFinanceReportPng, renderStockAdjustmentsReportPng \} from '\.\/dailyFinanceReportImage';/,
    );
    expect(senderSource).not.toMatch(/await import\('\.\/dailyFinanceReportImage'\)/);
  });

  // The last two send a bar delivery's image (258).
  it.each([
    'cron/daily-finance-report',
    'cron/daily-finance-report-retry-1',
    'cron/daily-finance-report-retry-2',
    'activity',
    'mcp',
  ])('bundles Linux libvips and application-owned Noto Sans files with the %s route', (route) => {
    expect(vercelConfig.functions[`src/app/api/${route}/route.ts`].includeFiles)
      .toBe('{node_modules/@img/sharp-libvips-linux-x64/**,src/assets/fonts/*.ttf}');
  });
});

describe('Supabase daily finance report cron', () => {
  it('runs at 08:00 Asia/Tashkent using the equivalent 03:00 UTC schedule', () => {
    const reschedule = readFileSync(
      resolve(process.cwd(), 'migrations/073_daily_report_cron_0800_tashkent.sql'),
      'utf8',
    );
    expect(reschedule).toContain("'game-club-daily-finance-report'");
    expect(reschedule).toContain("'0 3 * * *'");
    expect(reschedule).toContain('03:00 UTC is 08:00 in Asia/Tashkent');
    expect(reschedule).toContain("where jobname = 'game-club-daily-finance-report'");
    expect(reschedule).toContain('perform cron.unschedule(existing_job_id)');
  });

  it('runs hourly on the hour since migration 206, replacing the same named job', () => {
    const hourly = readFileSync(
      resolve(process.cwd(), 'migrations/206_daily_report_cron_hourly.sql'),
      'utf8',
    );
    expect(hourly).toContain("where jobname = 'game-club-daily-finance-report'");
    expect(hourly).toContain('perform cron.unschedule(existing_job_id)');
    expect(hourly).toMatch(
      /perform cron\.schedule\(\s*'game-club-daily-finance-report',\s*'0 \* \* \* \*',\s*'select public\.invoke_game_club_daily_finance_report\(\);'\s*\);/,
    );
    expect(hourly).not.toMatch(/^\s*(drop|truncate|delete|update|alter)\b/im);

    const restore = readFileSync(resolve(process.cwd(), 'scripts/restore-cron-jobs.sql'), 'utf8');
    expect(restore).toContain("'0 * * * *'");
    expect(restore).not.toContain("'0 3 * * *'");
  });

  it.each([
    ['041', migration],
    ['110', adminDomainMigration],
  ])('%s loads the Bearer secret from Vault', (_version, sql) => {
    expect(sql).toContain('from vault.decrypted_secrets');
    expect(sql).toContain("name = 'game_club_daily_report_cron_secret'");
    expect(sql).toContain("'Authorization', 'Bearer ' || cron_secret");
    expect(sql).not.toMatch(/CRON_SECRET\s*=/);
  });

  it('invokes production on the admin domain, not game-club-finance.vercel.app', () => {
    expect(adminDomainMigration).toContain(
      "url := 'https://admin.pixelgaming.uz/api/cron/daily-finance-report'",
    );
    expect(adminDomainMigration).not.toMatch(/url := '[^']*vercel\.app/);
    expect(adminDomainMigration).toMatch(
      /revoke all on function public\.invoke_game_club_daily_finance_report\(\)[\s\S]*from public, anon, authenticated;/,
    );
  });

  it('keeps invocation private and replaces the named job idempotently', () => {
    expect(migration).toMatch(
      /revoke all on function public\.invoke_game_club_daily_finance_report\(\)[\s\S]*from public, anon, authenticated;/,
    );
    expect(migration).toContain("where jobname = 'game-club-daily-finance-report'");
    expect(migration).toContain('perform cron.unschedule(existing_job_id)');
    expect(migration).toContain('perform cron.schedule(');
  });

  it('records message, chat, attempt, sent status, actual format, and errors', () => {
    expect(migration).toContain('attempted_at timestamptz');
    expect(migration).toContain('telegram_chat_id bigint');
    expect(migration).toContain('telegram_message_id bigint');
    expect(migration).toContain('delivery_format text');
    expect(migration).toContain("new.status = 'sent'");
    expect(migration).toContain("telegram_result ->> 'messageId'");
  });
});

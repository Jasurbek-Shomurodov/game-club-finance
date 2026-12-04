-- Run the daily Telegram finance report every hour on the hour instead of once
-- at 08:00 Asia/Tashkent (03:00 UTC, migration 073).
-- A business date's report is still first due at 08:00 Tashkent; the route now
-- holds a scheduled report until the day's daily cash is saved, and the hourly
-- runs send it once it is. Delivery stays once per business date and target
-- (the `scheduled` key of the delivery ledger), so the extra runs are skipped
-- as already sent.
-- The job still invokes public.invoke_game_club_daily_finance_report() from 041/110.
-- Non-destructive: only the named cron job is replaced; no table, policy or
-- function changes.
do $$
declare
  existing_job_id bigint;
begin
  for existing_job_id in
    select jobid
    from cron.job
    where jobname = 'game-club-daily-finance-report'
  loop
    perform cron.unschedule(existing_job_id);
  end loop;

  perform cron.schedule(
    'game-club-daily-finance-report',
    '0 * * * *',
    'select public.invoke_game_club_daily_finance_report();'
  );
end;
$$;

-- Terminal of both clubs, Square and Algoritm, comes from the approved photos of
-- the card terminal's reports from now on, and nobody types it
-- (docs/plans/terminal-report-photos.md, 3c; the rules and the bot are in since 265).
--
-- Each starts on its own business date of the moment this runs, or, when that day
-- is saved already, on the first later date that is not: a saved day keeps the
-- Terminal that was typed. A date that has a photo of the club that waits or is
-- approved, and was not taken back, is passed over too: it was read before the bot
-- left out the reports of typed days. Days before the start stay as they are.
--
-- One UPDATE of one settings column (clubs.terminal_reports_from) on two existing
-- rows, from null. No other row or column is changed, apart from the history row
-- that the clubs' audit trigger writes for each. It leaves a club that has a start
-- date already, so it does nothing when it runs again. It runs without a signed-in
-- user, which is what guard_terminal_reports_from (265) asks for.
set local lock_timeout = '5s';

update public.clubs
set terminal_reports_from = (
    select min(days.day)::date
    from (select public.club_business_date(clubs.id) as today) as club_day
    cross join lateral generate_series(
      club_day.today::timestamp,
      -- One day after the last saved one and the last such photo's is always free.
      greatest(
        club_day.today,
        (select max(entries.date) + 1 from public.daily_cash_entries entries where entries.club_id = clubs.id),
        (select max(photos.business_date) + 1 from public.terminal_report_photos photos
          where photos.club_id = clubs.id and photos.status in ('read', 'approved') and photos.withdrawn_at is null)
      )::timestamp,
      interval '1 day'
    ) as days(day)
    where not exists (
      select 1 from public.daily_cash_entries entries
      where entries.club_id = clubs.id and entries.date = days.day::date
    ) and not exists (
      select 1 from public.terminal_report_photos photos
      where photos.club_id = clubs.id and photos.business_date = days.day::date
        and photos.status in ('read', 'approved') and photos.withdrawn_at is null
    )
  )
where id in (
    '7a9c8427-9cf1-45d2-8df5-7f9ca9fdf305', -- Square
    '8390a015-5f28-4f78-a5a2-302dd61852a7'  -- Algoritm
  )
  and terminal_reports_from is null;

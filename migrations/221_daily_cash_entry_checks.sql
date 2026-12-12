-- Daily cash entries: no negative income and a comment of at most 300
-- characters (docs/plans/qa-2026-12-12-fixes.md, slice 3, QA 12 Dec 2026).
--
-- The page and PATCH /api/daily-cash already keep both rules, but a new entry
-- is a direct browser insert into daily_cash_entries (RLS), so a hand-made
-- request could store a negative income (which lowers every Game Club figure)
-- or an endless comment. The table now refuses both on every insert and
-- update.
--
-- NEW CHECK daily_cash_entries_amounts_check:
--   cash_income, terminal_income, card_income and playstation_income >= 0,
--   and comment null or at most 300 characters.
-- It is added NOT VALID, so adding it reads no existing row and can never
-- fail. It is then validated only when no existing row breaks it; if one
-- does, the constraint stays NOT VALID (still enforced for every new insert
-- and update) and the migration still succeeds. No row is changed or removed.
--
-- An entry whose four incomes are all zero stays allowed: it is how a day with
-- no Game Club income is closed so the Telegram report goes out (TG-R56).
--
-- Not destructive. Re-runnable: the constraint is added only when missing,
-- and validating an already valid constraint does nothing.

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.daily_cash_entries'::regclass
      and conname = 'daily_cash_entries_amounts_check'
  ) then
    alter table public.daily_cash_entries
      add constraint daily_cash_entries_amounts_check check (
        cash_income >= 0
        and terminal_income >= 0
        and card_income >= 0
        and playstation_income >= 0
        and (comment is null or char_length(comment) <= 300)
      ) not valid;
  end if;
end;
$$;

do $$
begin
  if exists (
    select 1 from public.daily_cash_entries
    where not (
      coalesce(cash_income, 0) >= 0
      and coalesce(terminal_income, 0) >= 0
      and coalesce(card_income, 0) >= 0
      and coalesce(playstation_income, 0) >= 0
      and (comment is null or char_length(comment) <= 300)
    )
  ) then
    raise notice 'daily_cash_entries_amounts_check left NOT VALID: an existing entry breaks it.';
  else
    alter table public.daily_cash_entries validate constraint daily_cash_entries_amounts_check;
  end if;
exception when check_violation then
  -- A row written between the look and the validation: keep the constraint NOT VALID.
  raise notice 'daily_cash_entries_amounts_check left NOT VALID: an existing entry breaks it.';
end;
$$;

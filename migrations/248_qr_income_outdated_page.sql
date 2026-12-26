-- A Daily Cash page that was opened before the club had the QR field saved the day
-- as before: Terminal with the QR money in it, and the database added the counted
-- amount beside it, so that money was income twice (docs/modules/daily-cash.md
-- CASH-R78).
--
-- REPLACED, from its only definition (245) with the same signature, security,
-- settings and grants: set_qr_income, the trigger function of daily_cash_entries.
--   A signed-in member's first save of a day the app counts has to say that its page
--   showed the field, by naming qr_kind 'auto'. That is all the name does: who fills
--   the day is still decided here, and the amount is still only counted here. Any
--   other kind in a save, and any kind in an edit, is refused as before.
--   Without it: 23505, hint qr_page_outdated, and nothing is saved. The code is that
--   of an entry that exists already, because every page from before this change
--   answers it with "Refresh the page"; the hint tells newer pages what it is.
-- Not asked of maintenance, of an edit, nor of a day that is typed or has no field.
--
-- Not destructive: one function, no row is read or changed by applying it. It can
-- run again. The trigger set_qr_income keeps calling it.

-- Give up rather than wait on (or deadlock with) a member's save; the push stops and can be run again.
set local lock_timeout = '5s';

create or replace function public.set_qr_income()
returns trigger language plpgsql security definer set search_path = public, pg_temp set lock_timeout = '3s' as $$
declare
  starts_on date;
  -- What this save gives as the amount: a new one, or in an edit a changed one.
  is_named constant boolean := NEW.qr_income is distinct from OLD.qr_income;
  is_new_club constant boolean := tg_op = 'INSERT' or NEW.club_id is distinct from OLD.club_id;
  is_moved constant boolean := is_new_club or NEW.date is distinct from OLD.date;
  -- The amount a person typed, now or before; a counted one is not theirs.
  typed constant numeric := case when is_named or OLD.qr_kind = 'manual' then NEW.qr_income end;
  is_decided boolean := false;
  -- A first save names the kind only to say that its page showed the field as the app's (248).
  is_field_shown constant boolean := tg_op = 'INSERT' and NEW.qr_kind is not distinct from 'auto';
  saved_at timestamptz;
  left_date date;
  day_from timestamptz;
  day_until timestamptz;
  -- Null when the links could not be read.
  is_known boolean;
  services jsonb;
  amount numeric;
begin
  if is_field_shown then
    NEW.qr_kind := null;
  end if;
  -- OLD is all null in an insert.
  if (NEW.qr_kind, NEW.qr_counted_from, NEW.qr_counted_until, NEW.qr_services)
    is distinct from (OLD.qr_kind, OLD.qr_counted_from, OLD.qr_counted_until, OLD.qr_services) then
    raise exception 'What a QR amount is made of is set by the app.' using errcode = '42501', hint = 'qr_income_set_by_app';
  end if;

  if is_moved then
    select clubs.qr_income_from into starts_on from public.clubs where clubs.id = NEW.club_id;
    if NEW.date < starts_on or starts_on is null then
      NEW.qr_kind := null;
    else
      -- For the new date as for a first save: an amount typed for a by-hand day is refused below where the app counts.
      is_decided := true;
    end if;
    if not is_new_club then
      left_date := OLD.date;
    end if;
    -- Maintenance may name the moment of the save; a signed-in user's is now.
    if auth.uid() is null then
      saved_at := case
        when tg_op = 'INSERT' then NEW.created_at
        -- Unchanged, it is of an earlier save: this one is now.
        when NEW.updated_at is distinct from OLD.updated_at then NEW.updated_at
      end;
    end if;
  elsif NEW.qr_kind = 'auto' and OLD.qr_income is null and not is_named then
    -- Not counted yet. Counting it now changes the day's money.
    perform public.assert_day_not_collected(NEW.club_id, NEW.date);
    saved_at := OLD.created_at;
  elsif NEW.qr_kind = 'auto' then
    if not is_named then
      return NEW;
    end if;
    raise exception 'The QR amount of this day is counted by the app and cannot be typed.' using errcode = '42501', hint = 'qr_income_automatic';
  end if;

  if is_decided or NEW.qr_kind = 'auto' then
    begin
      is_known := public.qr_payments_known(NEW.club_id, NEW.date);
    exception when others then
      raise warning 'payment groups not read for the qr income: % %', sqlstate, sqlerrm;
    end;
  end if;
  if is_decided then
    -- Nobody but a person knows a day the bot did not hear from its start. When that could not be read, the day is not counted.
    NEW.qr_kind := case when not is_known then 'manual' else 'auto' end;
    -- The page did not show that this day's QR has its own field, so Terminal may hold it too.
    if tg_op = 'INSERT' and NEW.qr_kind = 'auto' and not is_field_shown and typed is null and auth.uid() is not null then
      raise exception 'This page is out of date: the day has its own QR field. Reload the page.' using errcode = '23505', hint = 'qr_page_outdated';
    end if;
  end if;

  if NEW.qr_kind = 'auto' and is_known then
    begin
      -- One save of the club at a time, so that two days saved at once see each other's end.
      perform public.lock_payment_day_counts(NEW.club_id);
      -- A moment before the day began, as of an entry that was moved, does not tell when it was saved.
      if (saved_at > public.payment_day_start(NEW.club_id, NEW.date) and saved_at <= clock_timestamp()) is not true then
        saved_at := clock_timestamp();
      end if;
      select ranges.counted_from, ranges.counted_until into day_from, day_until
      from public.qr_payment_range(NEW.club_id, NEW.date, date_trunc('milliseconds', saved_at), left_date) as ranges;
      services := public.qr_payment_totals(NEW.club_id, day_from, day_until);
      if services = '[]'::jsonb then
        raise exception 'The club has no payment source.';
      end if;
      select round(sum((service ->> 'total')::numeric)) into strict amount from jsonb_array_elements(services) as service;
    exception when others then
      -- The day is saved all the same, and says that its QR is not counted: never 0.
      raise warning 'qr income not counted: % %', sqlstate, sqlerrm;
      amount := null;
    end;
  end if;

  if NEW.qr_kind = 'manual' then
    if typed is null then
      raise exception 'The QR amount is missing; without QR payments it is 0.' using errcode = '23502', hint = 'qr_income_required';
    end if;
    amount := typed;
  elsif typed is not null then
    -- A typed amount is refused, also one that is only moved: it is never dropped silently.
    if NEW.qr_kind is null then
      raise exception 'This day has no QR field.' using errcode = '42501', hint = 'qr_income_off';
    end if;
    raise exception 'The QR amount of this day is counted by the app and cannot be typed.' using errcode = '42501', hint = 'qr_income_automatic';
  end if;

  NEW.qr_income := amount;
  if NEW.qr_kind is distinct from 'auto' or amount is null then
    day_from := null;
    day_until := null;
    services := null;
  end if;
  NEW.qr_counted_from := day_from;
  NEW.qr_counted_until := day_until;
  NEW.qr_services := services;
  return NEW;
end;
$$;
revoke all on function public.set_qr_income() from public, anon, authenticated, service_role;

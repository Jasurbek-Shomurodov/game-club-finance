-- Only members of a club can record its collections. collect_money (201) refused with
-- "not (has the feature or role = 'owner')"; for a signed-in user of no club the role is
-- null, so the whole test was null and nothing was refused: with a club's id they could
-- record a collection in it. The same function with one more test: no role, refused.
--
-- Members keep exactly the rights they had (the owner, and whoever has the collection
-- feature); the owner bot (192, 193) calls it as the linked owner and works as before.
-- Same signature, result and errors. Not destructive: no row changes. It can run again.

create or replace function public.collect_money(p_club_id uuid, p_request_id uuid, p_date date, p_amounts jsonb, p_comment text default null)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare
  method text;
  amount numeric;
  saved int := 0;
begin
  if auth.uid() is null or public.current_user_club_role(p_club_id) is null
    or not (public.current_user_can_access_club_feature(p_club_id, 'collection')
      or public.current_user_club_role(p_club_id) = 'owner') then
    raise exception 'Collection access is required to collect money.' using errcode = '42501';
  end if;
  if p_request_id is null or p_date is null or p_date < date '2000-01-01' or p_date > public.club_business_date(p_club_id) then
    raise exception 'Invalid collection date.' using errcode = '22007';
  end if;
  if p_amounts is null or jsonb_typeof(p_amounts) <> 'object' then
    raise exception 'Invalid collection amounts.' using errcode = '23514';
  end if;
  if exists (select 1 from public.money_collections where club_id = p_club_id and request_id = p_request_id) then
    return false;
  end if;
  for method, amount in select key, (value #>> '{}')::numeric from jsonb_each(p_amounts) loop
    if method not in ('cash', 'terminal', 'card', 'playstation', 'bar')
      or amount is null or amount < 0 or amount <> round(amount) or amount::text in ('NaN', 'Infinity', '-Infinity') then
      raise exception 'Invalid collection amounts.' using errcode = '23514';
    end if;
    if amount > 0 then
      insert into public.money_collections (club_id, request_id, date, payment_method, amount, comment, collected_by)
        values (p_club_id, p_request_id, p_date, method, amount, nullif(btrim(p_comment), ''), auth.uid());
      saved := saved + 1;
    end if;
  end loop;
  if saved = 0 then
    raise exception 'Nothing to collect.' using errcode = '23514';
  end if;
  return true;
end;
$$;
revoke all on function public.collect_money(uuid, uuid, date, jsonb, text) from public, anon;
grant execute on function public.collect_money(uuid, uuid, date, jsonb, text) to authenticated;

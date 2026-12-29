-- Bar purchases through the MCP server (docs/plans/mcp-bar-purchases.md).
--
-- Owner, 29 Dec 2026: "Can you also add bar adding to the mcp? If bulk update would be
-- great, to share one image instead of several images one by one." An outside agent's token
-- (253) may now do exactly one thing besides reading: record a delivery of bar stock.
--
-- NEW FUNCTIONS
--   record_stock_purchases(...)    a whole delivery, 1 to 40 lines, all or nothing. Every
--                                  line goes through record_stock_purchase (220), so
--                                  membership, role, feature, collection access, closed
--                                  dates and the bar spending limit (255) are that code.
--   prepare_stock_purchases(...)   its helper: takes the club's stock lock and the products'
--                                  and tells which of the delivery's row ids are taken.
-- REPLACES (signature, security, search_path and grants kept)
--   restrict_agent_tokens()        253's body with one exception, below.
--   claim_activity_notices(...)    183's body, which now never splits one delivery.
--
-- Not destructive: no table, column, row, policy or trigger changes. It can run again.
--
-- restrict_agent_tokens() runs before EVERY REST request of the app. Rollback of its
-- exception alone: run 253's `create or replace function public.restrict_agent_tokens()`
-- again; agents then only read, and record_bar_purchase fails. Turning the whole guard off
-- is in docs/runbooks/mcp-server.md.

-- Give up rather than wait on a member's save; the push stops and can be run again.
set local lock_timeout = '5s';

-- Takes a delivery's locks before any line is written, and gives back which of
-- `p_purchase_ids` are purchases already. The order is the one every other writer keeps, so
-- none of them and a delivery can wait for each other:
--   1. the club's stock lock, which save_closing_stock_counts (223), record_stock_write_off
--      (188), charge_stock_shortage (215) and a deleted charge's re-save (228) take before
--      any product, in the page's order: a delivery and a count of the same products queue;
--   2. the products, by id: a single purchase or its deletion holds one product;
--   3. later, in each line, the club's balance lock (146), which a single purchase too takes
--      after its product, and after which nothing takes 1 or 2.
-- Security definer because an admin may not lock
-- products or see every purchase; it tells only about ids the caller already names.
create or replace function public.prepare_stock_purchases(p_club_id uuid, p_product_ids uuid[], p_purchase_ids uuid[])
returns uuid[]
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  -- record_stock_purchase's own rule; it checks again for each line.
  if auth.uid() is null
    or coalesce(public.current_user_club_role(p_club_id)::text, '') not in ('admin', 'owner')
    or public.current_user_can_access_club_feature(p_club_id, 'stock_purchase') is not true then
    raise exception 'Not authorized to record purchases for this club.' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_club_id::text, 0));
  perform 1 from public.products
  where club_id = p_club_id and id = any(p_product_ids)
  order by id
  for update;

  return array(select id from public.stock_purchases where id = any(p_purchase_ids));
end;
$$;
revoke all on function public.prepare_stock_purchases(uuid, uuid[], uuid[]) from public, anon;
grant execute on function public.prepare_stock_purchases(uuid, uuid[], uuid[]) to authenticated;

-- Records a delivery: p_items is [{ "product_id", "quantity", "cost_price" }, ...]. Gives the
-- purchases' ids in the order of the items. The same request id again gives the same ids and
-- writes nothing; with other lines, more or fewer, it is refused (23505). A refused line
-- saves nothing at all: the error keeps its code, message and hint, and its detail is
-- { "line": <position from 1>, "detail": <the line's own> }.
create or replace function public.record_stock_purchases(
  p_request_id uuid,
  p_club_id uuid,
  p_date date,
  p_items jsonb,
  p_payment_method text,
  p_comment text,
  p_paid_from_collected boolean
)
returns uuid[]
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_count integer;
  v_ids uuid[];
  v_taken uuid[];
  v_line record;
  v_code text;
  v_message text;
  v_hint text;
  v_detail text;
begin
  if p_request_id is null then
    raise exception 'A purchase request id is required.' using errcode = '22023';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'A delivery needs a list of items.' using errcode = '22023';
  end if;
  v_count := jsonb_array_length(p_items);
  if v_count not between 1 and 40 then
    raise exception 'A delivery has 1 to 40 items.' using errcode = '22023';
  end if;
  -- Numbers only: a quantity sent as the text 'NaN' would pass the checks below.
  if exists (
    select 1 from jsonb_array_elements(p_items) as item
    where jsonb_typeof(item) <> 'object'
      or jsonb_typeof(item -> 'product_id') is distinct from 'string'
      or jsonb_typeof(item -> 'quantity') is distinct from 'number'
      or jsonb_typeof(item -> 'cost_price') is distinct from 'number'
  ) then
    raise exception 'Each item needs product_id, quantity and cost_price.' using errcode = '22023';
  end if;

  -- Two copies of one request: the second waits here, then finds the first one's purchases.
  perform pg_advisory_xact_lock(hashtextextended('record_stock_purchases:' || p_request_id::text, 0));

  -- Each line's row id comes from the request and its position (a version 8 uuid), one more
  -- than there are lines, so a shorter copy of a longer delivery is noticed.
  v_ids := array(
    select overlay(overlay(md5(p_request_id::text || ':' || position) placing '8' from 13 for 1) placing '8' from 17 for 1)::uuid
    from generate_series(1, v_count + 1) as position
    order by position
  );
  v_taken := public.prepare_stock_purchases(
    p_club_id,
    array(select (item ->> 'product_id')::uuid from jsonb_array_elements(p_items) as item),
    v_ids
  );
  if cardinality(v_taken) > 0
    and not (v_taken @> v_ids[1:v_count] and cardinality(v_taken) = v_count) then
    raise exception 'This purchase request was already used for a different purchase.' using errcode = '23505';
  end if;

  for v_line in
    select position::integer as position,
      (item ->> 'product_id')::uuid as product_id,
      (item ->> 'quantity')::numeric as quantity,
      (item ->> 'cost_price')::numeric as cost_price
    from jsonb_array_elements(p_items) with ordinality as items(item, position)
    order by 2, 1
  loop
    begin
      perform public.record_stock_purchase(
        v_ids[v_line.position], p_club_id, p_date, v_line.product_id, v_line.quantity, v_line.cost_price,
        null::numeric, p_payment_method, p_comment, coalesce(p_paid_from_collected, false)
      );
    exception when others then
      get stacked diagnostics
        v_code = returned_sqlstate, v_message = message_text, v_hint = pg_exception_hint, v_detail = pg_exception_detail;
      raise exception using
        errcode = v_code, message = v_message, hint = coalesce(v_hint, ''),
        detail = jsonb_build_object('line', v_line.position, 'detail', nullif(v_detail, ''))::text;
    end;
  end loop;

  return v_ids[1:v_count];
end;
$$;
revoke all on function public.record_stock_purchases(uuid, uuid, date, jsonb, text, text, boolean) from public, anon;
grant execute on function public.record_stock_purchases(uuid, uuid, date, jsonb, text, text, boolean) to authenticated;

-- 253, except that an agent's POST to record_stock_purchases is not made read-only. The path
-- is compared whole, with the four spellings the gateway and PostgREST may give it; any
-- other path, another method or neither known leaves the request read-only.
create or replace function public.restrict_agent_tokens()
returns void
language plpgsql
set search_path = ''
as $$
declare
  claims text := nullif(current_setting('request.jwt.claims', true), '');
begin
  if claims is not null and coalesce(claims::jsonb ->> 'client_id', '') <> '' then
    if not public.agent_gateway_accepts(
      nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-agent-gateway'
    ) then
      raise exception 'Agents may only connect through the MCP server' using errcode = '42501';
    end if;
    if coalesce(current_setting('request.method', true), '') = 'POST'
      and coalesce(current_setting('request.path', true), '') in (
        'rpc/record_stock_purchases',
        '/rpc/record_stock_purchases',
        'rest/v1/rpc/record_stock_purchases',
        '/rest/v1/rpc/record_stock_purchases'
      ) then
      return;
    end if;
    perform set_config('transaction_read_only', 'on', true);
  end if;
end;
$$;
revoke all on function public.restrict_agent_tokens() from public;
grant execute on function public.restrict_agent_tokens() to anon, authenticated, service_role;

-- 183, except that a delivery is handed out whole. Its purchases are written in one
-- transaction, so they share changed_at and changed_by: when one of them is taken, the rest
-- are too, past p_limit. So are the changes the purchases made to the open day's saved counts
-- (120), one for each product: they say nothing, and left behind they would fill the next
-- rounds before a real notice. One sender of a club at a time, so two cannot take half each.
create or replace function public.claim_activity_notices(p_club_id uuid, p_limit integer default 50)
returns setof public.entry_audit_logs
language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('claim_activity_notices:' || p_club_id::text, 0));
  return query
    with oldest as materialized (
      select pending.id, pending.table_name, pending.action, pending.changed_at, pending.changed_by
      from public.entry_audit_logs pending
      where pending.club_id = p_club_id and pending.notice_pending
        and pending.changed_at >= now() - interval '3 days'
      order by pending.id
      limit greatest(1, least(coalesce(p_limit, 50), 200))
      for update skip locked
    ),
    claimed as (
      update public.entry_audit_logs logs
      set notice_pending = false
      where logs.id in (
        select oldest.id from oldest
        union
        select sibling.id
        from public.entry_audit_logs sibling
        join oldest on oldest.table_name = 'stock_purchases' and oldest.action = 'insert'
          and sibling.changed_at = oldest.changed_at
          and sibling.changed_by is not distinct from oldest.changed_by
        where sibling.club_id = p_club_id and sibling.notice_pending
          and (sibling.table_name, sibling.action) in (('stock_purchases', 'insert'), ('daily_stock_counts', 'update'))
      )
      returning logs.*
    )
    select * from claimed order by claimed.id;
end;
$$;
revoke all on function public.claim_activity_notices(uuid, integer) from public, anon, authenticated;
grant execute on function public.claim_activity_notices(uuid, integer) to service_role;

notify pgrst, 'reload schema';

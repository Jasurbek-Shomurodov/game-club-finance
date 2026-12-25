-- A bar product's name in each app language (PROD-R39, slice 11 of
-- docs/plans/bar-product-images.md).
--
-- Owner, 25 Dec 2026: "we should see whichever the language was selected in that
-- language", and a search in one script must find a product while the app is in
-- another language.
--
-- Three optional names beside products.name. `name` stays the main name: it is
-- not rewritten, pictures, exports, reports and Telegram keep using it, and the
-- app shows it wherever a language name is empty. No backfill: the owner fills
-- them in the product form.
--
-- Only the club's owner sets them. UPDATE on products is granted by column
-- (034), so the new ones need a grant; a trigger then refuses anyone but the
-- owner, the way 056 guards the cost price. A new product is the owner's alone
-- already (232). Row access stays with the existing policies.
--
-- Additive: no existing row, column, policy or function changes, and a rerun
-- changes nothing.

alter table public.products
  add column if not exists name_uz text,
  add column if not exists name_ru text,
  add column if not exists name_en text;

comment on column public.products.name_uz is 'The product''s name shown when the app is in Uzbek; null shows products.name.';
comment on column public.products.name_ru is 'The product''s name shown when the app is in Russian; null shows products.name.';
comment on column public.products.name_en is 'The product''s name shown when the app is in English; null shows products.name.';

grant update (name_uz, name_ru, name_en) on table public.products to authenticated;

create or replace function public.enforce_product_language_names_owner()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if (NEW.name_uz, NEW.name_ru, NEW.name_en) is distinct from (OLD.name_uz, OLD.name_ru, OLD.name_en)
    and (auth.uid() is not null or current_user::text in ('authenticated', 'anon'))
    and (auth.uid() is null
      or public.current_user_club_role(NEW.club_id) is distinct from 'owner') then
    raise exception 'Only a club owner can change product names per language.' using errcode = '42501';
  end if;
  return NEW;
end;
$$;

create or replace trigger trg_enforce_product_language_names_owner
  before update of name_uz, name_ru, name_en on public.products
  for each row execute function public.enforce_product_language_names_owner();
revoke all on function public.enforce_product_language_names_owner() from public, anon, authenticated;

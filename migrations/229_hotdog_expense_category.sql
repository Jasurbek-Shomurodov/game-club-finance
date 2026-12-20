-- Adds the `hotdog` expense category: hot dog ingredients (sausages, buns,
-- sauces) that admins buy, usually with bar money. Widens the checks only;
-- no row changes. Re-runnable.
alter table public.expenses drop constraint if exists expenses_category_with_shortage;
alter table public.expenses drop constraint if exists expenses_category_with_hotdog;
alter table public.expenses
  add constraint expenses_category_with_hotdog check (category in (
    'rent','salary','electricity','internet','repair','cleaning','food_drinks','hotdog',
    'marketing','equipment','tax','correction','discount','supplies','investments','shortage'
  ));

alter table public.expense_presets drop constraint if exists expense_presets_category_manual;
alter table public.expense_presets drop constraint if exists expense_presets_category_with_hotdog;
alter table public.expense_presets
  add constraint expense_presets_category_with_hotdog check (category in (
    'rent','electricity','internet','repair','cleaning','food_drinks','hotdog',
    'marketing','equipment','tax','correction','discount','supplies','investments'
  ));

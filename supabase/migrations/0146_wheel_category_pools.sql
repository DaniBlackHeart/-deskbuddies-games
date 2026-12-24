-- Wheel of Fortune: separate categories for the first five rounds and the Bonus Round.
-- Every existing category stays in 'preliminary'.

alter table public.wheel_categories
  add column if not exists pool text not null default 'preliminary';

alter table public.wheel_categories
  drop constraint if exists wheel_categories_pool_check;
alter table public.wheel_categories
  add constraint wheel_categories_pool_check check (pool in ('preliminary', 'bonus'));

-- Members who host see the two lists read-only. host_content_options() only
-- gives names and sizes, so this tells the page which of those are bonus ones.
create or replace function public.wheel_bonus_category_ids()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select id from public.wheel_categories
   where pool = 'bonus' and archived_at is null and public.is_verified_member();
$$;

revoke all on function public.wheel_bonus_category_ids() from public, anon;
grant execute on function public.wheel_bonus_category_ids() to authenticated;

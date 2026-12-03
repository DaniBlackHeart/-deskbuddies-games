-- 0105: The Brag Shelf, first version. A display of things the member has already earned: Keepsakes and Desk Buddies.
-- It earns nothing and costs nothing: no reward ledger, no XP, no deskbits. Placing or removing changes no balance.
--
-- Rules (from the Brag Shelf draft; slot numbers are PROVISIONAL settings, change them in shelf_settings with no deploy):
--   * Only things the member owns can be placed. Ownership is checked here, never taken from the browser.
--   * Slots start at base_slots and grow by one for every per_trophies earned (a Keepsake card counts once, at its highest
--     step; each Desk Buddy counts once), up to max_slots. The slot count is worked out here, never sent by the browser.
--   * Visitors see the shelf by default. A member can hide any item; a hidden item is never returned to anyone else.
--   * Nothing is hidden automatically. Names are generic (card or buddy name and tier), with no member content.
--   * A trophy that is no longer owned (a staff correction) or sits beyond the current slot count is simply not returned
--     to visitors; the row is kept so it comes back if the count rises again. Nothing is deleted behind the member's back.
--   * Stamps are not on the shelf in this version (the draft recommends Buddybook only; Rika has not confirmed).
-- Server only: RLS on, no policies, and every function is for service_role (the brag-shelf and member-profile functions).

create table public.shelf_settings (
  id           boolean primary key default true check (id),
  base_slots   integer not null default 6  check (base_slots between 1 and 50),
  per_trophies integer not null default 5  check (per_trophies between 1 and 100),
  max_slots    integer not null default 12 check (max_slots between 1 and 50)
);
insert into public.shelf_settings (id) values (true);
alter table public.shelf_settings enable row level security;
revoke all on public.shelf_settings from anon, authenticated;

create table public.shelf_placements (
  user_id   uuid not null references public.profiles (id) on delete cascade,
  slot      integer not null check (slot between 1 and 50),
  item_kind text not null check (item_kind in ('keepsake', 'buddy')),
  item_key  text not null check (item_key ~ '^[a-z0-9_-]{1,40}$'),
  area      text not null default 'shelf',          -- a later "medals" area can reuse the same rows
  hidden    boolean not null default false,
  placed_at timestamptz not null default now(),
  primary key (user_id, slot),
  unique (user_id, item_kind, item_key)
);
alter table public.shelf_placements enable row level security;
revoke all on public.shelf_placements from anon, authenticated;

-- What the member owns and may place.
create function public.shelf_owned(p_user uuid)
returns table (kind text, key text, name text, tier text, earned_at timestamptz)
language sql stable security definer set search_path = public as $$
  select 'keepsake'::text, c.key, c.name, top.tier, top.earned_at
    from public.keepsake_cards c
    cross join lateral (
      select s.tier, e.earned_at
        from public.keepsake_earned e
        join public.keepsake_steps s on s.step_key = e.step_key
       where e.user_id = p_user and s.card_key = c.key
       order by s.threshold desc limit 1
    ) top
   where c.is_live
  union all
  select 'buddy'::text, b.key, b.name, null::text, i.granted_at
    from public.buddy_defs b
    join public.member_items i on i.user_id = p_user and i.item_key = 'companion:' || b.key;
$$;

create function public.shelf_slot_count(p_user uuid)
returns integer
language sql stable security definer set search_path = public as $$
  select least(s.max_slots, s.base_slots + (select count(*)::int from public.shelf_owned(p_user)) / s.per_trophies)
    from public.shelf_settings s where s.id;
$$;

-- The shelf as its owner sees it (p_owner) or as a visitor does (only visible, still-owned items inside the slot count).
create function public.shelf_state(p_user uuid, p_owner boolean)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_slots integer := public.shelf_slot_count(p_user);
  v_items jsonb;
  v_owned jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
           'slot', p.slot, 'kind', p.item_kind, 'key', p.item_key, 'name', o.name, 'tier', o.tier, 'hidden', p.hidden)
         order by p.slot), '[]'::jsonb)
    into v_items
    from public.shelf_placements p
    join public.shelf_owned(p_user) o on o.kind = p.item_kind and o.key = p.item_key
   where p.user_id = p_user and p.slot <= v_slots and (p_owner or not p.hidden);

  if p_owner then
    select coalesce(jsonb_agg(jsonb_build_object('kind', o.kind, 'key', o.key, 'name', o.name, 'tier', o.tier, 'earned_at', o.earned_at)
           order by o.kind desc, o.earned_at), '[]'::jsonb)
      into v_owned from public.shelf_owned(p_user) o;
    return jsonb_build_object('slots', v_slots, 'items', v_items, 'owned', v_owned);
  end if;
  return jsonb_build_object('slots', v_slots, 'items', v_items);
end;
$$;

-- Put an owned item into a slot (or move it). An item sits in one slot at a time; whatever was in the target slot comes off.
create function public.shelf_place(p_user uuid, p_kind text, p_key text, p_slot integer)
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_hidden boolean := false;
begin
  perform pg_advisory_xact_lock(hashtext('shelf:' || p_user::text));
  if p_kind not in ('keepsake', 'buddy') then return 'bad_kind'; end if;
  if p_slot is null or p_slot < 1 or p_slot > public.shelf_slot_count(p_user) then return 'bad_slot'; end if;
  if not exists (select 1 from public.shelf_owned(p_user) o where o.kind = p_kind and o.key = p_key) then return 'not_owned'; end if;

  select hidden into v_hidden from public.shelf_placements where user_id = p_user and item_kind = p_kind and item_key = p_key;
  delete from public.shelf_placements where user_id = p_user and item_kind = p_kind and item_key = p_key;
  delete from public.shelf_placements where user_id = p_user and slot = p_slot;
  insert into public.shelf_placements (user_id, slot, item_kind, item_key, hidden)
  values (p_user, p_slot, p_kind, p_key, coalesce(v_hidden, false));
  return 'ok';
end;
$$;

create function public.shelf_remove(p_user uuid, p_slot integer)
returns text
language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtext('shelf:' || p_user::text));
  delete from public.shelf_placements where user_id = p_user and slot = p_slot;
  return 'ok';
end;
$$;

create function public.shelf_hide(p_user uuid, p_slot integer, p_hidden boolean)
returns text
language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtext('shelf:' || p_user::text));
  update public.shelf_placements set hidden = coalesce(p_hidden, false) where user_id = p_user and slot = p_slot;
  if not found then return 'empty'; end if;
  return 'ok';
end;
$$;

revoke all on function public.shelf_owned(uuid), public.shelf_slot_count(uuid), public.shelf_state(uuid, boolean),
  public.shelf_place(uuid, text, text, integer), public.shelf_remove(uuid, integer), public.shelf_hide(uuid, integer, boolean)
  from public, anon, authenticated;
grant execute on function public.shelf_owned(uuid), public.shelf_slot_count(uuid), public.shelf_state(uuid, boolean),
  public.shelf_place(uuid, text, text, integer), public.shelf_remove(uuid, integer), public.shelf_hide(uuid, integer, boolean)
  to service_role;

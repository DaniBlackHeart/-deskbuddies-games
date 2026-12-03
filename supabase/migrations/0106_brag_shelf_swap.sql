-- 0106: Brag Shelf, to match the design canvas (Edit shelf page).
--   * shelf_swap: "Move earlier / Move later" swaps two filled neighbouring spots. No dragging, so it works by keyboard.
--   * shelf_state: the owner's view also carries each Keepsake's step number, so the page can write its plain
--     "how you earned it" line. Visitors never get it (it stays owner-only until Rika decides).
-- No reward ledger, no XP, no deskbits. Server only, like the rest of the shelf.

create function public.shelf_swap(p_user uuid, p_a integer, p_b integer)
returns text
language plpgsql security definer set search_path = public as $$
declare
  ra public.shelf_placements;
  rb public.shelf_placements;
begin
  perform pg_advisory_xact_lock(hashtext('shelf:' || p_user::text));
  if p_a is null or p_b is null or p_a = p_b then return 'bad_slot'; end if;
  select * into ra from public.shelf_placements where user_id = p_user and slot = p_a;
  if not found then return 'empty'; end if;
  select * into rb from public.shelf_placements where user_id = p_user and slot = p_b;
  if not found then return 'empty'; end if;
  delete from public.shelf_placements where user_id = p_user and slot in (p_a, p_b);
  insert into public.shelf_placements (user_id, slot, item_kind, item_key, hidden)
  values (p_user, p_b, ra.item_kind, ra.item_key, ra.hidden),
         (p_user, p_a, rb.item_kind, rb.item_key, rb.hidden);
  return 'ok';
end;
$$;
revoke all on function public.shelf_swap(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.shelf_swap(uuid, integer, integer) to service_role;

create or replace function public.shelf_state(p_user uuid, p_owner boolean)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_slots integer := public.shelf_slot_count(p_user);
  v_items jsonb;
  v_owned jsonb;
begin
  select coalesce(jsonb_agg(
           jsonb_build_object('slot', p.slot, 'kind', p.item_kind, 'key', p.item_key, 'name', o.name, 'tier', o.tier)
           || case when p_owner
                   then jsonb_build_object('hidden', p.hidden,
                          'threshold', (select s.threshold from public.keepsake_steps s where s.card_key = o.key and s.tier = o.tier))
                   else '{}'::jsonb end
           order by p.slot), '[]'::jsonb)
    into v_items
    from public.shelf_placements p
    join public.shelf_owned(p_user) o on o.kind = p.item_kind and o.key = p.item_key
   where p.user_id = p_user and p.slot <= v_slots and (p_owner or not p.hidden);

  if p_owner then
    select coalesce(jsonb_agg(
             jsonb_build_object('kind', o.kind, 'key', o.key, 'name', o.name, 'tier', o.tier, 'earned_at', o.earned_at,
               'threshold', (select s.threshold from public.keepsake_steps s where s.card_key = o.key and s.tier = o.tier))
             order by o.kind desc, o.earned_at), '[]'::jsonb)
      into v_owned from public.shelf_owned(p_user) o;
    return jsonb_build_object('slots', v_slots, 'items', v_items, 'owned', v_owned);
  end if;
  return jsonb_build_object('slots', v_slots, 'items', v_items);
end;
$$;

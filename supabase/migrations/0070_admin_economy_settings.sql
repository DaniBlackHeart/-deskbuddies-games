-- 0070_admin_economy_settings: Admin-only economy settings, with a reason and a record for every change.
-- Decided: claude/Debbie_Admin_Decisions_2026-12-01.md (Admins only: prices, reward values, earning/shop switches);
-- Dani, 2 Dec: Mods get NO access to the ledger or these settings.
--
-- What this adds (service role only; called by the admin-economy Edge Function, which allows Admins only):
--  * staff_economy_get(): settings, reward rules, Desk Finds items and the last 40 changes, in one call.
--  * staff_economy_set_switch(actor, which, value, reason): earning on/off or shop on/off.
--  * staff_economy_set_ceiling(actor, value, reason): the daily XP ceiling (0 to 2000).
--  * staff_rule_update(actor, event_type, xp, deskbits, daily_cap_count, is_active, reason): what an activity pays.
--  * staff_shop_update(actor, key, price, is_active, reason): a Desk Finds price, or take it off the shelf.
-- Every call needs a reason (3 to 200 characters) and writes before/after to staff_actions. Setting a value to what it
-- already is changes nothing and writes nothing (returns 'same').
-- Safe by design:
--  * Rules versions already bump on a value change (reward_rules_touch), so past payouts keep the values they were paid under.
--  * A price change affects future purchases only; an item switched off stays owned and usable.
--  * The cap group of a rule cannot be changed here, and a rule without a cap cannot be given one (the table requires both or neither).
--  * The internal rules shop_purchase, admin_grant and admin_reversal are hidden and cannot be edited: they must always pay 0.
--  * Limits: XP 0 to 1000 and deskbits 0 to 5000 per payout; daily cap count 1 to 100; price 1 to 100000.
-- Not here: new rules or items, rule wording, the Mod side (not wanted).

create or replace function public.staff_economy_get() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'settings', (select jsonb_build_object('earning_enabled', earning_enabled, 'shop_enabled', shop_enabled,
                                           'daily_xp_ceiling', daily_xp_ceiling) from public.earning_settings where id),
    'rules', coalesce((select jsonb_agg(jsonb_build_object(
        'event_type', event_type, 'label', label, 'xp', xp, 'deskbits', deskbits, 'cap_group', cap_group,
        'daily_cap_count', daily_cap_count, 'is_active', is_active, 'ceiling_exempt', ceiling_exempt, 'version', version
      ) order by event_type)
      from public.reward_rules where event_type not in ('shop_purchase', 'admin_grant', 'admin_reversal')), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(jsonb_build_object(
        'key', key, 'name', name, 'category', category, 'tier', tier, 'price', price, 'is_active', is_active
      ) order by category, sort, name) from public.shop_items), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(jsonb_build_object(
        'at', a.created_at, 'actor', ap.username, 'action', a.action, 'reason', a.reason, 'details', a.details
      ) order by a.created_at desc)
      from (select * from public.staff_actions where action like 'economy\_%' order by created_at desc limit 40) a
      left join public.profiles ap on ap.id = a.actor), '[]'::jsonb)
  );
$$;

create or replace function public.staff_economy_set_switch(p_actor uuid, p_which text, p_value boolean, p_reason text) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_old boolean;
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 200 then return 'bad_reason'; end if;
  if p_value is null or p_which not in ('earning', 'shop') then return 'bad_input'; end if;

  select case p_which when 'earning' then earning_enabled else shop_enabled end into v_old
    from public.earning_settings where id for update;
  if v_old is not distinct from p_value then return 'same'; end if;

  if p_which = 'earning' then
    update public.earning_settings set earning_enabled = p_value, updated_at = now() where id;
  else
    update public.earning_settings set shop_enabled = p_value, updated_at = now() where id;
  end if;

  insert into public.staff_actions (actor, action, reason, details)
  values (p_actor, 'economy_switch', v_reason, jsonb_build_object('which', p_which, 'before', v_old, 'after', p_value));
  return 'ok';
end;
$$;

create or replace function public.staff_economy_set_ceiling(p_actor uuid, p_value integer, p_reason text) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_old integer;
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 200 then return 'bad_reason'; end if;
  if p_value is null or p_value < 0 or p_value > 2000 then return 'bad_input'; end if;

  select daily_xp_ceiling into v_old from public.earning_settings where id for update;
  if v_old = p_value then return 'same'; end if;

  update public.earning_settings set daily_xp_ceiling = p_value, updated_at = now() where id;
  insert into public.staff_actions (actor, action, reason, details)
  values (p_actor, 'economy_ceiling', v_reason, jsonb_build_object('before', v_old, 'after', p_value));
  return 'ok';
end;
$$;

create or replace function public.staff_rule_update(p_actor uuid, p_event text, p_xp integer, p_deskbits integer,
                                                    p_cap integer, p_active boolean, p_reason text) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  r public.reward_rules;
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 200 then return 'bad_reason'; end if;
  if p_event in ('shop_purchase', 'admin_grant', 'admin_reversal') then return 'gone'; end if;
  if p_xp is null or p_xp < 0 or p_xp > 1000 or p_deskbits is null or p_deskbits < 0 or p_deskbits > 5000
     or p_active is null then return 'bad_input'; end if;

  select * into r from public.reward_rules where event_type = p_event for update;
  if not found then return 'gone'; end if;
  if r.cap_group is null then
    if p_cap is not null then return 'bad_input'; end if;
  else
    if p_cap is null or p_cap < 1 or p_cap > 100 then return 'bad_input'; end if;
  end if;

  if (r.xp, r.deskbits, r.daily_cap_count, r.is_active) is not distinct from (p_xp, p_deskbits, p_cap, p_active) then
    return 'same';
  end if;

  update public.reward_rules
     set xp = p_xp, deskbits = p_deskbits, daily_cap_count = p_cap, is_active = p_active
   where event_type = p_event;

  insert into public.staff_actions (actor, action, reason, details)
  values (p_actor, 'economy_rule', v_reason, jsonb_build_object('rule', p_event, 'label', r.label,
    'before', jsonb_build_object('xp', r.xp, 'deskbits', r.deskbits, 'cap', r.daily_cap_count, 'active', r.is_active),
    'after',  jsonb_build_object('xp', p_xp, 'deskbits', p_deskbits, 'cap', p_cap, 'active', p_active)));
  return 'ok';
end;
$$;

create or replace function public.staff_shop_update(p_actor uuid, p_key text, p_price integer, p_active boolean, p_reason text) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  i public.shop_items;
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 200 then return 'bad_reason'; end if;
  if p_price is null or p_price < 1 or p_price > 100000 or p_active is null then return 'bad_input'; end if;

  select * into i from public.shop_items where key = p_key for update;
  if not found then return 'gone'; end if;
  if (i.price, i.is_active) is not distinct from (p_price, p_active) then return 'same'; end if;

  update public.shop_items set price = p_price, is_active = p_active where key = p_key;
  insert into public.staff_actions (actor, action, reason, details)
  values (p_actor, 'economy_price', v_reason, jsonb_build_object('item', p_key, 'name', i.name,
    'before', jsonb_build_object('price', i.price, 'active', i.is_active),
    'after',  jsonb_build_object('price', p_price, 'active', p_active)));
  return 'ok';
end;
$$;

revoke all on function public.staff_economy_get(), public.staff_economy_set_switch(uuid, text, boolean, text),
  public.staff_economy_set_ceiling(uuid, integer, text), public.staff_rule_update(uuid, text, integer, integer, integer, boolean, text),
  public.staff_shop_update(uuid, text, integer, boolean, text) from public, anon, authenticated;
grant execute on function public.staff_economy_get(), public.staff_economy_set_switch(uuid, text, boolean, text),
  public.staff_economy_set_ceiling(uuid, integer, text), public.staff_rule_update(uuid, text, integer, integer, integer, boolean, text),
  public.staff_shop_update(uuid, text, integer, boolean, text) to service_role;

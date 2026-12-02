-- 0073_economy_version_check: a save against old values is refused (design: "Config and history notes", "Conflicts are shown").
-- Two Admins can have the same settings page open. If one saves, the other's page is out of date. Before this, the second save
-- would silently overwrite the first. Now every economy save also sends the values the person was looking at ("expected").
-- Under the row lock, the server compares them with what is stored. If they differ, nothing is written and the reply carries
-- the current values and who last changed them, so the person sees both and decides.
--  * The four economy functions from 0070 are replaced (same names, one more argument, and they now return jsonb).
--  * Result: { status: ok | same | conflict | bad_reason | bad_input | gone, current, last }.
--    "conflict" carries current (the stored values) and last ({ actor, at, reason } of the latest change to that item, when known).
--  * Expected values are required. A save without them is refused as bad_input (a page loaded before this update must be reloaded).
-- Nothing else changes: same limits, same records in staff_actions, same hidden internal rules.

drop function if exists public.staff_economy_set_switch(uuid, text, boolean, text);
drop function if exists public.staff_economy_set_ceiling(uuid, integer, text);
drop function if exists public.staff_rule_update(uuid, text, integer, integer, integer, boolean, text);
drop function if exists public.staff_shop_update(uuid, text, integer, boolean, text);

-- who last changed this, as { actor, at, reason } (or null)
create or replace function public.staff_economy_last(p_action text, p_key text, p_val text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('actor', ap.username, 'at', a.created_at, 'reason', a.reason)
    from public.staff_actions a left join public.profiles ap on ap.id = a.actor
   where a.action = p_action and (p_key is null or a.details->>p_key = p_val)
   order by a.created_at desc limit 1;
$$;

create or replace function public.staff_economy_set_switch(p_actor uuid, p_which text, p_value boolean, p_expected boolean, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_old boolean;
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 200 then return jsonb_build_object('status', 'bad_reason'); end if;
  if p_value is null or p_expected is null or p_which not in ('earning', 'shop') then return jsonb_build_object('status', 'bad_input'); end if;

  select case p_which when 'earning' then earning_enabled else shop_enabled end into v_old
    from public.earning_settings where id for update;
  if v_old is distinct from p_expected then
    return jsonb_build_object('status', 'conflict', 'current', jsonb_build_object('value', v_old),
                              'last', public.staff_economy_last('economy_switch', 'which', p_which));
  end if;
  if v_old = p_value then return jsonb_build_object('status', 'same'); end if;

  if p_which = 'earning' then
    update public.earning_settings set earning_enabled = p_value, updated_at = now() where id;
  else
    update public.earning_settings set shop_enabled = p_value, updated_at = now() where id;
  end if;
  insert into public.staff_actions (actor, action, reason, details)
  values (p_actor, 'economy_switch', v_reason, jsonb_build_object('which', p_which, 'before', v_old, 'after', p_value));
  return jsonb_build_object('status', 'ok');
end;
$$;

create or replace function public.staff_economy_set_ceiling(p_actor uuid, p_value integer, p_expected integer, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_old integer;
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 200 then return jsonb_build_object('status', 'bad_reason'); end if;
  if p_value is null or p_value < 0 or p_value > 2000 or p_expected is null then return jsonb_build_object('status', 'bad_input'); end if;

  select daily_xp_ceiling into v_old from public.earning_settings where id for update;
  if v_old <> p_expected then
    return jsonb_build_object('status', 'conflict', 'current', jsonb_build_object('value', v_old),
                              'last', public.staff_economy_last('economy_ceiling', null, null));
  end if;
  if v_old = p_value then return jsonb_build_object('status', 'same'); end if;

  update public.earning_settings set daily_xp_ceiling = p_value, updated_at = now() where id;
  insert into public.staff_actions (actor, action, reason, details)
  values (p_actor, 'economy_ceiling', v_reason, jsonb_build_object('before', v_old, 'after', p_value));
  return jsonb_build_object('status', 'ok');
end;
$$;

-- p_expected: { xp, deskbits, cap, active } as the person saw them
create or replace function public.staff_rule_update(p_actor uuid, p_event text, p_xp integer, p_deskbits integer,
                                                    p_cap integer, p_active boolean, p_expected jsonb, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  r public.reward_rules;
  v_cur jsonb;
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 200 then return jsonb_build_object('status', 'bad_reason'); end if;
  if p_event in ('shop_purchase', 'admin_grant', 'admin_reversal') then return jsonb_build_object('status', 'gone'); end if;
  if p_xp is null or p_xp < 0 or p_xp > 1000 or p_deskbits is null or p_deskbits < 0 or p_deskbits > 5000
     or p_active is null or p_expected is null or jsonb_typeof(p_expected) <> 'object'
     or not (p_expected ? 'xp' and p_expected ? 'deskbits' and p_expected ? 'cap' and p_expected ? 'active') then
    return jsonb_build_object('status', 'bad_input');
  end if;

  select * into r from public.reward_rules where event_type = p_event for update;
  if not found then return jsonb_build_object('status', 'gone'); end if;
  if r.cap_group is null then
    if p_cap is not null then return jsonb_build_object('status', 'bad_input'); end if;
  else
    if p_cap is null or p_cap < 1 or p_cap > 100 then return jsonb_build_object('status', 'bad_input'); end if;
  end if;

  v_cur := jsonb_build_object('xp', r.xp, 'deskbits', r.deskbits, 'cap', r.daily_cap_count, 'active', r.is_active);
  if v_cur is distinct from jsonb_build_object('xp', p_expected->'xp', 'deskbits', p_expected->'deskbits',
                                               'cap', p_expected->'cap', 'active', p_expected->'active') then
    return jsonb_build_object('status', 'conflict', 'current', v_cur, 'last', public.staff_economy_last('economy_rule', 'rule', p_event));
  end if;

  if (r.xp, r.deskbits, r.daily_cap_count, r.is_active) is not distinct from (p_xp, p_deskbits, p_cap, p_active) then
    return jsonb_build_object('status', 'same');
  end if;

  update public.reward_rules
     set xp = p_xp, deskbits = p_deskbits, daily_cap_count = p_cap, is_active = p_active
   where event_type = p_event;
  insert into public.staff_actions (actor, action, reason, details)
  values (p_actor, 'economy_rule', v_reason, jsonb_build_object('rule', p_event, 'label', r.label,
    'before', v_cur, 'after', jsonb_build_object('xp', p_xp, 'deskbits', p_deskbits, 'cap', p_cap, 'active', p_active)));
  return jsonb_build_object('status', 'ok');
end;
$$;

-- p_expected: { price, active } as the person saw them
create or replace function public.staff_shop_update(p_actor uuid, p_key text, p_price integer, p_active boolean,
                                                    p_expected jsonb, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  i public.shop_items;
  v_cur jsonb;
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 200 then return jsonb_build_object('status', 'bad_reason'); end if;
  if p_price is null or p_price < 1 or p_price > 100000 or p_active is null or p_expected is null
     or jsonb_typeof(p_expected) <> 'object' or not (p_expected ? 'price' and p_expected ? 'active') then
    return jsonb_build_object('status', 'bad_input');
  end if;

  select * into i from public.shop_items where key = p_key for update;
  if not found then return jsonb_build_object('status', 'gone'); end if;

  v_cur := jsonb_build_object('price', i.price, 'active', i.is_active);
  if v_cur is distinct from jsonb_build_object('price', p_expected->'price', 'active', p_expected->'active') then
    return jsonb_build_object('status', 'conflict', 'current', v_cur, 'last', public.staff_economy_last('economy_price', 'item', p_key));
  end if;
  if (i.price, i.is_active) is not distinct from (p_price, p_active) then return jsonb_build_object('status', 'same'); end if;

  update public.shop_items set price = p_price, is_active = p_active where key = p_key;
  insert into public.staff_actions (actor, action, reason, details)
  values (p_actor, 'economy_price', v_reason, jsonb_build_object('item', p_key, 'name', i.name,
    'before', v_cur, 'after', jsonb_build_object('price', p_price, 'active', p_active)));
  return jsonb_build_object('status', 'ok');
end;
$$;

revoke all on function public.staff_economy_last(text, text, text),
  public.staff_economy_set_switch(uuid, text, boolean, boolean, text), public.staff_economy_set_ceiling(uuid, integer, integer, text),
  public.staff_rule_update(uuid, text, integer, integer, integer, boolean, jsonb, text), public.staff_shop_update(uuid, text, integer, boolean, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.staff_economy_last(text, text, text),
  public.staff_economy_set_switch(uuid, text, boolean, boolean, text), public.staff_economy_set_ceiling(uuid, integer, integer, text),
  public.staff_rule_update(uuid, text, integer, integer, integer, boolean, jsonb, text), public.staff_shop_update(uuid, text, integer, boolean, jsonb, text)
  to service_role;

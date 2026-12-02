-- 0069_admin_money_actions: Admin-only money actions with a reason and a record.
-- Decided: claude/Debbie_Admin_Decisions_2026-12-01.md and the "Who can do what" sheet (Admins only:
-- give deskbits by hand, undo a purchase or grant, one slot or item at a time; opening a member record is logged).
-- Chosen by Dani, 2 Dec: a negative balance is allowed (it blocks spending, never removes owned items), and
-- undoing a Desk Finds purchase refunds the deskbits AND removes the item (from their items and their desk).
--
-- What this adds (service role only; the staff functions below are called by the admin-money Edge Function,
-- which allows Admins only):
--  * Deskbits may go below zero. spend_deskbits already refuses when the balance is less than the price.
--  * The ledger rule "a negative deskbits row must have xp_delta = 0" gets one exception: an undo row.
--  * Two rules, paying nothing themselves: admin_grant and admin_reversal (the labels members see in the Desk Log).
--  * A grant can be undone once (unique index on reverses_id). An undo row is dated the SAME community day as the row
--    it undoes, so it never gives anyone extra room under today's daily XP ceiling and it corrects that month's Buddy Boards.
--  * staff_member_search, staff_member_ledger (logs "member_record_open"), staff_give_deskbits, staff_reverse_ledger.
-- Reasons (3 to 200 characters) live only in staff_actions, never in the ledger, so members cannot see them.
-- Not here: XP by hand (not decided), reward values and price editing, earning/shop switches (next).

alter table public.member_progress drop constraint if exists member_progress_deskbits_balance_check;

do $$
declare c text;
begin
  for c in select conname from pg_constraint
            where conrelid = 'public.reward_ledger'::regclass and contype = 'c'
              and pg_get_constraintdef(oid) like '%deskbits_delta >= 0%' loop
    execute format('alter table public.reward_ledger drop constraint %I', c);
  end loop;
end $$;
alter table public.reward_ledger
  add constraint reward_ledger_deskbits_xp_check
  check (deskbits_delta >= 0 or xp_delta = 0 or reverses_id is not null);

create unique index if not exists reward_ledger_one_reversal on public.reward_ledger (reverses_id) where reverses_id is not null;

insert into public.reward_rules (event_type, label, xp, deskbits, is_active) values
  ('admin_grant',    'Deskbits from the team',  0, 0, true),
  ('admin_reversal', 'Correction by the team',  0, 0, true)
on conflict (event_type) do nothing;

-- Find a member by name (at most 10).
create or replace function public.staff_member_search(p_q text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.username, 'avatar_url', p.avatar_url) order by p.username), '[]'::jsonb)
  from (select id, username, avatar_url from public.profiles
         where is_member and char_length(btrim(coalesce(p_q, ''))) >= 2
           and username ilike '%' || replace(replace(replace(btrim(p_q), '\', '\\'), '%', '\%'), '_', '\_') || '%'
         order by username limit 10) p;
$$;

-- A member's totals and their 60 newest ledger rows. Opening a record is logged (who, when, which member).
create or replace function public.staff_member_ledger(p_actor uuid, p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_name text;
  v_prog public.member_progress;
  v_rows jsonb;
begin
  select username into v_name from public.profiles where id = p_user and is_member;
  if not found then return jsonb_build_object('status', 'missing'); end if;

  insert into public.staff_actions (actor, action, target) values (p_actor, 'member_record_open', p_user);

  select * into v_prog from public.member_progress where user_id = p_user;
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', l.id, 'label', coalesce(r.label, l.event_type), 'event_type', l.event_type,
      'xp', l.xp_delta, 'deskbits', l.deskbits_delta, 'payout', l.payout, 'day', l.community_day, 'at', l.created_at,
      'is_undo', l.reverses_id is not null,
      'undone', exists (select 1 from public.reward_ledger u where u.reverses_id = l.id),
      'item', l.meta->>'item',
      'can_undo', l.reverses_id is null and (l.xp_delta <> 0 or l.deskbits_delta <> 0)
                  and not exists (select 1 from public.reward_ledger u where u.reverses_id = l.id)
    ) order by l.created_at desc), '[]'::jsonb)
    into v_rows
    from (select * from public.reward_ledger where user_id = p_user order by created_at desc limit 60) l
    left join public.reward_rules r on r.event_type = l.event_type;

  return jsonb_build_object('status', 'ok', 'name', v_name,
    'xp_total', coalesce(v_prog.xp_total, 0), 'deskbits_balance', coalesce(v_prog.deskbits_balance, 0), 'rows', v_rows);
end;
$$;

-- Give deskbits by hand (1 to 25,000; not to yourself). Never XP. Returns ok / bad_amount / bad_reason / self / not_member.
create or replace function public.staff_give_deskbits(p_actor uuid, p_user uuid, p_amount integer, p_reason text) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_rule public.reward_rules;
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 200 then return 'bad_reason'; end if;
  if p_amount is null or p_amount < 1 or p_amount > 25000 then return 'bad_amount'; end if;
  if p_actor = p_user then return 'self'; end if;
  if not exists (select 1 from public.profiles where id = p_user and is_member) then return 'not_member'; end if;

  insert into public.member_progress (user_id) values (p_user) on conflict (user_id) do nothing;
  perform 1 from public.member_progress where user_id = p_user for update;

  select * into v_rule from public.reward_rules where event_type = 'admin_grant';
  insert into public.reward_ledger (user_id, event_type, source_key, xp_delta, deskbits_delta, payout, cap_group, community_day, rule_version, meta)
  values (p_user, 'admin_grant', 'admin:' || gen_random_uuid(), 0, p_amount, 'paid', null, public.community_today(), v_rule.version,
          jsonb_build_object('admin', true));
  update public.member_progress set deskbits_balance = deskbits_balance + p_amount, updated_at = now() where user_id = p_user;

  insert into public.staff_actions (actor, action, target, reason, details)
  values (p_actor, 'give_deskbits', p_user, v_reason, jsonb_build_object('amount', p_amount));
  return 'ok';
end;
$$;

-- Undo one ledger row. A purchase also loses the item. Returns { status } where status is
-- ok / gone / is_undo / already / nothing / xp_short / bad_reason.
create or replace function public.staff_reverse_ledger(p_actor uuid, p_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  l public.reward_ledger;
  v_xp bigint;
  v_rule public.reward_rules;
  v_item text;
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 200 then return jsonb_build_object('status', 'bad_reason'); end if;

  select * into l from public.reward_ledger where id = p_id for update;
  if not found then return jsonb_build_object('status', 'gone'); end if;
  if l.reverses_id is not null then return jsonb_build_object('status', 'is_undo'); end if;
  if exists (select 1 from public.reward_ledger where reverses_id = l.id) then return jsonb_build_object('status', 'already'); end if;
  if l.xp_delta = 0 and l.deskbits_delta = 0 then return jsonb_build_object('status', 'nothing'); end if;

  insert into public.member_progress (user_id) values (l.user_id) on conflict (user_id) do nothing;
  select xp_total into v_xp from public.member_progress where user_id = l.user_id for update;
  if l.xp_delta > v_xp then return jsonb_build_object('status', 'xp_short'); end if;

  v_item := case when l.event_type = 'shop_purchase' then l.meta->>'item' end;
  select * into v_rule from public.reward_rules where event_type = 'admin_reversal';

  insert into public.reward_ledger (user_id, event_type, source_key, xp_delta, deskbits_delta, payout, cap_group, community_day, rule_version, reverses_id, meta)
  values (l.user_id, 'admin_reversal', 'reverse:' || l.id, -l.xp_delta, -l.deskbits_delta, 'paid', null, l.community_day, v_rule.version, l.id,
          jsonb_build_object('admin', true) || case when v_item is not null then jsonb_build_object('item', v_item) else '{}'::jsonb end);

  update public.member_progress
     set xp_total = xp_total - l.xp_delta, deskbits_balance = deskbits_balance - l.deskbits_delta, updated_at = now()
   where user_id = l.user_id;

  if v_item is not null then
    delete from public.member_items where user_id = l.user_id and item_key = 'find:' || v_item;
    -- take it off their desk and off any buddy wearing it
    update public.desk_layouts set layout = jsonb_set(layout, '{decor}', (
        select coalesce(jsonb_object_agg(k, case when v = to_jsonb(v_item) then to_jsonb(''::text) else v end), '{}'::jsonb)
          from jsonb_each(layout->'decor') as e(k, v))), updated_at = now()
     where user_id = l.user_id and jsonb_typeof(layout->'decor') = 'object';
    update public.desk_layouts set layout = jsonb_set(layout, '{wardrobe}', (
        select coalesce(jsonb_object_agg(b, (
                 select coalesce(jsonb_object_agg(s, iv) filter (where iv <> to_jsonb(v_item)), '{}'::jsonb)
                   from jsonb_each(bv) as x(s, iv))), '{}'::jsonb)
          from jsonb_each(layout->'wardrobe') as w(b, bv) where jsonb_typeof(bv) = 'object')), updated_at = now()
     where user_id = l.user_id and jsonb_typeof(layout->'wardrobe') = 'object';
  end if;

  insert into public.staff_actions (actor, action, target, reason, details)
  values (p_actor, 'ledger_undo', l.user_id, v_reason,
          jsonb_build_object('ledger_id', l.id, 'event_type', l.event_type, 'xp', l.xp_delta, 'deskbits', l.deskbits_delta, 'item', v_item));
  return jsonb_build_object('status', 'ok');
end;
$$;

revoke all on function public.staff_member_search(text), public.staff_member_ledger(uuid, uuid),
  public.staff_give_deskbits(uuid, uuid, integer, text), public.staff_reverse_ledger(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.staff_member_search(text), public.staff_member_ledger(uuid, uuid),
  public.staff_give_deskbits(uuid, uuid, integer, text), public.staff_reverse_ledger(uuid, uuid, text) to service_role;

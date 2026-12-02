-- 0071_admin_member_record: the Admin member record (one member, one page). Admins only; no Mod access (Dani, 2 Dec).
-- Decided: claude/Debbie_Admin_Decisions_2026-12-01.md (opening a member record is logged: who and when, no reason needed to look).
--
--  * staff_member_record(actor, user): logs "member_record_open" ONCE, then returns the record:
--      who they are (name, avatar, member since, Mod/Admin flags), their totals, what they own (Desk Finds and buddies, with when
--      and how they got each), any Desk Sticky restriction, how many of their stickies were removed by a Mod, what staff did about them
--      (last 30, with the reason), and their latest 60 reward-log entries.
--  * staff_member_ledger no longer logs. The page reloads it after a change, and a reload is not a new "record opened".
-- Deliberately NOT here (private, never visible to Admins): private goals, journals, private photos, Buddybook photos, payment
-- details, sticky text, Discord ID. The page says so.

create or replace function public.staff_member_ledger(p_actor uuid, p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_name text;
  v_prog public.member_progress;
  v_rows jsonb;
begin
  select username into v_name from public.profiles where id = p_user and is_member;
  if not found then return jsonb_build_object('status', 'missing'); end if;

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

create or replace function public.staff_member_record(p_actor uuid, p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  p public.profiles;
  v_ledger jsonb;
begin
  select * into p from public.profiles where id = p_user and is_member;
  if not found then return jsonb_build_object('status', 'missing'); end if;

  insert into public.staff_actions (actor, action, target) values (p_actor, 'member_record_open', p_user);

  v_ledger := public.staff_member_ledger(p_actor, p_user);

  return v_ledger || jsonb_build_object(
    'avatar_url', p.avatar_url,
    'member_since', p.created_at,
    'is_mod', p.is_mod,
    'is_admin', p.is_admin,
    'items', coalesce((select jsonb_agg(jsonb_build_object('key', i.item_key, 'source', i.source, 'at', i.granted_at)
                                        order by i.granted_at desc)
                         from (select * from public.member_items where user_id = p_user order by granted_at desc limit 300) i), '[]'::jsonb),
    'sticky_restriction', (select jsonb_build_object('until_at', r.until_at, 'since', r.created_at, 'reason', r.reason)
                             from public.sticky_restrictions r
                            where r.member = p_user and r.lifted_at is null and (r.until_at is null or r.until_at > now())
                            order by r.created_at desc limit 1),
    'stickies_removed', (select count(*) from public.desk_stickies where sender = p_user and removed_by_mod),
    'staff_history', coalesce((select jsonb_agg(jsonb_build_object(
          'at', a.created_at, 'actor', ap.username, 'action', a.action, 'reason', a.reason) order by a.created_at desc)
        from (select * from public.staff_actions
               where target = p_user and action <> 'member_record_open' order by created_at desc limit 30) a
        left join public.profiles ap on ap.id = a.actor), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.staff_member_ledger(uuid, uuid), public.staff_member_record(uuid, uuid) from public, anon, authenticated;
grant execute on function public.staff_member_ledger(uuid, uuid), public.staff_member_record(uuid, uuid) to service_role;

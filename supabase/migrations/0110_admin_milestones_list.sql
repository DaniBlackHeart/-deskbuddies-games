-- 0110_admin_milestones_list: (1) fixes the Desk Buddies count on the Members record, (2) the read-only list behind Milestones and Keepsakes.
--
--  (1) Buddies are stored in member_items as "companion:<key>" (0029, 0039), not "buddy:<key>". 0109 counted the wrong prefix, so the
--      Desk Buddies count on the Members record would always have read 0. staff_member_overview is redefined with the right prefix.
--  (2) staff_milestones_list(): Keepsake cards with their bronze, silver and gold steps (threshold, and how many members earned each),
--      stamps and buddies, with counts only (never who). What a step pays is the reward rule with the same key as the step, edited in
--      the existing admin-economy "rule" action. Admins only (the function checks); no table is written here.

create or replace function public.staff_member_overview(p_actor uuid, p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  p public.profiles;
  v_prog public.member_progress;
  v_today date := (now() at time zone 'Asia/Manila')::date;
  v_cur int; v_best int; v_last date;
begin
  select * into p from public.profiles where id = p_user;
  if not found then return jsonb_build_object('status', 'missing'); end if;

  insert into public.staff_actions (actor, action, target) values (p_actor, 'member_record_open', p_user);

  select * into v_prog from public.member_progress where user_id = p_user;

  select max(checkin_date) into v_last from public.daily_checkins where user_id = p_user;
  with d as (select checkin_date, checkin_date - (row_number() over (order by checkin_date))::int as g
               from public.daily_checkins where user_id = p_user),
       runs as (select count(*)::int as n, max(checkin_date) as last_day from d group by g)
  select (select max(n) from runs),
         (select n from runs where last_day >= v_today - 1 order by last_day desc limit 1)
    into v_best, v_cur;

  return jsonb_build_object(
    'status', 'ok',
    'id', p.id,
    'name', p.username,
    'avatar_url', p.avatar_url,
    'discord_id', p.discord_id,
    'is_mod', p.is_mod,
    'is_admin', p.is_admin,
    'in_server', p.is_member,
    'confirmed_at', p.membership_verified_at,
    'first_opened', p.created_at,
    'last_checkin', v_last,
    'progress', case when v_prog.user_id is null then null else jsonb_build_object(
        'level', public.level_for_xp(v_prog.xp_total), 'xp', v_prog.xp_total, 'deskbits', v_prog.deskbits_balance) end,
    'streak', jsonb_build_object('now', coalesce(v_cur, 0), 'best', coalesce(v_best, 0)),
    'owned', jsonb_build_object(
        'buddies', (select count(*) from public.member_items where user_id = p_user and item_key like 'companion:%'),
        'finds',   (select count(*) from public.member_items where user_id = p_user and item_key like 'find:%'),
        'avatar_parts', (select count(*) from public.member_items where user_id = p_user and item_key like 'avatar:%'),
        'trophies', (select count(*) from public.member_trophies where user_id = p_user))
  );
end;
$$;

create or replace function public.staff_milestones_list() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'cards', coalesce((select jsonb_agg(jsonb_build_object(
        'key', c.key, 'category', c.category, 'name', c.name, 'counts_text', c.counts_text, 'is_live', c.is_live,
        'steps', coalesce((select jsonb_agg(jsonb_build_object(
              'step_key', s.step_key, 'tier', s.tier, 'threshold', s.threshold,
              'earned', (select count(*) from public.keepsake_earned e where e.step_key = s.step_key))
            order by s.threshold) from public.keepsake_steps s where s.card_key = c.key), '[]'::jsonb))
        order by c.sort) from public.keepsake_cards c), '[]'::jsonb),
    'stamps', coalesce((select jsonb_agg(jsonb_build_object(
        'key', d.key, 'name', d.name, 'earned_line', d.earned_line, 'is_live', d.is_live,
        'earned', (select count(*) from public.member_stamps m where m.stamp_key = d.key)) order by d.sort)
        from public.stamp_defs d), '[]'::jsonb),
    'buddies', coalesce((select jsonb_agg(jsonb_build_object(
        'key', b.key, 'name', b.name, 'hint', b.hint,
        'owned', (select count(*) from public.member_items i where i.item_key = 'companion:' || b.key)) order by b.sort)
        from public.buddy_defs b), '[]'::jsonb));
$$;

revoke all on function public.staff_member_overview(uuid, uuid), public.staff_milestones_list() from public, anon, authenticated;
grant execute on function public.staff_member_overview(uuid, uuid), public.staff_milestones_list() to service_role;

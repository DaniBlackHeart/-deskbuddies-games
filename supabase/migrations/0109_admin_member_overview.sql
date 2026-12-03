-- 0109_admin_member_overview: the read-only Members record from the design "Debbie | Admin and back-end views" (Member record).
-- Admins only (the admin-money function checks that on every call). Changes nothing about balances or items.
--
--  * staff_member_search now also finds people who have left the server (is_member = false), so "Left the server" can show.
--    It still returns at most 10 and says how many matched in total, so nothing is cut off silently.
--  * staff_member_overview(actor, user): one fixed list of columns (never select *), so a later column cannot leak into the page.
--    Opening a record is logged once (who, when), as before. No reason is needed just to look.
--    Values that are not set up come back as null (shown as "not set up"), never as zero activity.
--  * Not here, on purpose: private goals, journals, habit logs, photos, payment details, Desk Log private lines, sticky text.

create or replace function public.staff_member_search(p_q text) returns jsonb
language sql stable security definer set search_path = public as $$
  with m as (
    select id, username, avatar_url, is_member from public.profiles
     where char_length(btrim(coalesce(p_q, ''))) >= 2
       and username ilike '%' || replace(replace(replace(btrim(p_q), '\', '\\'), '%', '\%'), '_', '\_') || '%'
  )
  select jsonb_build_object(
    'total', (select count(*) from m),
    'members', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.username, 'avatar_url', x.avatar_url,
                                                            'state', case when x.is_member then 'member' else 'left' end)
                                          order by x.username)
                           from (select * from m order by username limit 10) x), '[]'::jsonb));
$$;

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
        'buddies', (select count(*) from public.member_items where user_id = p_user and item_key like 'buddy:%'),
        'finds',   (select count(*) from public.member_items where user_id = p_user and item_key like 'find:%'),
        'avatar_parts', (select count(*) from public.member_items where user_id = p_user and item_key like 'avatar:%'),
        'trophies', (select count(*) from public.member_trophies where user_id = p_user))
  );
end;
$$;

revoke all on function public.staff_member_search(text), public.staff_member_overview(uuid, uuid) from public, anon, authenticated;
grant execute on function public.staff_member_search(text), public.staff_member_overview(uuid, uuid) to service_role;

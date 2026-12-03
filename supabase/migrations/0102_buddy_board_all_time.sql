-- 0102: Buddy Boards Overall gets an "All time" view (Buddy XP earned since the start).
-- Only the Overall board has it. The game, Brain Break, habit and community boards are monthly seasons and
-- stay that way. Same rules as the monthly Overall: hidden members are left out and everyone below moves up,
-- only a name, avatar, total, rank and "you" flag leave the database, ties share a place, top ten shown.
--
-- Reads the same reward_ledger as the monthly board, so reversals (negative XP) count. When the Noctaly
-- conversion credit is built it must be recorded so it can be left out here ("Excluded from leaderboards" in
-- the conversion draft); nothing like it exists in the ledger yet, so nothing is excluded today.
--
-- p_period: 'this' | 'last' | 'all'. For 'all', month_start comes back null.

create or replace function public.buddy_board_overall(p_user_id uuid, p_period text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_this_start date := date_trunc('month', (now() at time zone 'Asia/Manila'))::date;
  v_start date;
  v_end date;
  v_hidden boolean;
  v_rows jsonb;
  v_you jsonb;
begin
  if p_period not in ('this', 'last', 'all') then
    raise exception 'bad period';
  end if;
  if p_period = 'this' then
    v_start := v_this_start;
    v_end := (v_this_start + interval '1 month')::date;
  elsif p_period = 'last' then
    v_start := (v_this_start - interval '1 month')::date;
    v_end := v_this_start;
  end if;   -- 'all': no bounds

  v_hidden := coalesce((select not s.show_on_boards from member_settings s where s.user_id = p_user_id), false);

  with totals as (
    select l.user_id, sum(l.xp_delta)::bigint as v
    from reward_ledger l
    join profiles p on p.id = l.user_id and p.is_member
    left join member_settings s on s.user_id = l.user_id
    where (v_start is null or (l.community_day >= v_start and l.community_day < v_end))
      and coalesce(s.show_on_boards, true)
    group by l.user_id
    having sum(l.xp_delta) > 0
  ),
  ranked as (
    select t.user_id, t.v, rank() over (order by t.v desc) as rnk from totals t
  ),
  shown as (
    select r.user_id, r.v, r.rnk from ranked r order by r.rnk, r.user_id limit 10
  )
  select
    (select coalesce(jsonb_agg(jsonb_build_object(
              'rank', sh.rnk, 'name', p.username, 'avatar_url', p.avatar_url,
              'value', sh.v, 'is_you', sh.user_id = p_user_id) order by sh.rnk, sh.user_id), '[]'::jsonb)
       from shown sh join profiles p on p.id = sh.user_id),
    (select jsonb_build_object('rank', r.rnk, 'value', r.v)
       from ranked r
       where r.user_id = p_user_id and r.user_id not in (select user_id from shown))
  into v_rows, v_you;

  return jsonb_build_object(
    'period', p_period,
    'month_start', v_start,
    'hidden', v_hidden,
    'rows', v_rows,
    'you', v_you
  );
end;
$$;

revoke all on function public.buddy_board_overall(uuid, text) from public, anon, authenticated;

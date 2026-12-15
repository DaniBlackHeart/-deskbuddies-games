-- Buddy Boards: In Between and Bomb Party boards on the Games tab (Debbie Buddy Boards design, 16 Dec 2026).
-- Same season-points rule as the other game boards: finished game and win rows from the reward ledger
-- (source keys game:in_between:<session> and game:bomb_party:<session>), players only, hosts left out.
-- Only the board lists in three functions change; the rest of each body is copied unchanged from its latest version
-- (buddy_board_values from 0095, buddy_boards_overview from 0104, buddy_board_podium from 0095).
-- Safe to run twice. Nothing is paid and no data changes.

create or replace function public.buddy_board_values(p_board text, p_start date, p_end date)
returns table (user_id uuid, k1 numeric, k2 numeric, v bigint, v2 bigint)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_today date := public.community_today();
begin
  if p_board = 'five_tiles' then
    return query select a.user_id, a.guess_count::numeric, extract(epoch from (a.finished_at - a.started_at)) * 1000,
                        a.guess_count::bigint, (extract(epoch from (a.finished_at - a.started_at)) * 1000)::bigint
                   from daily.puzzle_attempts a where a.puzzle_date = v_today and a.status = 'solved';
  elsif p_board = 'minute_quiz' then
    return query select a.user_id, extract(epoch from (a.finished_at - a.started_at)) * 1000, 0::numeric,
                        (extract(epoch from (a.finished_at - a.started_at)) * 1000)::bigint, null::bigint
                   from daily.trivia_attempts a where a.trivia_date = v_today and a.status = 'correct';
  elsif p_board = 'letter_shuffle' then
    return query select a.user_id, a.solve_ms::numeric, 0::numeric, a.solve_ms::bigint, null::bigint
                   from daily.anagram_attempts a where a.anagram_date = v_today and a.status = 'solved';
  elsif p_board = 'number_nook' then
    return query select a.user_id, a.solve_ms::numeric, 0::numeric, a.solve_ms::bigint, null::bigint
                   from daily.sudoku_attempts a where a.sudoku_date = v_today and a.status = 'solved';
  elsif p_board = 'word_hunt' then
    return query select a.user_id, a.solve_ms::numeric, 0::numeric, a.solve_ms::bigint, null::bigint
                   from daily.word_search_attempts a where a.search_date = v_today and a.status = 'solved';
  elsif p_board = 'focus_days' then
    return query select f.user_id, -count(distinct f.community_day)::numeric, 0::numeric, count(distinct f.community_day)::bigint, null::bigint
                   from focus_blocks f
                  where f.status = 'completed' and f.community_day >= p_start and f.community_day < p_end
                  group by f.user_id;
  elsif p_board = 'streaks' then
    return query
      with ck as (select distinct c.user_id as uid, c.checkin_date as d from daily_checkins c),
      runs as (select uid, d, d - (row_number() over (partition by uid order by d))::int as grp from ck),
      r as (select uid, count(*) as c, max(d) as last_d from runs group by uid, grp)
      select r.uid, -r.c::numeric, 0::numeric, r.c::bigint, null::bigint from r where r.last_d >= v_today - 1;
  elsif p_board = 'quests' then
    return query select q.user_id, -count(*)::numeric, 0::numeric, count(*)::bigint, null::bigint
                   from side_quest_done q where q.done_on >= p_start and q.done_on < p_end group by q.user_id;
  elsif p_board = 'stickies_left' then
    return query select s.sender, -count(*)::numeric, 0::numeric, count(*)::bigint, null::bigint
                   from desk_stickies s
                  where public.community_day_of(s.created_at) >= p_start and public.community_day_of(s.created_at) < p_end
                  group by s.sender;
  elsif p_board = 'events_joined' then
    return query select e.user_id, -count(*)::numeric, 0::numeric, count(*)::bigint, null::bigint
                   from event_checkins e
                  where public.community_day_of(e.created_at) >= p_start and public.community_day_of(e.created_at) < p_end
                  group by e.user_id;
  elsif p_board = 'buddies' then
    return query select m.user_id, -count(*)::numeric, 0::numeric, count(*)::bigint, null::bigint
                   from member_items m where m.item_key like 'companion:%' group by m.user_id;
  elsif p_board = 'overall' then
    return query select l.user_id, -sum(l.xp_delta)::numeric, 0::numeric, sum(l.xp_delta)::bigint, null::bigint
                   from reward_ledger l
                  where l.community_day >= p_start and l.community_day < p_end
                  group by l.user_id having sum(l.xp_delta) > 0;
  elsif p_board in ('game_uno','game_feud','game_trivia','game_impostor','game_wheel','game_rebus','game_in_between','game_bomb_party') then
    -- Season points for one game: finished games and wins, from the reward ledger (the server wrote those
    -- rows, so nothing here trusts the browser). Capped rows still count: caps limit pay, not play.
    return query
      select g.user_id, -sum(bp.points)::numeric, -(count(*) filter (where g.event_type = 'game_win_bonus'))::numeric,
             sum(bp.points)::bigint, (count(*) filter (where g.event_type = 'game_win_bonus'))::bigint
        from public.buddy_board_game_events(substr(p_board, 6), p_start, p_end) g
        join public.buddy_board_points bp on bp.event_type = g.event_type
       group by g.user_id;
  elsif p_board = 'games_played' then
    return query
      select g.user_id, -count(*)::numeric, 0::numeric, count(*)::bigint, null::bigint
        from public.buddy_board_game_events(null, p_start, p_end) g
       where g.event_type = 'game_session_finished'
       group by g.user_id;
  else
    raise exception 'unknown board';
  end if;
end;
$$;

create or replace function public.buddy_boards_overview(p_user_id uuid, p_period text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_this date := date_trunc('month', public.community_today()::timestamp)::date;
  v_start date;
  v_end date;
  v_all boolean := p_period = 'all';
  v_hidden boolean;
  v_places jsonb := '[]'::jsonb;
  v_b text;
  v_rank bigint;
  v_stats jsonb;
begin
  if p_period not in ('this', 'last', 'all') then raise exception 'bad period'; end if;
  if p_period = 'this' then v_start := v_this; v_end := (v_this + interval '1 month')::date;
  elsif p_period = 'last' then v_start := (v_this - interval '1 month')::date; v_end := v_this;
  else v_start := date '2000-01-01'; v_end := date '2100-01-01'; end if;

  v_hidden := coalesce((select not s.show_on_boards from member_settings s where s.user_id = p_user_id), false);

  if not v_hidden then
    foreach v_b in array array['five_tiles','minute_quiz','letter_shuffle','number_nook','word_hunt',
                               'focus_days','streaks','quests','stamps','stickies_left','events_joined','buddies',
                               'feed_days','reacts_given',
                               'game_uno','game_feud','game_trivia','game_impostor','game_wheel','game_rebus','game_in_between','game_bomb_party','games_played'] loop
      continue when v_all and v_b = 'streaks';
      select r.rnk into v_rank from (
        select b.user_id, rank() over (order by b.k1, b.k2) as rnk
          from public.buddy_board_values_for(v_b, v_start, v_end, v_all) b
          join profiles p on p.id = b.user_id and p.is_member
          left join member_settings s on s.user_id = b.user_id
         where coalesce(s.show_on_boards, true)
      ) r where r.user_id = p_user_id;
      if v_rank is not null then
        v_places := v_places || jsonb_build_array(jsonb_build_object('board', v_b, 'rank', v_rank));
      end if;
    end loop;
  end if;

  v_stats := jsonb_build_object(
    'focus_blocks', (select count(*) from focus_blocks f where f.status = 'completed' and f.community_day >= v_start and f.community_day < v_end),
    'check_ins',    (select count(*) from daily_checkins c where c.checkin_date >= v_start and c.checkin_date < v_end),
    'quests',       (select count(*) from side_quest_done q where q.done_on >= v_start and q.done_on < v_end),
    'stickies',     (select count(*) from desk_stickies s where public.community_day_of(s.created_at) >= v_start and public.community_day_of(s.created_at) < v_end),
    'events',       (select count(*) from event_checkins e where public.community_day_of(e.created_at) >= v_start and public.community_day_of(e.created_at) < v_end),
    'games',        (select count(*) from public.buddy_board_game_events(null, v_start, v_end) g where g.event_type = 'game_session_finished')
  );

  return jsonb_build_object('month_start', case when v_all then null else v_start end, 'hidden', v_hidden, 'places', v_places, 'stats', v_stats);
end;
$$;

create or replace function public.buddy_board_podium(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_this date := date_trunc('month', public.community_today()::timestamp)::date;
  v_start date := (date_trunc('month', public.community_today()::timestamp) - interval '1 month')::date;
  v_b text;
  v_rows jsonb;
  v_out jsonb := '[]'::jsonb;
  v_hidden boolean := coalesce((select not s.show_on_boards from member_settings s where s.user_id = p_user_id), false);
begin
  foreach v_b in array array['overall','game_uno','game_feud','game_trivia','game_impostor','game_wheel','game_rebus','game_in_between','game_bomb_party',
                             'focus_days','quests','stickies_left','events_joined','games_played'] loop
    with vals as (
      select b.* from public.buddy_board_values(v_b, v_start, v_this) b
      join profiles p on p.id = b.user_id and p.is_member
      left join member_settings s on s.user_id = b.user_id
      where coalesce(s.show_on_boards, true)
    ),
    ranked as (select x.*, rank() over (order by x.k1, x.k2) as rnk from vals x)
    select coalesce(jsonb_agg(jsonb_build_object(
             'rank', r.rnk, 'name', p.username, 'avatar_url', p.avatar_url,
             'value', r.v, 'value2', r.v2, 'is_you', r.user_id = p_user_id) order by r.rnk, r.user_id), '[]'::jsonb)
      into v_rows
      from ranked r join profiles p on p.id = r.user_id
     where r.rnk <= 3;
    if jsonb_array_length(v_rows) > 0 then
      v_out := v_out || jsonb_build_array(jsonb_build_object('board', v_b, 'rows', v_rows));
    end if;
  end loop;
  return jsonb_build_object('month_start', v_start, 'hidden', v_hidden, 'boards', v_out);
end;
$$;

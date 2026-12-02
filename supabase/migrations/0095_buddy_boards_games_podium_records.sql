-- 0095_buddy_boards_games_podium_records: unlock the Games tab, Games played, Last month's podium and Your records.
--
-- Everything here is read-only and computed live from tables that already exist. Nothing is stored and nothing is paid
-- (placing rewards stay off; they still need Rika's yes).
--  * Games tab: one board per game (UNO, Family Feud, Trivia Night, Impostor WHO?, Wheel of Fortune, Type What You See).
--    Season points = finished games + wins, read from reward_ledger rows the server wrote (game_session_finished and
--    game_win_bonus; source keys game:<game>:<session>[:win]). Capped rows still count. The host's own row does not.
--    Only games since the rewards went on (0091) have rows, so the boards fill in from there. No history is back-filled.
--  * Games played (Community tab): finished games across all six, win or lose.
--  * Last month's podium: top three places (ties share a place) on every monthly board, for the month that just closed.
--    Computed from the same boards, not stored, so a member who later hides leaves it, same as every other board.
--  * Your records: the caller's own all-time bests. Returned for the caller only, never for anyone else.
-- Season points are PROVISIONAL sample values in buddy_board_points (finished game 1, win +2); change them with an update,
-- no deploy needed. Same rules as every board: members only, hidden members left out, only member-visible fields leave
-- the database (a name, an avatar, numbers, a rank, a "you" flag; never a user id).

create table if not exists public.buddy_board_points (
  event_type text primary key check (event_type in ('game_session_finished', 'game_win_bonus')),
  points     integer not null check (points >= 0)
);
alter table public.buddy_board_points enable row level security; -- no policies: only the service role reads it
insert into public.buddy_board_points (event_type, points) values ('game_session_finished', 1), ('game_win_bonus', 2)
  on conflict (event_type) do nothing;

-- Finished-game and win rows from the ledger for one game (null = all games) in a date range. Players only; hosts are left out.
create or replace function public.buddy_board_game_events(p_game text, p_start date, p_end date)
returns table (user_id uuid, event_type text)
language sql
stable
security definer
set search_path = public
as $$
  select l.user_id, l.event_type
    from reward_ledger l
   where l.event_type in ('game_session_finished', 'game_win_bonus')
     and l.reverses_id is null
     and not exists (select 1 from reward_ledger r where r.reverses_id = l.id)
     and split_part(l.source_key, ':', 1) = 'game'
     and (p_game is null or split_part(l.source_key, ':', 2) = p_game)
     and coalesce(l.meta->>'role', 'player') <> 'host'
     and l.community_day >= p_start and l.community_day < p_end;
$$;
revoke all on function public.buddy_board_game_events(text, date, date) from public, anon, authenticated;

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
  elsif p_board in ('game_uno','game_feud','game_trivia','game_impostor','game_wheel','game_rebus') then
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
revoke all on function public.buddy_board_values(text, date, date) from public, anon, authenticated;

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
  v_hidden boolean;
  v_places jsonb := '[]'::jsonb;
  v_b text;
  v_rank bigint;
  v_stats jsonb;
begin
  if p_period not in ('this', 'last') then raise exception 'bad period'; end if;
  if p_period = 'this' then v_start := v_this; v_end := (v_this + interval '1 month')::date;
  else v_start := (v_this - interval '1 month')::date; v_end := v_this; end if;

  v_hidden := coalesce((select not s.show_on_boards from member_settings s where s.user_id = p_user_id), false);

  if not v_hidden then
    foreach v_b in array array['five_tiles','minute_quiz','letter_shuffle','number_nook','word_hunt',
                               'focus_days','streaks','quests','stickies_left','events_joined','buddies',
                               'game_uno','game_feud','game_trivia','game_impostor','game_wheel','game_rebus','games_played'] loop
      select r.rnk into v_rank from (
        select b.user_id, rank() over (order by b.k1, b.k2) as rnk
          from public.buddy_board_values(v_b, v_start, v_end) b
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

  return jsonb_build_object('month_start', v_start, 'hidden', v_hidden, 'places', v_places, 'stats', v_stats);
end;
$$;
revoke all on function public.buddy_boards_overview(uuid, text) from public, anon, authenticated;

-- Last month's podium: for every monthly board, the places 1 to 3 of the month that just closed (ties share a place).
-- Returns { month_start, hidden, boards: [{ board, rows: [{rank,name,avatar_url,value,value2,is_you}] }] }, boards with nobody left out.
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
  foreach v_b in array array['overall','game_uno','game_feud','game_trivia','game_impostor','game_wheel','game_rebus',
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
revoke all on function public.buddy_board_podium(uuid) from public, anon, authenticated;

-- Your records: the caller's own all-time bests. Null where there is nothing yet. Only ever about p_user_id.
create or replace function public.buddy_board_records(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_streak bigint;
  v_focus bigint;
  v_played bigint;
  v_won bigint;
  v_tiles jsonb;
begin
  select max(c) into v_streak from (
    select count(*) as c from (
      select d, d - (row_number() over (order by d))::int as grp
        from (select distinct checkin_date as d from daily_checkins where user_id = p_user_id) x
    ) y group by grp
  ) z;
  select count(*) into v_focus from focus_blocks where user_id = p_user_id and status = 'completed';
  select count(*) filter (where g.event_type = 'game_session_finished'), count(*) filter (where g.event_type = 'game_win_bonus')
    into v_played, v_won
    from public.buddy_board_game_events(null, date '2000-01-01', date '2100-01-01') g where g.user_id = p_user_id;
  select jsonb_build_object('guesses', a.guess_count, 'ms', (extract(epoch from (a.finished_at - a.started_at)) * 1000)::bigint)
    into v_tiles
    from daily.puzzle_attempts a
   where a.user_id = p_user_id and a.status = 'solved'
   order by a.guess_count, a.finished_at - a.started_at limit 1;

  return jsonb_build_object(
    'longest_streak', v_streak,
    'focus_blocks', v_focus,
    'games_played', v_played,
    'games_won', v_won,
    'five_tiles', v_tiles,
    'minute_quiz_ms', (select min((extract(epoch from (finished_at - started_at)) * 1000)::bigint) from daily.trivia_attempts where user_id = p_user_id and status = 'correct'),
    'letter_shuffle_ms', (select min(solve_ms) from daily.anagram_attempts where user_id = p_user_id and status = 'solved'),
    'number_nook_ms', (select min(solve_ms) from daily.sudoku_attempts where user_id = p_user_id and status = 'solved'),
    'word_hunt_ms', (select min(solve_ms) from daily.word_search_attempts where user_id = p_user_id and status = 'solved')
  );
end;
$$;
revoke all on function public.buddy_board_records(uuid) from public, anon, authenticated;

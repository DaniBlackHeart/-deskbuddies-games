-- 0103: "All time" for the Games, Brain Breaks, Focus and habits and Community boards (Overall got it in 0102).
-- Read-only, computed live from the same tables, same rules as every board: members only, hidden members left
-- out (everyone below moves up), only a name, avatar, numbers, a rank and a "you" flag leave the database.
--
-- What "all time" means per board (provisional, easy to change here):
--   * Games (six boards): season points over every game since rewards went on (0091). Finished game + win points
--     come from buddy_board_points, same as the monthly boards. No history before that is back-filled.
--   * Brain Breaks (five boards): daily puzzles SOLVED, counted over all days. The monthly/daily view ranks the
--     fastest solve of the day; a lifetime "fastest ever" would compare easy days with hard ones (Number Nook's
--     level changes daily), so the lifetime board counts solves instead.
--   * Focus days, Quests finished, Stickies left, Events joined, Games played: the same counts over all dates.
--   * Buddies collected: already lifetime, unchanged.
--   * Daily streaks: NO all-time view. The design decision is "current run only, not a record to beat".
--     Asking for it raises an error; the site shows an explanation card instead.

-- Lifetime solves for the five daily puzzles.
create or replace function public.buddy_board_values_all(p_board text)
returns table (user_id uuid, k1 numeric, k2 numeric, v bigint, v2 bigint)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if p_board = 'five_tiles' then
    return query select a.user_id, -count(*)::numeric, 0::numeric, count(*)::bigint, null::bigint
                   from daily.puzzle_attempts a where a.status = 'solved' group by a.user_id;
  elsif p_board = 'minute_quiz' then
    return query select a.user_id, -count(*)::numeric, 0::numeric, count(*)::bigint, null::bigint
                   from daily.trivia_attempts a where a.status = 'correct' group by a.user_id;
  elsif p_board = 'letter_shuffle' then
    return query select a.user_id, -count(*)::numeric, 0::numeric, count(*)::bigint, null::bigint
                   from daily.anagram_attempts a where a.status = 'solved' group by a.user_id;
  elsif p_board = 'number_nook' then
    return query select a.user_id, -count(*)::numeric, 0::numeric, count(*)::bigint, null::bigint
                   from daily.sudoku_attempts a where a.status = 'solved' group by a.user_id;
  elsif p_board = 'word_hunt' then
    return query select a.user_id, -count(*)::numeric, 0::numeric, count(*)::bigint, null::bigint
                   from daily.word_search_attempts a where a.status = 'solved' group by a.user_id;
  else
    raise exception 'unknown board';
  end if;
end;
$$;
revoke all on function public.buddy_board_values_all(text) from public, anon, authenticated;

-- One door for "values of a board": monthly (or daily) as before, or lifetime when p_all.
create or replace function public.buddy_board_values_for(p_board text, p_start date, p_end date, p_all boolean)
returns table (user_id uuid, k1 numeric, k2 numeric, v bigint, v2 bigint)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not p_all then
    return query select * from public.buddy_board_values(p_board, p_start, p_end);
  elsif p_board = 'streaks' then
    raise exception 'no all-time view';
  elsif p_board in ('five_tiles', 'minute_quiz', 'letter_shuffle', 'number_nook', 'word_hunt') then
    return query select * from public.buddy_board_values_all(p_board);
  else
    return query select * from public.buddy_board_values(p_board, date '2000-01-01', date '2100-01-01');
  end if;
end;
$$;
revoke all on function public.buddy_board_values_for(text, date, date, boolean) from public, anon, authenticated;

-- One board, ranked. p_period: 'this' | 'last' | 'all'.
create or replace function public.buddy_board_one(p_user_id uuid, p_board text, p_period text)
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
  v_rows jsonb;
  v_you jsonb;
  v_tag text;
begin
  if p_period not in ('this', 'last', 'all') then raise exception 'bad period'; end if;
  if p_period = 'this' then v_start := v_this; v_end := (v_this + interval '1 month')::date;
  elsif p_period = 'last' then v_start := (v_this - interval '1 month')::date; v_end := v_this; end if;

  v_hidden := coalesce((select not s.show_on_boards from member_settings s where s.user_id = p_user_id), false);

  with vals as (
    select b.* from public.buddy_board_values_for(p_board, v_start, v_end, v_all) b
    join profiles p on p.id = b.user_id and p.is_member
    left join member_settings s on s.user_id = b.user_id
    where coalesce(s.show_on_boards, true)
  ),
  ranked as (
    select x.*, rank() over (order by x.k1, x.k2) as rnk from vals x
  ),
  shown as (select r.* from ranked r order by r.rnk, r.user_id limit 10)
  select
    (select coalesce(jsonb_agg(jsonb_build_object(
              'rank', sh.rnk, 'name', p.username, 'avatar_url', p.avatar_url,
              'value', sh.v, 'value2', sh.v2, 'is_you', sh.user_id = p_user_id) order by sh.rnk, sh.user_id), '[]'::jsonb)
       from shown sh join profiles p on p.id = sh.user_id),
    (select jsonb_build_object('rank', r.rnk, 'value', r.v, 'value2', r.v2)
       from ranked r where r.user_id = p_user_id and r.user_id not in (select user_id from shown))
  into v_rows, v_you;

  if p_board = 'number_nook' and not v_all then
    select initcap(sp.difficulty) into v_tag from daily.sudoku_days d
      join daily.sudoku_puzzles sp on sp.id = d.puzzle_id where d.sudoku_date = public.community_today();
  end if;

  return jsonb_build_object('board', p_board, 'month_start', v_start, 'hidden', v_hidden,
                            'rows', v_rows, 'you', v_you, 'tag', v_tag);
end;
$$;
revoke all on function public.buddy_board_one(uuid, text, text) from public, anon, authenticated;

-- "Your places" and "The month so far". 'all' gives your lifetime places (no streaks) and lifetime totals.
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
                               'focus_days','streaks','quests','stickies_left','events_joined','buddies',
                               'game_uno','game_feud','game_trivia','game_impostor','game_wheel','game_rebus','games_played'] loop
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
revoke all on function public.buddy_boards_overview(uuid, text) from public, anon, authenticated;

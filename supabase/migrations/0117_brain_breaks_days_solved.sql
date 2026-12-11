-- 0117: Brain Breaks "This month" = days solved (design: Buddy Boards, Brain Breaks tab switch "Today / This month").
-- Read-only, same rules as every board: members only, hidden members left out, and only a name, avatar, numbers,
-- a rank and a "you" flag leave the database. A day counts once (one attempt per member per game per day) and
-- only when SOLVED (Minute Quiz: answered correctly). Ranked by days solved, most first; ties share the place.
-- Pays nothing for placing. Days, not speed, so one fast day cannot run away with the month (provisional, easy to change here).

create or replace function public.buddy_board_values_days(p_board text, p_start date, p_end date)
returns table (user_id uuid, k1 numeric, k2 numeric, v bigint, v2 bigint)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if p_board = 'five_tiles' then
    return query select a.user_id, -count(*)::numeric, 0::numeric, count(*)::bigint, null::bigint
                   from daily.puzzle_attempts a where a.status = 'solved' and a.puzzle_date >= p_start and a.puzzle_date < p_end group by a.user_id;
  elsif p_board = 'minute_quiz' then
    return query select a.user_id, -count(*)::numeric, 0::numeric, count(*)::bigint, null::bigint
                   from daily.trivia_attempts a where a.status = 'correct' and a.trivia_date >= p_start and a.trivia_date < p_end group by a.user_id;
  elsif p_board = 'letter_shuffle' then
    return query select a.user_id, -count(*)::numeric, 0::numeric, count(*)::bigint, null::bigint
                   from daily.anagram_attempts a where a.status = 'solved' and a.anagram_date >= p_start and a.anagram_date < p_end group by a.user_id;
  elsif p_board = 'number_nook' then
    return query select a.user_id, -count(*)::numeric, 0::numeric, count(*)::bigint, null::bigint
                   from daily.sudoku_attempts a where a.status = 'solved' and a.sudoku_date >= p_start and a.sudoku_date < p_end group by a.user_id;
  elsif p_board = 'word_hunt' then
    return query select a.user_id, -count(*)::numeric, 0::numeric, count(*)::bigint, null::bigint
                   from daily.word_search_attempts a where a.status = 'solved' and a.search_date >= p_start and a.search_date < p_end group by a.user_id;
  else
    raise exception 'unknown board';
  end if;
end;
$$;
revoke all on function public.buddy_board_values_days(text, date, date) from public, anon, authenticated;

-- One board, ranked. p_period: 'this' | 'last' | 'all', or 'days' (0117: Brain Breaks only, days solved this month).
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
  if p_period not in ('this', 'last', 'all', 'days') then raise exception 'bad period'; end if;
  if p_period = 'days' and p_board not in ('five_tiles', 'minute_quiz', 'letter_shuffle', 'number_nook', 'word_hunt') then raise exception 'days is for Brain Breaks only'; end if;
  if p_period in ('this', 'days') then v_start := v_this; v_end := (v_this + interval '1 month')::date;
  elsif p_period = 'last' then v_start := (v_this - interval '1 month')::date; v_end := v_this; end if;

  v_hidden := coalesce((select not s.show_on_boards from member_settings s where s.user_id = p_user_id), false);

  with vals as (
    select b.* from (select * from public.buddy_board_values_for(p_board, v_start, v_end, v_all) where p_period <> 'days'
                     union all select * from public.buddy_board_values_days(p_board, v_start, v_end) where p_period = 'days') b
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

  if p_board = 'number_nook' and not v_all and p_period <> 'days' then
    select initcap(sp.difficulty) into v_tag from daily.sudoku_days d
      join daily.sudoku_puzzles sp on sp.id = d.puzzle_id where d.sudoku_date = public.community_today();
  end if;

  return jsonb_build_object('board', p_board, 'month_start', v_start, 'hidden', v_hidden,
                            'rows', v_rows, 'you', v_you, 'tag', v_tag);
end;
$$;
revoke all on function public.buddy_board_one(uuid, text, text) from public, anon, authenticated;

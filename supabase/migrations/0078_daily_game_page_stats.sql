-- 0078_daily_game_page_stats: adds the left-column facts of the canvas game page to buddy_board_daily_players (0077): "What it pays" and the streak.
-- Design: canvas "Debbie | Daily games pages" (Game.dc.html, Main.dc.html, 2 Dec 2026). The panel lists everyone who played today:
--   * ranked solvers (the same ranking as the Brain Breaks tab: fastest solve; Five Tiles fewest tries then time), top three get the trophy mark,
--   * a second list, "Played, not solved (not ranked)", with a short reason (Wrong answer, Time up, 5 mistakes, Gave up, Found N of 8, Out of tries),
--   * counts "N played today, M solved", and the viewer's own state so the page can say where they stand.
-- It can be seen BEFORE starting (the canvas page says so): the panel never carries an answer, a guess, a word or a board, only names, numbers and reasons.
-- Same rules as the Buddy Boards: members only; members who turned off "Show me on Buddy Boards" are left out of both lists and the counts;
-- ties share a place; only member-visible fields leave the database (a name, an avatar, numbers, a rank, a "you" flag, a reason; never a user id).
-- Recognition only: nothing here pays XP or deskbits. Reads only; service role only. A member still playing is not listed (not finished).
-- Lists are capped (200 ranked, 100 not solved) so the answer stays small; counts are exact. Times are measured by the server.

-- Added in 0078 (canvas "Debbie | Daily games pages", 2 Dec 2026; Dani's 2 Dec decisions):
--  * pays: what finishing pays right now, read from reward_rules (never typed into the page): solved = the "finished" rule + the "solved" rule,
--    played = the "finished" rule alone. The speed-tier amounts approved on 2 Dec are not built yet, so this shows the live flat amounts.
--    A rule that is switched off pays nothing and shows 0.
--  * streak: "a streak counts when the person played and did not give up" (2 Dec). Consecutive community days, for this game, with a finished
--    attempt that was not a give-up. It stays alive until the end of the next day: if today isn't played yet, yesterday's run still shows.
--    Assumption: the streak is per game (the canvas shows one on each game page); say if it should be across all five.

create or replace function public.buddy_board_daily_players(p_user_id uuid, p_board text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_today date := public.community_today();
  v_hidden boolean;
  v_me text;
  v_rank bigint;
  v_rows jsonb;
  v_you jsonb;
  v_ns jsonb;
  v_solved bigint;
  v_unsolved bigint;
  v_tag text;
  v_ev text[];
  v_pays jsonb;
  v_streak int;
begin
  if p_board not in ('five_tiles', 'minute_quiz', 'letter_shuffle', 'number_nook', 'word_hunt') then raise exception 'unknown board'; end if;

  v_hidden := coalesce((select not s.show_on_boards from member_settings s where s.user_id = p_user_id), false);

  -- the viewer's own state today
  if p_board = 'five_tiles' then
    select case a.status when 'in_progress' then 'in_progress' when 'solved' then 'solved' else 'not_solved' end into v_me
      from daily.puzzle_attempts a where a.user_id = p_user_id and a.puzzle_date = v_today;
  elsif p_board = 'minute_quiz' then
    select case a.status when 'in_progress' then 'in_progress' when 'correct' then 'solved' else 'not_solved' end into v_me
      from daily.trivia_attempts a where a.user_id = p_user_id and a.trivia_date = v_today;
  elsif p_board = 'letter_shuffle' then
    select case a.status when 'in_progress' then 'in_progress' when 'solved' then 'solved' else 'not_solved' end into v_me
      from daily.anagram_attempts a where a.user_id = p_user_id and a.anagram_date = v_today;
  elsif p_board = 'number_nook' then
    select case a.status when 'in_progress' then 'in_progress' when 'solved' then 'solved' else 'not_solved' end into v_me
      from daily.sudoku_attempts a where a.user_id = p_user_id and a.sudoku_date = v_today;
  else
    select case a.status when 'in_progress' then 'in_progress' when 'solved' then 'solved' else 'not_solved' end into v_me
      from daily.word_search_attempts a where a.user_id = p_user_id and a.search_date = v_today;
  end if;
  v_me := coalesce(v_me, 'not_played');

  -- ranked solvers
  with vals as (
    select b.* from public.buddy_board_values(p_board, v_today, v_today + 1) b
    join profiles p on p.id = b.user_id and p.is_member
    left join member_settings s on s.user_id = b.user_id
    where coalesce(s.show_on_boards, true)
  ),
  ranked as (select x.*, rank() over (order by x.k1, x.k2) as rnk from vals x),
  shown as (select r.* from ranked r order by r.rnk, r.user_id limit 200)
  select
    (select coalesce(jsonb_agg(jsonb_build_object('rank', sh.rnk, 'name', p.username, 'avatar_url', p.avatar_url,
              'value', sh.v, 'value2', sh.v2, 'is_you', sh.user_id = p_user_id) order by sh.rnk, sh.user_id), '[]'::jsonb)
       from shown sh join profiles p on p.id = sh.user_id),
    (select count(*) from ranked),
    (select r.rnk from ranked r where r.user_id = p_user_id)
  into v_rows, v_solved, v_rank;

  -- played, not solved (finished, not ranked)
  with ns as (
    select a.user_id as uid,
           case when p_board = 'five_tiles' then 'Out of tries'
                when p_board = 'minute_quiz' then null
                when p_board = 'letter_shuffle' then 'Time up'
                when p_board = 'number_nook' then null
                else null end as why
      from daily.puzzle_attempts a where p_board = 'five_tiles' and a.puzzle_date = v_today and a.status = 'unsolved'
    union all
    select a.user_id, case a.status when 'incorrect' then 'Wrong answer' else 'Time up' end
      from daily.trivia_attempts a where p_board = 'minute_quiz' and a.trivia_date = v_today and a.status in ('incorrect', 'timed_out')
    union all
    select a.user_id, 'Time up'
      from daily.anagram_attempts a where p_board = 'letter_shuffle' and a.anagram_date = v_today and a.status = 'unsolved'
    union all
    select a.user_id, case a.end_reason when 'gave_up' then 'Gave up' else '5 mistakes' end
      from daily.sudoku_attempts a where p_board = 'number_nook' and a.sudoku_date = v_today and a.status = 'unsolved'
    union all
    select a.user_id, 'Found ' || coalesce(cardinality(a.words_found), 0) || ' of 8'
      from daily.word_search_attempts a where p_board = 'word_hunt' and a.search_date = v_today and a.status = 'unsolved'
  ),
  vis as (
    select n.uid, n.why, p.username, p.avatar_url
      from ns n join profiles p on p.id = n.uid and p.is_member
      left join member_settings s on s.user_id = n.uid
     where coalesce(s.show_on_boards, true)
  )
  select
    (select coalesce(jsonb_agg(jsonb_build_object('name', v.username, 'avatar_url', v.avatar_url, 'why', v.why, 'is_you', v.uid = p_user_id)
              order by (v.uid = p_user_id) desc, lower(v.username), v.uid), '[]'::jsonb)
       from (select * from vis order by (uid = p_user_id) desc, lower(username), uid limit 100) v),
    (select count(*) from vis)
  into v_ns, v_unsolved;

  if p_board = 'number_nook' then
    select initcap(sp.difficulty) into v_tag from daily.sudoku_days d
      join daily.sudoku_puzzles sp on sp.id = d.puzzle_id where d.sudoku_date = v_today;
  end if;


  -- what it pays now (live reward rules)
  v_ev := case p_board when 'five_tiles' then array['puzzle_finished', 'puzzle_solved']
                       when 'minute_quiz' then array['daily_trivia_finished', 'daily_trivia_correct']
                       when 'letter_shuffle' then array['daily_anagram_finished', 'daily_anagram_solved']
                       when 'number_nook' then array['daily_sudoku_finished', 'daily_sudoku_solved']
                       else array['daily_word_search_finished', 'daily_word_search_solved'] end;
  select jsonb_build_object(
    'played', jsonb_build_object('xp', coalesce(sum(r.xp) filter (where r.event_type = v_ev[1] and r.is_active), 0),
                                 'deskbits', coalesce(sum(r.deskbits) filter (where r.event_type = v_ev[1] and r.is_active), 0)),
    'solved', jsonb_build_object('xp', coalesce(sum(r.xp) filter (where r.is_active), 0),
                                 'deskbits', coalesce(sum(r.deskbits) filter (where r.is_active), 0)))
    into v_pays from public.reward_rules r where r.event_type = any (v_ev);

  -- streak: finished and did not give up, consecutive community days
  with d as (
    select a.puzzle_date as dt from daily.puzzle_attempts a where p_board = 'five_tiles' and a.user_id = p_user_id and a.status <> 'in_progress'
    union
    select a.trivia_date from daily.trivia_attempts a where p_board = 'minute_quiz' and a.user_id = p_user_id and a.status <> 'in_progress'
    union
    select a.anagram_date from daily.anagram_attempts a where p_board = 'letter_shuffle' and a.user_id = p_user_id and a.status <> 'in_progress'
    union
    select a.sudoku_date from daily.sudoku_attempts a where p_board = 'number_nook' and a.user_id = p_user_id and a.status <> 'in_progress' and coalesce(a.end_reason, '') <> 'gave_up'
    union
    select a.search_date from daily.word_search_attempts a where p_board = 'word_hunt' and a.user_id = p_user_id and a.status <> 'in_progress' and coalesce(a.end_reason, '') <> 'gave_up'
  ),
  runs as (select dt, dt - (row_number() over (order by dt))::int as grp from d),
  r as (select grp, count(*) as c, max(dt) as last_d from runs group by grp)
  select coalesce(max(c) filter (where last_d >= v_today - 1), 0) into v_streak from r;

  v_you := jsonb_build_object('state', v_me, 'rank', v_rank);
  return jsonb_build_object('board', p_board, 'hidden', v_hidden, 'tag', v_tag,
                            'played', v_solved + v_unsolved, 'solved', v_solved,
                            'rows', v_rows, 'not_solved', v_ns, 'you', v_you, 'pays', v_pays, 'streak', v_streak);
end;
$$;

revoke all on function public.buddy_board_daily_players(uuid, text) from public, anon, authenticated;
grant execute on function public.buddy_board_daily_players(uuid, text) to service_role;

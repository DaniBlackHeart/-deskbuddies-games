-- 0076_daily_game_top_five: the short "top 5 today" board on each daily game's own page.
-- Design: claude/Debbie_Daily_Boards_Decisions_2026-11-27.md (Dani, 27 Nov): a short top-5 board on each game's page, shown only AFTER the
-- member has finished that game today (so nobody copies a time or an answer). Recognition only: nothing here pays XP or deskbits.
--
--  * buddy_board_daily_top(user, board): board is one of five_tiles, minute_quiz, letter_shuffle, number_nook, word_hunt.
--    If the member has no finished attempt today (still playing, or never started) it returns { open: false } and NO rows.
--    "Finished" means the attempt is no longer in progress (solved, correct, unsolved, incorrect or timed out). Only solved/correct
--    attempts are ranked, so a member who did not solve it sees the board but is not on it.
--  * Same rules as the Buddy Boards (0067): members only, members who turned off "Show me on Buddy Boards" are left out and everyone
--    below moves up, ties share a place, only member-visible fields leave the database (a name, an avatar, numbers, a rank, a "you" flag;
--    never a user id). Times are measured by the server (finished_at - started_at, or solve_ms), never by the browser.
--  * Reads only. Service role only. Reuses buddy_board_values() so the numbers always match the Brain Breaks tab.

create or replace function public.buddy_board_daily_top(p_user_id uuid, p_board text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_today date := public.community_today();
  v_done boolean;
  v_hidden boolean;
  v_rows jsonb;
  v_you jsonb;
  v_tag text;
  v_total bigint;
begin
  if p_board = 'five_tiles' then
    select exists (select 1 from daily.puzzle_attempts a where a.user_id = p_user_id and a.puzzle_date = v_today and a.status <> 'in_progress') into v_done;
  elsif p_board = 'minute_quiz' then
    select exists (select 1 from daily.trivia_attempts a where a.user_id = p_user_id and a.trivia_date = v_today and a.status <> 'in_progress') into v_done;
  elsif p_board = 'letter_shuffle' then
    select exists (select 1 from daily.anagram_attempts a where a.user_id = p_user_id and a.anagram_date = v_today and a.status <> 'in_progress') into v_done;
  elsif p_board = 'number_nook' then
    select exists (select 1 from daily.sudoku_attempts a where a.user_id = p_user_id and a.sudoku_date = v_today and a.status <> 'in_progress') into v_done;
  elsif p_board = 'word_hunt' then
    select exists (select 1 from daily.word_search_attempts a where a.user_id = p_user_id and a.search_date = v_today and a.status <> 'in_progress') into v_done;
  else
    raise exception 'unknown board';
  end if;

  if not v_done then return jsonb_build_object('board', p_board, 'open', false); end if;

  v_hidden := coalesce((select not s.show_on_boards from member_settings s where s.user_id = p_user_id), false);

  with vals as (
    select b.* from public.buddy_board_values(p_board, v_today, v_today + 1) b
    join profiles p on p.id = b.user_id and p.is_member
    left join member_settings s on s.user_id = b.user_id
    where coalesce(s.show_on_boards, true)
  ),
  ranked as (select x.*, rank() over (order by x.k1, x.k2) as rnk from vals x),
  shown as (select r.* from ranked r order by r.rnk, r.user_id limit 5)
  select
    (select coalesce(jsonb_agg(jsonb_build_object('rank', sh.rnk, 'name', p.username, 'avatar_url', p.avatar_url,
              'value', sh.v, 'value2', sh.v2, 'is_you', sh.user_id = p_user_id) order by sh.rnk, sh.user_id), '[]'::jsonb)
       from shown sh join profiles p on p.id = sh.user_id),
    (select jsonb_build_object('rank', r.rnk, 'value', r.v, 'value2', r.v2) from ranked r where r.user_id = p_user_id and r.user_id not in (select user_id from shown)),
    (select count(*) from ranked)
  into v_rows, v_you, v_total;

  if p_board = 'number_nook' then
    select initcap(sp.difficulty) into v_tag from daily.sudoku_days d
      join daily.sudoku_puzzles sp on sp.id = d.puzzle_id where d.sudoku_date = v_today;
  end if;

  return jsonb_build_object('board', p_board, 'open', true, 'hidden', v_hidden, 'rows', v_rows, 'you', v_you, 'solved_today', v_total, 'tag', v_tag);
end;
$$;

revoke all on function public.buddy_board_daily_top(uuid, text) from public, anon, authenticated;
grant execute on function public.buddy_board_daily_top(uuid, text) to service_role;

-- 0080_daily_game_page_extras_all: the member's own clock for all five daily games (replaces buddy_board_daily_extras from 0079).
--   * elapsed_ms: finished_at - started_at of today's finished attempt (solved or not), for "Solved in 1:48" / "Correct in 0:23" and the Time tile.
--   * started_ms: when today's attempt began, only while it is still running, for the live "In progress" clock.
--   * yesterday_word: Five Tiles only, a past day's word (never today's). Null when nobody played yesterday.
-- Only the caller's own timing and a past answer leave the database. Service-role only.

create or replace function public.buddy_board_daily_extras(p_user_id uuid, p_board text) returns jsonb
language plpgsql stable security definer set search_path = public, daily as $$
declare
  v_today date := public.community_today();
  v_word text;
  v_start timestamptz;
  v_end timestamptz;
  v_run boolean := false;
begin
  if p_board = 'five_tiles' then
    select upper(word) into v_word from daily.puzzles where puzzle_date = v_today - 1;
    select started_at, finished_at, status = 'in_progress' into v_start, v_end, v_run
      from daily.puzzle_attempts where user_id = p_user_id and puzzle_date = v_today;
  elsif p_board = 'minute_quiz' then
    select started_at, finished_at, status = 'in_progress' into v_start, v_end, v_run
      from daily.trivia_attempts where user_id = p_user_id and trivia_date = v_today;
  elsif p_board = 'letter_shuffle' then
    select started_at, finished_at, status = 'in_progress' into v_start, v_end, v_run
      from daily.anagram_attempts where user_id = p_user_id and anagram_date = v_today;
  elsif p_board = 'number_nook' then
    select started_at, finished_at, status = 'in_progress' into v_start, v_end, v_run
      from daily.sudoku_attempts where user_id = p_user_id and sudoku_date = v_today;
  else
    select started_at, finished_at, status = 'in_progress' into v_start, v_end, v_run
      from daily.word_search_attempts where user_id = p_user_id and search_date = v_today;
  end if;

  return jsonb_build_object(
    'yesterday_word', v_word,
    'started_ms', case when coalesce(v_run, false) then (extract(epoch from v_start) * 1000)::bigint end,
    'elapsed_ms', case when v_end is not null then (extract(epoch from (v_end - v_start)) * 1000)::bigint end
  );
end $$;

revoke all on function public.buddy_board_daily_extras(uuid, text) from public, anon, authenticated;
grant execute on function public.buddy_board_daily_extras(uuid, text) to service_role;

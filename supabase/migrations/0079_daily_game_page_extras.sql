-- 0079_daily_game_page_extras: two small facts for the Five Tiles page (canvas "Debbie Five Tiles page", 2 Dec 2026):
--   * yesterday_word: the word from the day before. It is only ever a PAST day's word, so it reveals nothing about today's.
--     Null when nobody played yesterday (no word was picked), and the card is then simply not shown.
--   * started_ms / elapsed_ms: the member's own clock for today's attempt, for the status chip ("In progress, 1:34" / "Solved 4/6, 2:41").
-- Only the caller's own timing and a past answer leave the database. Service-role only, like buddy_board_daily_players.

create or replace function public.buddy_board_daily_extras(p_user_id uuid, p_board text) returns jsonb
language plpgsql stable security definer set search_path = public, daily as $$
declare
  v_today date := public.community_today();
  v_word text;
  v_att record;
begin
  if p_board <> 'five_tiles' then
    return '{}'::jsonb;
  end if;
  select upper(word) into v_word from daily.puzzles where puzzle_date = v_today - 1;
  select status, started_at, finished_at into v_att from daily.puzzle_attempts where user_id = p_user_id and puzzle_date = v_today;
  return jsonb_build_object(
    'yesterday_word', v_word,
    'started_ms', case when v_att.status = 'in_progress' then (extract(epoch from v_att.started_at) * 1000)::bigint end,
    'elapsed_ms', case when v_att.finished_at is not null then (extract(epoch from (v_att.finished_at - v_att.started_at)) * 1000)::bigint end
  );
end $$;

revoke all on function public.buddy_board_daily_extras(uuid, text) from public, anon, authenticated;
grant execute on function public.buddy_board_daily_extras(uuid, text) to service_role;

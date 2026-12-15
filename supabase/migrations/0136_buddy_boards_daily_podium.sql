-- 0136_buddy_boards_daily_podium: "Yesterday's podium" on the Brain Breaks tab (Debbie Buddy Boards design, 16 Dec 2026).
-- Top three on each of the five Brain Break boards for yesterday (Manila community day). Recognition only: nothing is paid.
-- Same rules as every board: members only, members who turned off "Show me on Buddy Boards" are left out and everyone below
-- moves up, ties share a place, only member-visible fields leave the database (a name, an avatar, numbers, a rank, a "you" flag;
-- never a user id). Only solved/correct attempts are ranked, same ordering as today's boards (Five Tiles: fewest guesses, then
-- fastest; the others: fastest). Times come from the server's own timestamps. Read only, service role only.

create or replace function public.buddy_board_daily_podium(p_user_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_day date := public.community_today() - 1;
  v_hidden boolean := coalesce((select not s.show_on_boards from member_settings s where s.user_id = p_user_id), false);
  v_out jsonb;
begin
  with vals as (
    select 'five_tiles'::text as board, 1 as ord, a.user_id, a.guess_count::numeric as k1,
           extract(epoch from (a.finished_at - a.started_at)) * 1000 as k2,
           a.guess_count::bigint as v, (extract(epoch from (a.finished_at - a.started_at)) * 1000)::bigint as v2
      from daily.puzzle_attempts a where a.puzzle_date = v_day and a.status = 'solved'
    union all
    select 'minute_quiz', 2, a.user_id, extract(epoch from (a.finished_at - a.started_at)) * 1000, 0::numeric,
           (extract(epoch from (a.finished_at - a.started_at)) * 1000)::bigint, null::bigint
      from daily.trivia_attempts a where a.trivia_date = v_day and a.status = 'correct'
    union all
    select 'letter_shuffle', 3, a.user_id, a.solve_ms::numeric, 0::numeric, a.solve_ms::bigint, null::bigint
      from daily.anagram_attempts a where a.anagram_date = v_day and a.status = 'solved'
    union all
    select 'number_nook', 4, a.user_id, a.solve_ms::numeric, 0::numeric, a.solve_ms::bigint, null::bigint
      from daily.sudoku_attempts a where a.sudoku_date = v_day and a.status = 'solved'
    union all
    select 'word_hunt', 5, a.user_id, a.solve_ms::numeric, 0::numeric, a.solve_ms::bigint, null::bigint
      from daily.word_search_attempts a where a.search_date = v_day and a.status = 'solved'
  ),
  visible as (
    select x.* from vals x
      join profiles p on p.id = x.user_id and p.is_member
      left join member_settings s on s.user_id = x.user_id
     where coalesce(s.show_on_boards, true)
  ),
  ranked as (
    select v.*, rank() over (partition by v.board order by v.k1, v.k2) as rnk from visible v
  ),
  top3 as (select r.* from ranked r where r.rnk <= 3)
  select coalesce(jsonb_agg(b.obj order by b.ord), '[]'::jsonb) into v_out
    from (
      select t.board, t.ord,
             jsonb_build_object('board', t.board, 'rows', jsonb_agg(jsonb_build_object(
               'rank', t.rnk, 'name', p.username, 'avatar_url', p.avatar_url,
               'value', t.v, 'value2', t.v2, 'is_you', t.user_id = p_user_id) order by t.rnk, t.user_id)) as obj
        from top3 t join profiles p on p.id = t.user_id
       group by t.board, t.ord
    ) b;

  return jsonb_build_object('day', v_day, 'hidden', v_hidden, 'boards', v_out);
end;
$$;

revoke all on function public.buddy_board_daily_podium(uuid) from public, anon, authenticated;
grant execute on function public.buddy_board_daily_podium(uuid) to service_role;

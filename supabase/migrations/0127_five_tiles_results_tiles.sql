-- 0127_five_tiles_results_tiles: Five Tiles "Today's players" rows open to show how each player's tiles looked.
-- Design: Dani, 13 Dec 2026 (canvas Brain Breaks > Five Tiles: "Tap a row to see how their tiles looked (no letters)").
--
-- What leaves the database: for each RANKED player on today's board, only the colour marks of their guesses, one
-- character per tile (c = right place, p = in the word elsewhere, a = not in the word), up to 6 guesses of 5.
-- NEVER the guessed letters, the guesses themselves or today's word.
--
-- Only after finishing: the colours of other players are returned ONLY when the person asking has already finished today's
-- Five Tiles (solved or out of tries). Before that, or if they haven't played, "open" is false and the list is empty, so the
-- colours can't be used as hints while someone is still playing. This is decided here, in the database, never by the browser.
--
-- Same rules as the rest of the panel (0077): members only; members who turned off "Show me on Buddy Boards" are left out;
-- same ranking and same cap (200) as the ranked list, so the two line up. Reads only; pays nothing; service role only.
-- The existing 0077/0078 function is not touched: the buddy-boards Edge Function calls this one next to it and merges the answer.

create or replace function public.buddy_board_five_tiles_marks(p_user_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_today date := public.community_today();
  v_open boolean;
  v_items jsonb;
begin
  select coalesce(a.status in ('solved', 'unsolved'), false) into v_open
    from daily.puzzle_attempts a where a.user_id = p_user_id and a.puzzle_date = v_today;
  v_open := coalesce(v_open, false);

  if not v_open then
    return jsonb_build_object('open', false, 'items', '[]'::jsonb);
  end if;

  with vals as (
    select b.* from public.buddy_board_values('five_tiles', v_today, v_today + 1) b
    join profiles p on p.id = b.user_id and p.is_member
    left join member_settings s on s.user_id = b.user_id
    where coalesce(s.show_on_boards, true)
  ),
  ranked as (select x.*, rank() over (order by x.k1, x.k2) as rnk from vals x),
  shown as (select r.* from ranked r order by r.rnk, r.user_id limit 200)
  select coalesce(jsonb_agg(jsonb_build_object(
           'rank', sh.rnk,
           'name', p.username,
           'marks', (select coalesce(jsonb_agg(g.marks order by g.guess_no), '[]'::jsonb)
                       from daily.puzzle_guesses g
                       join daily.puzzle_attempts a on a.id = g.attempt_id
                      where a.user_id = sh.user_id and a.puzzle_date = v_today)
         ) order by sh.rnk, sh.user_id), '[]'::jsonb)
    into v_items
    from shown sh join profiles p on p.id = sh.user_id;

  return jsonb_build_object('open', true, 'items', v_items);
end;
$$;

revoke all on function public.buddy_board_five_tiles_marks(uuid) from public, anon, authenticated;
grant execute on function public.buddy_board_five_tiles_marks(uuid) to service_role;

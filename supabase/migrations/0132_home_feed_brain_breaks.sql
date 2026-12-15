-- 0132_home_feed_brain_breaks: Brain Break lines for Around Debbie (Home design).
--
-- Adds three kinds of line to the feed from 0131, still derived on read (nothing new is written):
--   * Five Tiles solved:            "solved today's Five Tiles in N tries."
--   * any other Brain Break ended:  "finished the daily <name>."  (Minute Quiz, Letter Shuffle, Number Nook, Word Hunt;
--                                   also a Five Tiles that was not solved, so nobody is singled out for missing)
--   * all five played in one day:   "finished all 5 Brain Breaks today."
-- They use the same "ended" rule as my_brain_break_status() (0084): status is not in_progress.
-- Only the game and, for Five Tiles, the number of tries go out. Never a word, an answer, a time or a score.
-- Same privacy rules as 0131 (members only; hidden if the member turned off "Show me in Who's around").
-- Shown under the Games filter. Replaces home_feed_events(); the other two functions are unchanged.

create or replace function public.home_feed_events(p_viewer uuid)
returns table (event_key text, kind text, user_id uuid, happened_at timestamptz, detail jsonb)
language sql stable security definer set search_path = public as $$
  with bb as (
    select a.id::text as id, a.user_id, 'five_tiles'::text as game, a.puzzle_date as d, a.finished_at,
           (a.status = 'solved') as solved, a.guess_count::int as tries
      from daily.puzzle_attempts a
     where a.status <> 'in_progress' and a.finished_at > now() - interval '8 days'
    union all
    select a.id::text, a.user_id, 'minute_quiz', a.trivia_date, a.finished_at, false, null
      from daily.trivia_attempts a
     where a.status <> 'in_progress' and a.finished_at > now() - interval '8 days'
    union all
    select a.id::text, a.user_id, 'letter_shuffle', a.anagram_date, a.finished_at, false, null
      from daily.anagram_attempts a
     where a.status <> 'in_progress' and a.finished_at > now() - interval '8 days'
    union all
    select a.id::text, a.user_id, 'number_nook', a.sudoku_date, a.finished_at, false, null
      from daily.sudoku_attempts a
     where a.status <> 'in_progress' and a.finished_at > now() - interval '8 days'
    union all
    select a.id::text, a.user_id, 'word_hunt', a.search_date, a.finished_at, false, null
      from daily.word_search_attempts a
     where a.status <> 'in_progress' and a.finished_at > now() - interval '8 days'
  ),
  ev as (
    select 'focus:' || fb.id::text as event_key, 'focus'::text as kind, fb.user_id,
           fb.ended_at as happened_at, jsonb_build_object('minutes', fb.minutes) as detail
      from public.focus_blocks fb
     where fb.status = 'completed' and fb.ended_at is not null
       and fb.ended_at > now() - interval '7 days'
    union all
    select 'game:' || gr.session_id::text || ':' || gr.user_id::text, 'games', gr.user_id,
           gr.created_at, jsonb_build_object('game', gr.game)
      from public.game_results gr
     where gr.created_at > now() - interval '7 days'
    union all
    select 'keep:' || ke.user_id::text || ':' || ke.step_key, 'wins', ke.user_id,
           ke.earned_at, jsonb_build_object('card', c.name, 'tier', s.tier)
      from public.keepsake_earned ke
      join public.keepsake_steps s on s.step_key = ke.step_key
      join public.keepsake_cards c on c.key = s.card_key
     where ke.earned_at > now() - interval '7 days'
    union all
    select 'bb:' || b.id, 'games', b.user_id, b.finished_at,
           jsonb_build_object('bb', b.game, 'solved', b.solved, 'tries', b.tries)
      from bb b
     where b.finished_at > now() - interval '7 days'
    union all
    select 'bball:' || b.user_id::text || ':' || b.d::text, 'games', b.user_id, max(b.finished_at),
           jsonb_build_object('bb', 'all')
      from bb b
     group by b.user_id, b.d
    having count(distinct b.game) = 5 and max(b.finished_at) > now() - interval '7 days'
  )
  select e.event_key, e.kind, e.user_id, e.happened_at, e.detail
    from ev e
    join public.profiles p on p.id = e.user_id and p.is_member
   where e.user_id = p_viewer
      or not exists (select 1 from public.member_settings ms where ms.user_id = e.user_id and ms.show_in_around = false)
$$;

revoke all on function public.home_feed_events(uuid) from public, anon, authenticated;
grant execute on function public.home_feed_events(uuid) to service_role;

-- Reality Break: which Brain Breaks has the signed-in member already played to
-- the end today? The cards then say "See result" instead of "Play", and flip
-- back to "Play" on their own when the community day (Manila midnight) rolls.
--
-- Returns only true/false per game for the caller. No answers, scores or times.
-- An attempt counts as ended when its status is not 'in_progress', or when it is
-- still marked in progress but its time limit has already run out (the game page
-- settles those rows lazily, so we check the clock here too).
create or replace function public.my_brain_break_status()
returns jsonb
language sql
stable
security definer
set search_path = public, daily
as $$
  with d as (select public.community_day_of(now()) as today)
  select jsonb_build_object(
    'daily-puzzle', exists (
      select 1 from daily.puzzle_attempts a, d
       where a.user_id = auth.uid() and a.puzzle_date = d.today and a.status <> 'in_progress'),
    'daily-trivia', exists (
      select 1 from daily.trivia_attempts a, d
       where a.user_id = auth.uid() and a.trivia_date = d.today
         and (a.status <> 'in_progress' or now() > a.started_at + interval '62 seconds')),
    'daily-anagram', exists (
      select 1 from daily.anagram_attempts a, d
       where a.user_id = auth.uid() and a.anagram_date = d.today
         and (a.status <> 'in_progress' or now() > a.started_at + interval '242 seconds')),
    'daily-sudoku', exists (
      select 1 from daily.sudoku_attempts a, d
       where a.user_id = auth.uid() and a.sudoku_date = d.today and a.status <> 'in_progress'),
    'daily-word-search', exists (
      select 1 from daily.word_search_attempts a, d
       where a.user_id = auth.uid() and a.search_date = d.today
         and (a.status <> 'in_progress' or now() > a.started_at + interval '302 seconds'))
  );
$$;

revoke all on function public.my_brain_break_status() from public, anon;
grant execute on function public.my_brain_break_status() to authenticated;

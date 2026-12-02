-- 0081_daily_game_speed_bands: pay by speed (and Five Tiles by guess), as approved on 2 Dec 2026
-- (claude/Debbie_Daily_Games_Reward_Tiers_Decisions_2026-12-02.md; canvas "Debbie | Daily games pages").
-- ALL amounts here are PROVISIONAL SAMPLE VALUES, held in reward_rules so the Admin rewards page can change them.
--
-- How it works, with grant_reward() untouched:
--   * Finishing still pays the existing "<game>_finished" rule (10 XP / 25 deskbits), win or lose.
--   * Solving used to pay ONE flat bonus rule. It now pays ONE of several band rules, chosen by the database from the
--     member's own server-measured result (guess count for Five Tiles, solve time for the others). The band rule holds
--     the bonus over "finished", so finished + band = the amount on the card: 26/350, 24/320, 22/290, 20/250, 18/230.
--   * Word Hunt: if time runs out the bonus depends on words found (6-7 words 14/125, 3-5 words 12/75, 0-2 and giving up
--     pay the flat played amount only). Never above the slowest solved band.
--   * Giving up, wrong answer, five mistakes and time up in the other games pay the flat played amount, as today.
--   * Level never changes the pay. Per-day limits are copied from the flat rule this replaces (one solved bonus a day).
--   * The old flat solved rules are switched off (kept, not deleted) so they cannot be paid on top of a band.
--   * Nothing here pays unless earning is switched on; the daily XP ceiling still applies through grant_reward().

create table if not exists public.daily_reward_bands (
  game        text     not null check (game in ('five_tiles', 'minute_quiz', 'letter_shuffle', 'number_nook', 'word_hunt')),
  kind        text     not null check (kind in ('solved', 'partial')),
  tier        smallint not null check (tier between 1 and 6),
  -- solved: the band covers results up to this (seconds; guesses for Five Tiles). Null = no upper limit. The slowest band of every
  -- timed game is open-ended on purpose: the servers allow a second or two of grace past the time limit, and a correct finish must
  -- never fall between bands.
  -- partial: the band covers results of at least this many words found.
  limit_value integer,
  label       text     not null,
  event_type  text     not null references public.reward_rules(event_type),
  primary key (game, kind, tier)
);
alter table public.daily_reward_bands enable row level security;  -- no policies: only server code (service role) reads it

-- Band rules. Bonus over "finished" (10 XP / 25 deskbits): total - 10 XP, total - 25 deskbits.
-- Copies cap_group / daily_cap_count / is_active / ceiling_exempt from the flat solved rule each one replaces.
with spec(game, flat, ev, label, xp, bits) as (values
  ('five_tiles',     'puzzle_solved',             'puzzle_solved_t1',            'Solved in 1 try', 16, 325),
  ('five_tiles',     'puzzle_solved',             'puzzle_solved_t2',            'Solved in 2 tries', 16, 325),
  ('five_tiles',     'puzzle_solved',             'puzzle_solved_t3',            'Solved in 3 tries', 14, 295),
  ('five_tiles',     'puzzle_solved',             'puzzle_solved_t4',            'Solved in 4 tries', 12, 265),
  ('five_tiles',     'puzzle_solved',             'puzzle_solved_t5',            'Solved in 5 tries', 10, 225),
  ('five_tiles',     'puzzle_solved',             'puzzle_solved_t6',            'Solved in 6 tries', 8, 205),
  ('minute_quiz',    'daily_trivia_correct',      'daily_trivia_correct_t1',     'Correct answer, band 1', 16, 325),
  ('minute_quiz',    'daily_trivia_correct',      'daily_trivia_correct_t2',     'Correct answer, band 2', 14, 295),
  ('minute_quiz',    'daily_trivia_correct',      'daily_trivia_correct_t3',     'Correct answer, band 3', 12, 265),
  ('minute_quiz',    'daily_trivia_correct',      'daily_trivia_correct_t4',     'Correct answer, band 4', 10, 225),
  ('minute_quiz',    'daily_trivia_correct',      'daily_trivia_correct_t5',     'Correct answer, band 5',  8, 205),
  ('letter_shuffle', 'daily_anagram_solved',      'daily_anagram_solved_t1',     'Solved the anagram, band 1', 16, 325),
  ('letter_shuffle', 'daily_anagram_solved',      'daily_anagram_solved_t2',     'Solved the anagram, band 2', 14, 295),
  ('letter_shuffle', 'daily_anagram_solved',      'daily_anagram_solved_t3',     'Solved the anagram, band 3', 12, 265),
  ('letter_shuffle', 'daily_anagram_solved',      'daily_anagram_solved_t4',     'Solved the anagram, band 4', 10, 225),
  ('letter_shuffle', 'daily_anagram_solved',      'daily_anagram_solved_t5',     'Solved the anagram, band 5',  8, 205),
  ('number_nook',    'daily_sudoku_solved',       'daily_sudoku_solved_t1',      'Solved the sudoku, band 1', 16, 325),
  ('number_nook',    'daily_sudoku_solved',       'daily_sudoku_solved_t2',      'Solved the sudoku, band 2', 14, 295),
  ('number_nook',    'daily_sudoku_solved',       'daily_sudoku_solved_t3',      'Solved the sudoku, band 3', 12, 265),
  ('number_nook',    'daily_sudoku_solved',       'daily_sudoku_solved_t4',      'Solved the sudoku, band 4', 10, 225),
  ('number_nook',    'daily_sudoku_solved',       'daily_sudoku_solved_t5',      'Solved the sudoku, band 5',  8, 205),
  ('word_hunt',      'daily_word_search_solved',  'daily_word_search_solved_t1', 'Found all words, band 1', 16, 325),
  ('word_hunt',      'daily_word_search_solved',  'daily_word_search_solved_t2', 'Found all words, band 2', 14, 295),
  ('word_hunt',      'daily_word_search_solved',  'daily_word_search_solved_t3', 'Found all words, band 3', 12, 265),
  ('word_hunt',      'daily_word_search_solved',  'daily_word_search_solved_t4', 'Found all words, band 4', 10, 225),
  ('word_hunt',      'daily_word_search_solved',  'daily_word_search_solved_t5', 'Found all words, band 5',  8, 205),
  ('word_hunt',      'daily_word_search_solved',  'daily_word_search_partial_a', 'Time up, found 6 or 7 words', 4, 100),
  ('word_hunt',      'daily_word_search_solved',  'daily_word_search_partial_b', 'Time up, found 3 to 5 words', 2,  50)
)
insert into public.reward_rules (event_type, label, xp, deskbits, cap_group, daily_cap_count, is_active, ceiling_exempt)
select s.ev, s.label, s.xp, s.bits, r.cap_group, r.daily_cap_count, r.is_active, r.ceiling_exempt
  from spec s join public.reward_rules r on r.event_type = s.flat
on conflict (event_type) do nothing;

-- Which rule pays for which result. Seconds for the four timed games, guesses for Five Tiles.
insert into public.daily_reward_bands (game, kind, tier, limit_value, label, event_type) values
  ('five_tiles',     'solved', 1,   1, '1',   'puzzle_solved_t1'),
  ('five_tiles',     'solved', 2,   2, '2',   'puzzle_solved_t2'),
  ('five_tiles',     'solved', 3,   3, '3',   'puzzle_solved_t3'),
  ('five_tiles',     'solved', 4,   4, '4',   'puzzle_solved_t4'),
  ('five_tiles',     'solved', 5,   5, '5',   'puzzle_solved_t5'),
  ('five_tiles',     'solved', 6,   6, '6',   'puzzle_solved_t6'),
  ('minute_quiz',    'solved', 1,  10, 'Up to 0:10',     'daily_trivia_correct_t1'),
  ('minute_quiz',    'solved', 2,  20, 'Up to 0:20',     'daily_trivia_correct_t2'),
  ('minute_quiz',    'solved', 3,  30, 'Up to 0:30',     'daily_trivia_correct_t3'),
  ('minute_quiz',    'solved', 4,  45, 'Up to 0:45',     'daily_trivia_correct_t4'),
  ('minute_quiz',    'solved', 5, null, 'Up to 1:00',     'daily_trivia_correct_t5'),
  ('letter_shuffle', 'solved', 1,  60, 'Up to 1:00',     'daily_anagram_solved_t1'),
  ('letter_shuffle', 'solved', 2,  90, 'Up to 1:30',     'daily_anagram_solved_t2'),
  ('letter_shuffle', 'solved', 3, 120, 'Up to 2:00',     'daily_anagram_solved_t3'),
  ('letter_shuffle', 'solved', 4, 180, 'Up to 3:00',     'daily_anagram_solved_t4'),
  ('letter_shuffle', 'solved', 5, null, 'Up to 4:00',     'daily_anagram_solved_t5'),
  ('number_nook',    'solved', 1, 480, 'Up to 8:00',     'daily_sudoku_solved_t1'),
  ('number_nook',    'solved', 2, 720, 'Up to 12:00',    'daily_sudoku_solved_t2'),
  ('number_nook',    'solved', 3, 960, 'Up to 16:00',    'daily_sudoku_solved_t3'),
  ('number_nook',    'solved', 4, 1200, 'Up to 20:00',   'daily_sudoku_solved_t4'),
  ('number_nook',    'solved', 5, null, 'Over 20:00',    'daily_sudoku_solved_t5'),
  ('word_hunt',      'solved', 1,  90, 'Up to 1:30',     'daily_word_search_solved_t1'),
  ('word_hunt',      'solved', 2, 135, 'Up to 2:15',     'daily_word_search_solved_t2'),
  ('word_hunt',      'solved', 3, 180, 'Up to 3:00',     'daily_word_search_solved_t3'),
  ('word_hunt',      'solved', 4, 240, 'Up to 4:00',     'daily_word_search_solved_t4'),
  ('word_hunt',      'solved', 5, null, 'Up to 5:00',     'daily_word_search_solved_t5'),
  ('word_hunt',      'partial', 1, 6, '6 or 7 words',    'daily_word_search_partial_a'),
  ('word_hunt',      'partial', 2, 3, '3 to 5 words',    'daily_word_search_partial_b')
on conflict (game, kind, tier) do nothing;

-- The flat solved bonus is replaced by the bands. Switched off, not deleted.
update public.reward_rules
   set is_active = false
 where event_type in ('puzzle_solved', 'daily_trivia_correct', 'daily_anagram_solved', 'daily_sudoku_solved', 'daily_word_search_solved');

-- Pure lookup: the band rule for a result. Nothing is paid here.
create or replace function public.daily_band_event(p_game text, p_kind text, p_value numeric) returns text
language sql stable security definer set search_path = public as $$
  select b.event_type
    from public.daily_reward_bands b
    join public.reward_rules r on r.event_type = b.event_type
   where b.game = p_game and b.kind = p_kind
     and ((p_kind = 'solved' and (b.limit_value is null or p_value <= b.limit_value))
       or (p_kind = 'partial' and p_value >= b.limit_value))
   order by b.tier
   limit 1;
$$;

-- The extra rule to pay for one member's finished attempt on one day, decided from the database's own record
-- (never from anything the browser sent). Returns null when only the flat "finished" amount applies.
-- A solved attempt returns its speed (or guess) band; a Word Hunt that ran out of time returns its words-found band.
create or replace function public.daily_bonus_event(p_user_id uuid, p_game text, p_date date) returns text
language plpgsql stable security definer set search_path = public, daily as $$
declare
  v_sec numeric;
  v_n int;
  v_att record;
begin
  if p_game = 'five_tiles' then
    select guess_count into v_n from daily.puzzle_attempts
     where user_id = p_user_id and puzzle_date = p_date and status = 'solved';
    if not found then return null; end if;
    return public.daily_band_event('five_tiles', 'solved', v_n);
  elsif p_game = 'minute_quiz' then
    select ceil(extract(epoch from (finished_at - started_at))) into v_sec from daily.trivia_attempts
     where user_id = p_user_id and trivia_date = p_date and status = 'correct';
    if not found then return null; end if;
    return public.daily_band_event('minute_quiz', 'solved', v_sec);
  elsif p_game = 'letter_shuffle' then
    select ceil(solve_ms / 1000.0) into v_sec from daily.anagram_attempts
     where user_id = p_user_id and anagram_date = p_date and status = 'solved';
    if not found then return null; end if;
    return public.daily_band_event('letter_shuffle', 'solved', v_sec);
  elsif p_game = 'number_nook' then
    select ceil(solve_ms / 1000.0) into v_sec from daily.sudoku_attempts
     where user_id = p_user_id and sudoku_date = p_date and status = 'solved';
    if not found then return null; end if;
    return public.daily_band_event('number_nook', 'solved', v_sec);
  elsif p_game = 'word_hunt' then
    select status, end_reason, ceil(solve_ms / 1000.0) as sec, coalesce(cardinality(words_found), 0) as found into v_att
      from daily.word_search_attempts where user_id = p_user_id and search_date = p_date;
    if not found then return null; end if;
    if v_att.status = 'solved' then
      return public.daily_band_event('word_hunt', 'solved', v_att.sec);
    elsif v_att.status = 'unsolved' and v_att.end_reason = 'time' then
      return public.daily_band_event('word_hunt', 'partial', v_att.found);   -- giving up pays the flat played amount only
    end if;
    return null;
  end if;
  return null;
end $$;

revoke all on function public.daily_band_event(text, text, numeric) from public, anon, authenticated;
grant execute on function public.daily_band_event(text, text, numeric) to service_role;
revoke all on function public.daily_bonus_event(uuid, text, date) from public, anon, authenticated;
grant execute on function public.daily_bonus_event(uuid, text, date) to service_role;

-- The page facts (replaces buddy_board_daily_extras from 0080): your own clock, Five Tiles' yesterday word, and now
-- the pay bands for the "What it pays" card. Each band shows finished + band bonus, i.e. what the member really receives
-- (before the daily limit). "mine" marks the band the member's own finished attempt landed in.
create or replace function public.buddy_board_daily_extras(p_user_id uuid, p_board text) returns jsonb
language plpgsql stable security definer set search_path = public, daily as $$
declare
  v_today date := public.community_today();
  v_word text;
  v_start timestamptz;
  v_end timestamptz;
  v_run boolean := false;
  v_fin_ev text;
  v_fin public.reward_rules;
  v_mine text;
  v_bands jsonb;
  v_partial jsonb;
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

  v_fin_ev := case p_board when 'five_tiles' then 'puzzle_finished' when 'minute_quiz' then 'daily_trivia_finished'
                           when 'letter_shuffle' then 'daily_anagram_finished' when 'number_nook' then 'daily_sudoku_finished'
                           else 'daily_word_search_finished' end;
  select * into v_fin from public.reward_rules where event_type = v_fin_ev and is_active;
  v_mine := public.daily_bonus_event(p_user_id, p_board, v_today);

  select coalesce(jsonb_agg(jsonb_build_object('label', b.label, 'xp', coalesce(v_fin.xp, 0) + r.xp,
                                               'deskbits', coalesce(v_fin.deskbits, 0) + r.deskbits,
                                               'mine', b.event_type = v_mine) order by b.tier), '[]'::jsonb)
    into v_bands
    from public.daily_reward_bands b join public.reward_rules r on r.event_type = b.event_type and r.is_active
   where b.game = p_board and b.kind = 'solved';
  select coalesce(jsonb_agg(jsonb_build_object('label', b.label, 'xp', coalesce(v_fin.xp, 0) + r.xp,
                                               'deskbits', coalesce(v_fin.deskbits, 0) + r.deskbits,
                                               'mine', b.event_type = v_mine) order by b.tier), '[]'::jsonb)
    into v_partial
    from public.daily_reward_bands b join public.reward_rules r on r.event_type = b.event_type and r.is_active
   where b.game = p_board and b.kind = 'partial';

  return jsonb_build_object(
    'yesterday_word', v_word,
    'started_ms', case when coalesce(v_run, false) then (extract(epoch from v_start) * 1000)::bigint end,
    'elapsed_ms', case when v_end is not null then (extract(epoch from (v_end - v_start)) * 1000)::bigint end,
    'bands', v_bands,
    'partial_bands', v_partial,
    'played', jsonb_build_object('xp', coalesce(v_fin.xp, 0), 'deskbits', coalesce(v_fin.deskbits, 0))
  );
end $$;

revoke all on function public.buddy_board_daily_extras(uuid, text) from public, anon, authenticated;
grant execute on function public.buddy_board_daily_extras(uuid, text) to service_role;

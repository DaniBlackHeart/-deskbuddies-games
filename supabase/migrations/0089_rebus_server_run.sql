-- Type What You See, server-run.
--
-- Type What You See no longer needs a human host. Any member starts a game
-- (Solo or Teams), players tag themselves "ready", a short countdown runs, and
-- the server paces everything after that: each puzzle's reveal, the 5-second
-- pause, the next puzzle, the Sprint, and the Final Round. The players'
-- browsers only say "something may be due"; the server checks its stored
-- deadlines and the first valid call wins (the same way Trivia, Impostor and
-- Wheel already work).
--
-- This only adds columns and allows one new status. Older host-run sessions
-- (all ended) are untouched: server_run stays false for them.

-- 1. Session columns -------------------------------------------------------
-- next_step_at: when the server moves on from a pause (the 5-second reveal
--               after a puzzle, the gap before the Sprint, between the two
--               Sprint turns, before the Final, and before the game closes).
-- end_reason  : why the game ended (finished, cancelled, idle, empty,
--               walkover, mod). Informational only.
alter table public.rebus_sessions
  add column if not exists server_run        boolean     not null default false,
  add column if not exists min_players       integer     not null default 2,
  add column if not exists countdown_ends_at timestamptz,
  add column if not exists next_step_at      timestamptz,
  add column if not exists last_activity_at  timestamptz not null default now(),
  add column if not exists end_reason        text;

-- 'starting' = everyone is ready and the 3-second countdown is running.
do $$
declare c text;
begin
  for c in
    select conname from pg_constraint
     where conrelid = 'public.rebus_sessions'::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) like '%status%'
  loop
    execute format('alter table public.rebus_sessions drop constraint %I', c);
  end loop;
end $$;

alter table public.rebus_sessions
  add constraint rebus_sessions_status_check
  check (status in (
    'lobby', 'starting', 'live', 'reveal', 'round_ended',
    'sprint_setup', 'sprint_p1', 'sprint_p2', 'sprint_done',
    'final_live', 'final_reveal', 'ended'
  ));

-- 2. Player columns ----------------------------------------------------------
-- ready          : the player tagged themselves ready in the lobby
-- abandoned_at   : the player left mid-game (or dropped for 2+ minutes). They
--                  can't rejoin that session and earn no rewards from it.
-- last_seen_at   : refreshed by the player's browser; 2 minutes without it
--                  counts as leaving.
alter table public.rebus_participants
  add column if not exists ready        boolean     not null default false,
  add column if not exists abandoned_at timestamptz,
  add column if not exists last_seen_at timestamptz not null default now();

-- Writes to rebus_participants / rebus_teams stay Edge-Function-only (0047
-- already removed the browser-side insert/update policies). Reads are
-- unchanged: nothing secret lives in these columns.

-- 3. The member who starts a server-run game is NOT a host ---------------------
-- host_id on a server-run session only records who started it. Several policies
-- (0043) let "the host" read the puzzle snapshot (answers included), the Sprint
-- pool and everyone's answers straight from the browser. For server-run Type What
-- You See sessions nobody counts as the host any more (MODs keep their own
-- policies). Same function as 0088, with the rebus line changed.
create or replace function public.is_session_host(p_game text, p_session_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select public.is_verified_member() and coalesce(
    case p_game
      when 'trivia'   then (select host_id = auth.uid() and not server_run from public.trivia_sessions where id = p_session_id)
      when 'feud'     then (select host_id = auth.uid() from public.feud_sessions     where id = p_session_id)
      when 'uno'      then (select host_id = auth.uid() and not server_run from public.uno_sessions where id = p_session_id)
      when 'impostor' then (select host_id = auth.uid() and not server_run from public.impostor_sessions where id = p_session_id)
      when 'wheel'    then (select host_id = auth.uid() and not server_run from public.wheel_sessions where id = p_session_id)
      when 'rebus'    then (select host_id = auth.uid() and not server_run from public.rebus_sessions where id = p_session_id)
    end,
    false
  );
$$;

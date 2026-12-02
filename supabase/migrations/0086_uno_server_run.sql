-- UNO, server-run.
--
-- UNO no longer needs a human host. Any member starts a game, players tag
-- themselves "ready", a 3-second countdown runs, and the server deals and keeps
-- time (a 60-second turn timer). The players' browsers only say "something may
-- be due" and the server checks its own stored deadlines, exactly like Trivia
-- (migration 0085), Impostor and Wheel.
--
-- This only adds columns and allows one new status. Older host-run sessions
-- (all ended) are untouched: server_run stays false for them.

-- 1. Session columns -------------------------------------------------------
-- server_run        : true for games started by a member with no host
-- min_players       : players needed before the countdown can start
-- countdown_ends_at : when the 3-second countdown finishes
-- turn_deadline     : when the current player's 60 seconds run out
-- last_activity_at  : last time anyone did something (idle sessions get closed)
-- end_reason        : why it ended: win, walkover (everyone else left), idle,
--                     cancelled (starter cancelled the lobby), mod, empty.
--                     Reward hooks use this later so a walkover earns no win bonus.
alter table public.uno_sessions
  add column if not exists server_run        boolean     not null default false,
  add column if not exists min_players       integer     not null default 2,
  add column if not exists countdown_ends_at timestamptz,
  add column if not exists turn_deadline     timestamptz,
  add column if not exists last_activity_at  timestamptz not null default now(),
  add column if not exists end_reason        text;

-- 'starting' = everyone is ready and the 3-second countdown is running.
do $$
declare c text;
begin
  for c in
    select conname from pg_constraint
     where conrelid = 'public.uno_sessions'::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) like '%status%'
  loop
    execute format('alter table public.uno_sessions drop constraint %I', c);
  end loop;
end $$;

alter table public.uno_sessions
  add constraint uno_sessions_status_check
  check (status in ('lobby', 'starting', 'live', 'ended'));

-- 2. Player columns ----------------------------------------------------------
-- ready        : tagged ready in the lobby
-- abandoned_at : left mid-game, dropped for 2+ minutes, or missed 3 turns in a
--                row. They can't rejoin that session and earn no rewards from it.
-- last_seen_at : refreshed by the player's browser; 2 minutes without it counts
--                as leaving.
-- missed_turns : turns in a row that ran out of time (3 = abandoned)
alter table public.uno_participants
  add column if not exists ready        boolean     not null default false,
  add column if not exists abandoned_at timestamptz,
  add column if not exists last_seen_at timestamptz not null default now(),
  add column if not exists missed_turns integer     not null default 0;

-- Writes to both tables stay Edge-Function-only (no insert/update policies).
-- Reads are unchanged: nothing secret lives in these columns (hands stay in
-- uno_hands, readable only by their owner).

-- 3. The member who starts a server-run game is NOT a host ---------------------
-- host_id on a server-run session only records who started it. No UNO table
-- policy uses is_session_host today, but keep it honest so a later policy can't
-- accidentally hand the starter host powers.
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
      when 'impostor' then (select host_id = auth.uid() from public.impostor_sessions where id = p_session_id)
      when 'wheel'    then (select host_id = auth.uid() from public.wheel_sessions    where id = p_session_id)
      when 'rebus'    then (select host_id = auth.uid() from public.rebus_sessions    where id = p_session_id)
    end,
    false
  );
$$;

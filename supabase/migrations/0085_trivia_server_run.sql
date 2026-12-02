-- Trivia Night, server-run.
--
-- Trivia no longer needs a human host. Any member starts a game, players tag
-- themselves "ready", a short countdown runs, and the server paces the
-- questions (the players' browsers just say "time's up" and the server checks
-- the deadline, the same way Impostor and Wheel already work).
--
-- This only adds columns and allows one new status. The older host-run
-- sessions (all ended) are untouched: server_run stays false for them.

-- 1. Session columns -------------------------------------------------------
alter table public.trivia_sessions
  add column if not exists server_run        boolean     not null default false,
  add column if not exists min_players       integer     not null default 2,
  add column if not exists countdown_ends_at timestamptz,
  add column if not exists reveal_ends_at    timestamptz,
  add column if not exists last_activity_at  timestamptz not null default now();

-- 'starting' = everyone is ready and the 3-second countdown is running.
do $$
declare c text;
begin
  for c in
    select conname from pg_constraint
     where conrelid = 'public.trivia_sessions'::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) like '%status%'
  loop
    execute format('alter table public.trivia_sessions drop constraint %I', c);
  end loop;
end $$;

alter table public.trivia_sessions
  add constraint trivia_sessions_status_check
  check (status in ('draft', 'lobby', 'starting', 'live', 'grading', 'ended'));

-- 2. Player columns ----------------------------------------------------------
-- ready          : the player tagged themselves ready in the lobby
-- abandoned_at   : the player left mid-game (or dropped for 2+ minutes). They
--                  can't rejoin that session and earn no rewards from it.
-- last_seen_at   : refreshed by the player's browser; 2 minutes without it
--                  counts as leaving.
alter table public.session_participants
  add column if not exists ready        boolean     not null default false,
  add column if not exists abandoned_at timestamptz,
  add column if not exists last_seen_at timestamptz not null default now();

-- Writes to both tables stay Edge-Function-only (no insert/update policies),
-- exactly as before. Reads are unchanged: nothing secret lives in these columns.

-- 3. The member who starts a server-run game is NOT a host ---------------------
-- host_id on a server-run session only records who started it. Without this, the
-- "host reads" policies from 0043/0044 would let that member read the session's
-- correct answers and everyone's answers straight from the browser. For server-run
-- Trivia sessions nobody counts as the host any more (MODs keep their own policies).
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
      when 'uno'      then (select host_id = auth.uid() from public.uno_sessions      where id = p_session_id)
      when 'impostor' then (select host_id = auth.uid() from public.impostor_sessions where id = p_session_id)
      when 'wheel'    then (select host_id = auth.uid() from public.wheel_sessions    where id = p_session_id)
      when 'rebus'    then (select host_id = auth.uid() from public.rebus_sessions    where id = p_session_id)
    end,
    false
  );
$$;

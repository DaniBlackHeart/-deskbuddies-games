-- Wheel of Fortune, server-run.
--
-- Wheel no longer needs a human host. Any member starts a game (Solo or Teams),
-- players tag themselves "ready", a 3-second countdown runs, and the server runs
-- the rounds, timers, tiebreaker and Bonus Round. Players' browsers only say
-- "something may be due" and the server checks its own stored deadlines (same as
-- Trivia 0085, UNO 0086 and Impostor 0087).
--
-- Older host-run sessions (all ended) are untouched: server_run stays false.

-- 1. Session columns -------------------------------------------------------
-- end_reason: finished (the Bonus Round was played), walkover (too few players or
--             teams left), idle, cancelled, mod, empty. Reward hooks use this later.
-- min_players: Solo = players needed, Teams = teams needed.
alter table public.wheel_sessions
  add column if not exists server_run        boolean     not null default false,
  add column if not exists min_players       integer     not null default 2,
  add column if not exists countdown_ends_at timestamptz,
  add column if not exists last_activity_at  timestamptz not null default now(),
  add column if not exists end_reason        text;

do $$
declare c text;
begin
  for c in
    select conname from pg_constraint
     where conrelid = 'public.wheel_sessions'::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) like '%status%'
  loop
    execute format('alter table public.wheel_sessions drop constraint %I', c);
  end loop;
end $$;

alter table public.wheel_sessions
  add constraint wheel_sessions_status_check
  check (status in ('lobby', 'starting', 'live', 'tiebreaker', 'bonus_category_choice', 'bonus_letter_choice', 'bonus_solving', 'ended'));

-- 2. Player columns ----------------------------------------------------------
-- ready        : tagged ready in the lobby
-- abandoned_at : left mid-game or dropped for 2+ minutes; can't rejoin, no rewards.
--                Their turns are skipped (Teams: their team carries on without them).
-- last_seen_at : refreshed by the player's browser; 2 minutes without it = left
alter table public.wheel_participants
  add column if not exists ready        boolean     not null default false,
  add column if not exists abandoned_at timestamptz,
  add column if not exists last_seen_at timestamptz not null default now();

-- Writes stay Edge-Function-only. The phrase text stays in wheel_round_secrets /
-- wheel_bonus_secrets (no policies, never client-facing).

-- 3. The member who starts a server-run game is NOT a host ---------------------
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
      when 'rebus'    then (select host_id = auth.uid() from public.rebus_sessions    where id = p_session_id)
    end,
    false
  );
$$;

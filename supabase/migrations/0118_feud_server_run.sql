-- Family Feud, server-run.
--
-- Family Feud no longer needs a human host. Any member starts a game, players pick a team and tag
-- themselves "ready", a 3-second countdown runs, and the server runs every step: the 7-second buzz window,
-- the 10-second answer windows, the answer reveals, the 5-second gap between questions and the whole of
-- Fast Money. The players' browsers only say "something may be due" and the server checks its own stored
-- deadlines (same method as Trivia 0085, UNO 0086, Impostor 0087, Wheel 0088 and Type What You See 0089).
--
-- This only adds columns, allows new statuses and refreshes two helper functions. Older host-run sessions
-- (all ended) are untouched: server_run stays false for them.

-- 1. Session columns ------------------------------------------------------------
-- server_run            : true for games started by a member with no host
-- min_players           : players needed (in total) before the countdown can start
-- countdown_ends_at     : when the 3-second countdown finishes
-- phase_ends_at         : when the session-level step in progress is due (Fast Money pick / intro / reveals)
-- fastmoney_p1_revealed : how many of Player 1's Fast Money answers have been shown so far
-- fastmoney_p2_revealed : same for Player 2
-- end_reason            : finished | walkover | idle | cancelled | mod | empty (reward hooks read this)
-- version               : bumped on every server step so two browsers can never apply the same step twice
alter table public.feud_sessions
  add column if not exists server_run            boolean     not null default false,
  add column if not exists min_players           integer     not null default 4,
  add column if not exists countdown_ends_at     timestamptz,
  add column if not exists phase_ends_at         timestamptz,
  add column if not exists fastmoney_p1_revealed integer     not null default 0,
  add column if not exists fastmoney_p2_revealed integer     not null default 0,
  add column if not exists end_reason            text,
  add column if not exists version               integer     not null default 0;

-- New statuses:
--   starting            everyone is ready, the 3-second countdown is running
--   fastmoney_pick      the winning team has 30 seconds to choose its two Fast Money players
--   fastmoney_p1_reveal Player 1's answers are being shown, one every 5 seconds
--   fastmoney_p2_reveal Player 2's answers are being shown, one every 5 seconds
-- (fastmoney_setup is now the 5-second gap before the Fast Money questions appear.)
alter table public.feud_sessions drop constraint if exists feud_sessions_status_check;
alter table public.feud_sessions
  add constraint feud_sessions_status_check
  check (status in (
    'lobby', 'starting', 'live', 'main_ended', 'tiebreaker',
    'fastmoney_pick', 'fastmoney_setup', 'fastmoney_p1', 'fastmoney_p1_reveal',
    'fastmoney_p2', 'fastmoney_p2_reveal', 'fastmoney_reveal', 'ended'
  ));

-- 2. Player columns ----------------------------------------------------------------
-- ready        : tagged ready in the lobby
-- abandoned_at : left mid-game or dropped for 2+ minutes. Can't rejoin that session, earns no rewards.
-- last_seen_at : refreshed by the player's browser; 2 minutes without it counts as leaving.
alter table public.feud_participants
  add column if not exists ready        boolean     not null default false,
  add column if not exists abandoned_at timestamptz,
  add column if not exists last_seen_at timestamptz not null default now();

-- 3. Round columns -----------------------------------------------------------------
-- buzz_deadline  : end of the 7-second buzz window in a face-off
-- reveal_next_at : when the next unrevealed answer is shown (one every 5 seconds, least to most points)
-- next_round_at  : when the next question starts (10 seconds of full board, then 5 seconds)
-- version        : bumped on every server step (see above)
alter table public.feud_rounds
  add column if not exists buzz_deadline  timestamptz,
  add column if not exists reveal_next_at timestamptz,
  add column if not exists next_round_at  timestamptz,
  add column if not exists version        integer not null default 0;

-- 'reveal' = the round is decided and the rest of the board is being shown, one answer every 5 seconds.
do $$
declare c text;
begin
  for c in
    select conname from pg_constraint
     where conrelid = 'public.feud_rounds'::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) like '%faceoff_decision%'
  loop
    execute format('alter table public.feud_rounds drop constraint %I', c);
  end loop;
end $$;

alter table public.feud_rounds
  add constraint feud_rounds_status_check
  check (status in ('faceoff', 'faceoff_decision', 'board', 'steal', 'lost_reveal', 'reveal', 'complete'));

-- Writes to these tables stay Edge-Function-only (no new insert/update policies).

-- 4. Idle sessions and the "live now" list ------------------------------------------
-- Same as 0090, with two changes for Family Feud: a countdown ('starting') counts as a lobby for the
-- 10-minute limit, and the player count leaves out anyone who left. Idle Feud games now record
-- end_reason = 'idle' like the other games.
create or replace function public.close_idle_games()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  closed integer := 0;
  r record;
begin
  -- The service role has no auth.uid(); members must be verified.
  if auth.uid() is not null and not public.is_verified_member() then
    return 0;
  end if;

  for r in
    select 'trivia' as game, id from public.trivia_sessions
     where status <> 'ended'
       and last_activity_at < now() - (case when status in ('draft', 'lobby', 'starting') then interval '10 minutes' else interval '5 minutes' end)
    union all
    select 'feud', id from public.feud_sessions
     where status <> 'ended'
       and last_activity_at < now() - (case when status in ('lobby', 'starting') then interval '10 minutes' else interval '5 minutes' end)
    union all
    select 'uno', id from public.uno_sessions
     where status <> 'ended'
       and last_activity_at < now() - (case when status in ('lobby', 'starting') then interval '10 minutes' else interval '5 minutes' end)
    union all
    select 'impostor', id from public.impostor_sessions
     where status <> 'ended'
       and last_activity_at < now() - (case when status in ('lobby', 'starting') then interval '10 minutes' else interval '5 minutes' end)
    union all
    select 'wheel', id from public.wheel_sessions
     where status <> 'ended'
       and last_activity_at < now() - (case when status in ('lobby', 'starting') then interval '10 minutes' else interval '5 minutes' end)
    union all
    select 'rebus', id from public.rebus_sessions
     where status <> 'ended'
       and last_activity_at < now() - (case when status in ('lobby', 'starting') then interval '10 minutes' else interval '5 minutes' end)
  loop
    case r.game
      when 'trivia'   then update public.trivia_sessions   set status = 'ended', ended_at = now(), spectator_id = null where id = r.id and status <> 'ended';
      when 'feud'     then update public.feud_sessions     set status = 'ended', ended_at = now(), spectator_id = null, end_reason = 'idle' where id = r.id and status <> 'ended';
      when 'uno'      then update public.uno_sessions      set status = 'ended', ended_at = now(), spectator_id = null, end_reason = 'idle' where id = r.id and status <> 'ended';
      when 'impostor' then update public.impostor_sessions set status = 'ended', ended_at = now(), spectator_id = null, end_reason = 'idle' where id = r.id and status <> 'ended';
      when 'wheel'    then update public.wheel_sessions    set status = 'ended', ended_at = now(), spectator_id = null, end_reason = 'idle' where id = r.id and status <> 'ended';
      when 'rebus'    then update public.rebus_sessions    set status = 'ended', ended_at = now(), spectator_id = null, end_reason = 'idle' where id = r.id and status <> 'ended';
    end case;
    delete from public.active_session_lock where session_id = r.id;
    delete from public.member_game_slots where session_id = r.id;
    closed := closed + 1;
  end loop;
  return closed;
end;
$$;


revoke all on function public.close_idle_games() from public, anon;
grant execute on function public.close_idle_games() to authenticated, service_role;

create or replace function public.live_games()
returns table (
  game text,
  session_id uuid,
  status text,
  host_username text,
  player_count int,
  created_at timestamptz,
  my_role text,
  i_am_spectating boolean
)
language sql
security definer
set search_path = public
stable
as $$
  select live.*,
         (select m.role from public.member_game_slots m
           where m.user_id = auth.uid() and m.slot_kind = 'active' and m.session_id = live.session_id) as my_role,
         exists (select 1 from public.member_game_slots m
           where m.user_id = auth.uid() and m.slot_kind = 'spectate' and m.session_id = live.session_id) as i_am_spectating
  from (
    select 'trivia'::text as game, s.id as session_id, s.status::text, p.username as host_username,
           (select count(*)::int from public.session_participants x where x.session_id = s.id and x.abandoned_at is null) as player_count,
           s.created_at
      from public.trivia_sessions s left join public.profiles p on p.id = s.host_id
     where s.status <> 'ended'
       and s.last_activity_at >= now() - (case when s.status in ('draft', 'lobby', 'starting') then interval '10 minutes' else interval '5 minutes' end)
    union all
    select 'feud', s.id, s.status::text, p.username,
           (select count(*)::int from public.feud_participants x where x.session_id = s.id and x.abandoned_at is null), s.created_at
      from public.feud_sessions s left join public.profiles p on p.id = s.host_id
     where s.status <> 'ended'
       and s.last_activity_at >= now() - (case when s.status in ('lobby', 'starting') then interval '10 minutes' else interval '5 minutes' end)
    union all
    select 'uno', s.id, s.status::text, p.username,
           (select count(*)::int from public.uno_participants x where x.session_id = s.id and x.abandoned_at is null), s.created_at
      from public.uno_sessions s left join public.profiles p on p.id = s.host_id
     where s.status <> 'ended'
       and s.last_activity_at >= now() - (case when s.status in ('lobby', 'starting') then interval '10 minutes' else interval '5 minutes' end)
    union all
    select 'impostor', s.id, s.status::text, p.username,
           (select count(*)::int from public.impostor_participants x where x.session_id = s.id and x.abandoned_at is null), s.created_at
      from public.impostor_sessions s left join public.profiles p on p.id = s.host_id
     where s.status <> 'ended'
       and s.last_activity_at >= now() - (case when s.status in ('lobby', 'starting') then interval '10 minutes' else interval '5 minutes' end)
    union all
    select 'wheel', s.id, s.status::text, p.username,
           (select count(*)::int from public.wheel_participants x where x.session_id = s.id and x.abandoned_at is null), s.created_at
      from public.wheel_sessions s left join public.profiles p on p.id = s.host_id
     where s.status <> 'ended'
       and s.last_activity_at >= now() - (case when s.status in ('lobby', 'starting') then interval '10 minutes' else interval '5 minutes' end)
    union all
    select 'rebus', s.id, s.status::text, p.username,
           (select count(*)::int from public.rebus_participants x where x.session_id = s.id and x.abandoned_at is null), s.created_at
      from public.rebus_sessions s left join public.profiles p on p.id = s.host_id
     where s.status <> 'ended'
       and s.last_activity_at >= now() - (case when s.status in ('lobby', 'starting') then interval '10 minutes' else interval '5 minutes' end)
  ) live
  where public.is_verified_member()
  order by live.created_at desc;
$$;


revoke all on function public.live_games() from public, anon;
grant execute on function public.live_games() to authenticated;

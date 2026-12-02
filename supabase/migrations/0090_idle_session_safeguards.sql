-- Idle session safeguards for all six games.
--
-- Rules (agreed 2 Dec 2026): a game left idle too long is closed the next time someone
-- opens a games page or presses Start (no scheduled job). 10 minutes idle in a lobby,
-- 5 minutes idle mid-game. The "live now" list hides idle sessions, and the number of
-- players excludes anyone who left.
--
-- Trivia, UNO, Impostor, Wheel and Type What You See already keep last_activity_at
-- (their servers stamp it on every step). Family Feud is host-run: feud-host and
-- feud-play now stamp it whenever the host or a player in the game does something.

alter table public.feud_sessions
  add column if not exists last_activity_at timestamptz not null default now();

-- 1. Close idle games --------------------------------------------------------
-- Callable by any verified member (and by the Edge Functions' service role). It can only
-- ever end a session that really has been idle past the limit, frees its lock and every
-- member's slot for it, and does nothing otherwise. Players still on that game's screen
-- find out on their next heartbeat / refresh (the session is simply 'ended').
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
       and last_activity_at < now() - (case when status = 'lobby' then interval '10 minutes' else interval '5 minutes' end)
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
      when 'feud'     then update public.feud_sessions     set status = 'ended', ended_at = now(), spectator_id = null where id = r.id and status <> 'ended';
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

-- 2. "Live now" hides idle sessions and counts only players still in ------------
-- Same shape as before (0043), so nothing that reads it changes. A session that has gone
-- idle past its limit just isn't listed; it is closed for real the next time someone opens
-- a games page or presses Start.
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
           (select count(*)::int from public.feud_participants x where x.session_id = s.id), s.created_at
      from public.feud_sessions s left join public.profiles p on p.id = s.host_id
     where s.status <> 'ended'
       and s.last_activity_at >= now() - (case when s.status = 'lobby' then interval '10 minutes' else interval '5 minutes' end)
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

-- 0128_in_between.sql
-- In Between, the seventh party game (server-run, with the room kit: table pot, room chat, hall of fame, Play again).
--
-- How the game works (Debbie_In_Between_Mechanics_Draft_v0, v2, 9 Dec 2026; all numbers are provisional config in the
-- Edge Function, not production policy):
--   * 3 to 8 players. Each round the server deals every player still in two cards (a "post" pair). Equal or
--     back-to-back ranks are redealt privately. Everyone then picks Deal or Fold at the same time (30 seconds).
--   * Deal: the server draws a third card. Strictly between the two posts wins the round, anything else loses and
--     knocks the player out. Fold is a safe pass: stay in, cannot win that round.
--   * Exactly one round winner ends the game. Two or more winners: losers out, everyone else plays another round.
--     No winner: dealers who lost are out and folders stay (if nobody folded, nobody is out and the round replays).
--     After 2 rounds in a row with no winner, Fold is switched off until a round has a winner.
--   * Rewards follow the existing server-run rules (see gameRewards.ts). The table pot reuses 0119's pot functions.
--
-- Where the secrets live (same split as UNO, 0011):
--   in_between_sessions / in_between_participants : public state only (round, phase, who has locked in, who is out).
--   in_between_hands      : each player's own two cards and own choice. RLS "read own row only", not in realtime.
--   in_between_deck_state : the shuffled draw pile. RLS on, NO policies: only the Edge Functions (service role) read it.
--   in_between_rounds     : the public log of a settled round (dealers' cards, third cards, outcomes). Rows only exist
--                           after the reveal. Folded hands are never written to it.
-- Every write goes through the in-between-play Edge Function (service role). No insert/update policies.

-- 1. Sessions ------------------------------------------------------------------------------
create table public.in_between_sessions (
  id                uuid primary key default gen_random_uuid(),
  host_id           uuid not null references public.profiles (id),   -- only records who started it; no host powers
  status            text not null default 'lobby' check (status in ('lobby', 'starting', 'live', 'ended')),
  server_run        boolean not null default true,
  min_players       integer not null default 3,
  countdown_ends_at timestamptz,
  last_activity_at  timestamptz not null default now(),
  end_reason        text,            -- win, walkover, idle, cancelled, mod, empty
  winner_id         uuid references public.profiles (id),
  spectator_id      uuid references public.profiles (id),            -- unused, kept so close_idle_games() treats every game alike
  -- Round state
  round_no          integer not null default 0,
  phase             text check (phase in ('deciding', 'reveal')),
  phase_deadline    timestamptz,     -- end of the 30-second decision, or of the 5-second reveal
  fold_off          boolean not null default false,                   -- stall guard: Fold switched off this round
  quiet_rounds      integer not null default 0,                       -- rounds in a row with no winner
  state_version     integer not null default 0,
  -- Room kit (same columns and meaning as uno_sessions, 0120)
  pot_buyin         integer not null default 0 check (pot_buyin between 0 and 500),
  pot_payout        text not null default 'winner' check (pot_payout in ('winner', 'top3')),
  next_session_id   uuid references public.in_between_sessions (id) on delete set null,
  created_at        timestamptz not null default now(),
  started_at        timestamptz,
  ended_at          timestamptz
);
create index idx_in_between_sessions_status on public.in_between_sessions (status);

alter table public.in_between_sessions enable row level security;
create policy "in_between_sessions: members read"
  on public.in_between_sessions for select
  using (public.is_verified_member());

-- 2. Participants ----------------------------------------------------------------------------
create table public.in_between_participants (
  id           uuid primary key default gen_random_uuid(),
  session_id   uuid not null references public.in_between_sessions (id) on delete cascade,
  user_id      uuid not null references public.profiles (id),
  seat_order   integer not null,
  ready        boolean not null default false,
  decided      boolean not null default false,   -- locked in this round (public; the choice itself is private)
  out_round    integer,                          -- the round they were knocked out in (null = still in)
  finish_rank  integer,                          -- set when the game ends; ties share a rank
  finished_at  timestamptz,
  abandoned_at timestamptz,                      -- left, dropped for 2 minutes, or timed out 3 rounds in a row
  last_seen_at timestamptz not null default now(),
  missed_turns integer not null default 0,       -- rounds in a row that ran out of time
  joined_at    timestamptz not null default now(),
  unique (session_id, user_id),
  unique (session_id, seat_order)
);
create index idx_in_between_participants_session on public.in_between_participants (session_id, seat_order);

alter table public.in_between_participants enable row level security;
create policy "in_between_participants: members read roster"
  on public.in_between_participants for select
  using (public.is_verified_member());

-- 3. Hands: a player's own two cards and own choice -----------------------------------------
create table public.in_between_hands (
  session_id uuid not null references public.in_between_sessions (id) on delete cascade,
  user_id    uuid not null references public.profiles (id),
  round_no   integer not null,
  cards      jsonb not null default '[]'::jsonb,    -- [{rank: 2..14, suit: "tabby"|"key"|"pencil"|"book"}, ...] low card first
  choice     text check (choice in ('deal', 'fold')),
  redeals    integer not null default 0,           -- dead hands dealt again this round (shown to the player only)
  primary key (session_id, user_id)
);
alter table public.in_between_hands enable row level security;
create policy "in_between_hands: read own hand only"
  on public.in_between_hands for select
  using (user_id = auth.uid());

-- 4. The draw pile: not client-facing at all ------------------------------------------------
create table public.in_between_deck_state (
  session_id uuid primary key references public.in_between_sessions (id) on delete cascade,
  draw_pile  jsonb not null default '[]'::jsonb
);
alter table public.in_between_deck_state enable row level security;
-- No policies on purpose.

-- 5. Public round log: written only when a round is settled ---------------------------------
create table public.in_between_rounds (
  session_id uuid not null references public.in_between_sessions (id) on delete cascade,
  round_no   integer not null,
  results    jsonb not null default '[]'::jsonb,   -- [{user_id, choice: "deal"|"fold", cards?, third?, outcome: "win"|"lose"|"safe"}]
  winners    integer not null default 0,
  created_at timestamptz not null default now(),
  primary key (session_id, round_no)
);
alter table public.in_between_rounds enable row level security;
create policy "in_between_rounds: members read"
  on public.in_between_rounds for select
  using (public.is_verified_member());

-- 6. Realtime: sessions and participants only (never hands or the deck) ---------------------
alter publication supabase_realtime add table public.in_between_sessions;
alter publication supabase_realtime add table public.in_between_participants;

-- 7. Server-run: the starter is not a host --------------------------------------------------
-- Nothing in is_session_host() knows 'in_between', so it already answers false for it. Nothing to change.

-- 8. Reports, idle close, live list, chat and stale pots now know In Between ---------------------

do $$
declare c text;
begin
  for c in
    select conname from pg_constraint
     where conrelid = 'public.game_reports'::regclass and contype = 'c'
       and pg_get_constraintdef(oid) like '%trivia%'
  loop
    execute format('alter table public.game_reports drop constraint %I', c);
  end loop;
end $$;
alter table public.game_reports
  add constraint game_reports_game_check
  check (game in ('trivia', 'uno', 'impostor', 'wheel', 'rebus', 'feud', 'in_between'));

create or replace function public.game_has_member(p_game text, p_session uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case p_game
    when 'trivia'   then exists (select 1 from public.session_participants where session_id = p_session and user_id = p_user)
    when 'uno'      then exists (select 1 from public.uno_participants      where session_id = p_session and user_id = p_user)
    when 'impostor' then exists (select 1 from public.impostor_participants where session_id = p_session and user_id = p_user)
    when 'wheel'    then exists (select 1 from public.wheel_participants    where session_id = p_session and user_id = p_user)
    when 'rebus'    then exists (select 1 from public.rebus_participants    where session_id = p_session and user_id = p_user)
    when 'in_between' then exists (select 1 from public.in_between_participants where session_id = p_session and user_id = p_user)
    when 'feud'     then exists (select 1 from public.feud_participants     where session_id = p_session and user_id = p_user)
                      or exists (select 1 from public.feud_sessions where id = p_session and host_id = p_user)
    else false end;
$$;

create or replace function public.game_session_recent(p_game text, p_session uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare v_ended timestamptz; v_found boolean := false;
begin
  if p_game = 'trivia' then select ended_at, true into v_ended, v_found from public.trivia_sessions where id = p_session;
  elsif p_game = 'uno' then select ended_at, true into v_ended, v_found from public.uno_sessions where id = p_session;
  elsif p_game = 'impostor' then select ended_at, true into v_ended, v_found from public.impostor_sessions where id = p_session;
  elsif p_game = 'wheel' then select ended_at, true into v_ended, v_found from public.wheel_sessions where id = p_session;
  elsif p_game = 'rebus' then select ended_at, true into v_ended, v_found from public.rebus_sessions where id = p_session;
  elsif p_game = 'in_between' then select ended_at, true into v_ended, v_found from public.in_between_sessions where id = p_session;
  elsif p_game = 'feud' then select ended_at, true into v_ended, v_found from public.feud_sessions where id = p_session;
  end if;
  return coalesce(v_found, false) and (v_ended is null or v_ended > now() - interval '24 hours');
end;
$$;

create or replace function public.game_report_players(p_user uuid, p_game text, p_session uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_ids uuid[];
begin
  if p_game not in ('trivia', 'uno', 'impostor', 'wheel', 'rebus', 'feud', 'in_between') then return '[]'::jsonb; end if;
  if not public.game_has_member(p_game, p_session, p_user) or not public.game_session_recent(p_game, p_session) then
    return '[]'::jsonb;
  end if;
  v_ids := case p_game
    when 'trivia'   then array(select user_id from public.session_participants where session_id = p_session)
    when 'uno'      then array(select user_id from public.uno_participants where session_id = p_session)
    when 'impostor' then array(select user_id from public.impostor_participants where session_id = p_session)
    when 'wheel'    then array(select user_id from public.wheel_participants where session_id = p_session)
    when 'rebus'    then array(select user_id from public.rebus_participants where session_id = p_session)
    when 'in_between' then array(select user_id from public.in_between_participants where session_id = p_session)
    else array(select user_id from public.feud_participants where session_id = p_session
               union select host_id from public.feud_sessions where id = p_session)
  end;
  return coalesce((select jsonb_agg(jsonb_build_object('user_id', p.id, 'username', p.username) order by p.username)
                     from public.profiles p where p.id = any (v_ids) and p.id <> p_user), '[]'::jsonb);
end;
$$;

create or replace function public.game_report_submit(p_reporter uuid, p_game text, p_session uuid, p_reported uuid, p_reason text, p_note text) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_today date := public.community_today();
  v_tz text;
  v_count integer;
begin
  if p_game not in ('trivia', 'uno', 'impostor', 'wheel', 'rebus', 'feud', 'in_between')
     or p_reason not in ('cheating', 'abuse', 'spoiling', 'other')
     or (v_note is not null and char_length(v_note) > 200)
     or (p_reason = 'other' and (v_note is null or char_length(v_note) < 3)) then
    return 'bad_input';
  end if;
  if p_reporter = p_reported then return 'own'; end if;
  if not public.game_has_member(p_game, p_session, p_reporter) or not public.game_has_member(p_game, p_session, p_reported) then
    return 'not_in_game';
  end if;
  if not public.game_session_recent(p_game, p_session) then return 'too_old'; end if;

  -- One member at a time, so the daily limit holds under double clicks.
  perform pg_advisory_xact_lock(hashtextextended('game_report:' || p_reporter::text, 0));
  if exists (select 1 from public.game_reports where session_id = p_session and reporter = p_reporter and reported = p_reported) then
    return 'duplicate';
  end if;
  select community_timezone into v_tz from public.earning_settings where id;
  select count(*) into v_count from public.game_reports
   where reporter = p_reporter and (created_at at time zone v_tz)::date = v_today;
  if v_count >= 5 then return 'limit'; end if;

  insert into public.game_reports (game, session_id, reporter, reported, reason, note)
  values (p_game, p_session, p_reporter, p_reported, p_reason, v_note);
  return 'ok';
end;
$$;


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
    union all
    select 'in_between', id from public.in_between_sessions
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
      when 'in_between' then update public.in_between_sessions set status = 'ended', ended_at = now(), spectator_id = null, end_reason = 'idle' where id = r.id and status <> 'ended';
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
    union all
    select 'in_between', s.id, s.status::text, p.username,
           (select count(*)::int from public.in_between_participants x where x.session_id = s.id and x.abandoned_at is null), s.created_at
      from public.in_between_sessions s left join public.profiles p on p.id = s.host_id
     where s.status <> 'ended'
       and s.last_activity_at >= now() - (case when s.status in ('lobby', 'starting') then interval '10 minutes' else interval '5 minutes' end)
  ) live
  where public.is_verified_member()
  order by live.created_at desc;
$$;


revoke all on function public.live_games() from public, anon;
grant execute on function public.live_games() to authenticated;

-- Room chat: rooms close 2 minutes after the game ends
drop policy if exists "room_messages: members read until the room clears" on public.room_messages;
create policy "room_messages: members read until the room clears"
  on public.room_messages for select
  using (
    public.is_verified_member()
    and not (
      game = 'trivia'
      and exists (
        select 1 from public.trivia_sessions s
         where s.id = room_messages.session_id
           and s.status = 'ended'
           and s.ended_at < now() - interval '2 minutes'
      )
    )
    and not (
      game = 'uno'
      and exists (
        select 1 from public.uno_sessions s
         where s.id = room_messages.session_id
           and s.status = 'ended'
           and s.ended_at < now() - interval '2 minutes'
      )
    )
    and not (
      game = 'feud'
      and exists (
        select 1 from public.feud_sessions s
         where s.id = room_messages.session_id
           and s.status = 'ended'
           and s.ended_at < now() - interval '2 minutes'
      )
    )
    and not (
      game = 'impostor'
      and exists (
        select 1 from public.impostor_sessions s
         where s.id = room_messages.session_id
           and s.status = 'ended'
           and s.ended_at < now() - interval '2 minutes'
      )
    )
    and not (
      game = 'wheel'
      and exists (
        select 1 from public.wheel_sessions s
         where s.id = room_messages.session_id
           and s.status = 'ended'
           and s.ended_at < now() - interval '2 minutes'
      )
    )
    and not (
      game = 'rebus'
      and exists (
        select 1 from public.rebus_sessions s
         where s.id = room_messages.session_id
           and s.status = 'ended'
           and s.ended_at < now() - interval '2 minutes'
      )
    )
    and not (
      game = 'in_between'
      and exists (
        select 1 from public.in_between_sessions s
         where s.id = room_messages.session_id
           and s.status = 'ended'
           and s.ended_at < now() - interval '2 minutes'
      )
    )
  );


create or replace function public.room_messages_sweep()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare n integer := 0; k integer;
begin
  with gone as (
    delete from public.room_messages m
     using public.trivia_sessions s
     where m.game = 'trivia' and s.id = m.session_id
       and s.status = 'ended' and s.ended_at < now() - interval '2 minutes'
    returning 1
  )
  select count(*) into k from gone;
  n := n + coalesce(k, 0);

  with gone as (
    delete from public.room_messages m
     using public.uno_sessions s
     where m.game = 'uno' and s.id = m.session_id
       and s.status = 'ended' and s.ended_at < now() - interval '2 minutes'
    returning 1
  )
  select count(*) into k from gone;
  n := n + coalesce(k, 0);

  with gone as (
    delete from public.room_messages m
     using public.feud_sessions s
     where m.game = 'feud' and s.id = m.session_id
       and s.status = 'ended' and s.ended_at < now() - interval '2 minutes'
    returning 1
  )
  select count(*) into k from gone;
  n := n + coalesce(k, 0);

  with gone as (
    delete from public.room_messages m
     using public.impostor_sessions s
     where m.game = 'impostor' and s.id = m.session_id
       and s.status = 'ended' and s.ended_at < now() - interval '2 minutes'
    returning 1
  )
  select count(*) into k from gone;
  n := n + coalesce(k, 0);

  with gone as (
    delete from public.room_messages m
     using public.wheel_sessions s
     where m.game = 'wheel' and s.id = m.session_id
       and s.status = 'ended' and s.ended_at < now() - interval '2 minutes'
    returning 1
  )
  select count(*) into k from gone;
  n := n + coalesce(k, 0);

  with gone as (
    delete from public.room_messages m
     using public.rebus_sessions s
     where m.game = 'rebus' and s.id = m.session_id
       and s.status = 'ended' and s.ended_at < now() - interval '2 minutes'
    returning 1
  )
  select count(*) into k from gone;
  n := n + coalesce(k, 0);

  with gone as (
    delete from public.room_messages m
     using public.in_between_sessions s
     where m.game = 'in_between' and s.id = m.session_id
       and s.status = 'ended' and s.ended_at < now() - interval '2 minutes'
    returning 1
  )
  select count(*) into k from gone;
  n := n + coalesce(k, 0);

  return n;
end;
$$;
revoke all on function public.room_messages_sweep() from public, anon, authenticated;
grant execute on function public.room_messages_sweep() to service_role;

-- Stale buy-ins
create or replace function public.pot_refund_stale()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  n integer := 0;
begin
  for r in
    select distinct k.session_id
      from public.game_pot_stakes k
     where k.status in ('held', 'forfeited')
       and (
         (k.game = 'trivia' and exists (select 1 from public.trivia_sessions s where s.id = k.session_id and s.status = 'ended' and s.ended_at < now() - interval '10 minutes'))
         or (k.game = 'uno'   and exists (select 1 from public.uno_sessions   s where s.id = k.session_id and s.status = 'ended' and s.ended_at < now() - interval '10 minutes'))
         or (k.game = 'feud'  and exists (select 1 from public.feud_sessions  s where s.id = k.session_id and s.status = 'ended' and s.ended_at < now() - interval '10 minutes'))
         or (k.game = 'impostor' and exists (select 1 from public.impostor_sessions s where s.id = k.session_id and s.status = 'ended' and s.ended_at < now() - interval '10 minutes'))
         or (k.game = 'wheel' and exists (select 1 from public.wheel_sessions s where s.id = k.session_id and s.status = 'ended' and s.ended_at < now() - interval '10 minutes'))
         or (k.game = 'rebus' and exists (select 1 from public.rebus_sessions s where s.id = k.session_id and s.status = 'ended' and s.ended_at < now() - interval '10 minutes'))
         or (k.game = 'in_between' and exists (select 1 from public.in_between_sessions s where s.id = k.session_id and s.status = 'ended' and s.ended_at < now() - interval '10 minutes'))
       )
  loop
    n := n + public.pot_refund_all(r.session_id);
  end loop;
  return n;
end;
$$;
revoke all on function public.pot_refund_stale() from public, anon, authenticated;
grant execute on function public.pot_refund_stale() to service_role;

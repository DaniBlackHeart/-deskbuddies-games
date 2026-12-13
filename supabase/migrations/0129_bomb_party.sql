-- 0129_bomb_party.sql
-- Bomb Party, the eighth party game (server-run, with the room kit: table pot, room chat, hall of fame, Play again).
--
-- How the game works (Debbie_Bomb_Party_Mechanics_Draft_v0; every number is provisional config in the shared rules
-- module and the Edge Function, not production policy):
--   * 2 to 8 players, seated in join order. A bomb with a 2 or 3 letter prompt is passed around the table. The holder
--     types a real word that contains the prompt as an unbroken run of letters. Words can be used once per game.
--   * One fuse per bomb (10 to 20 seconds, chosen by the server), shared as the bomb is passed. If it runs out on
--     you, you lose a life. Everyone starts with 2 lives (3 at most). Using every letter on your checklist wins one back.
--   * A wrong word costs nothing; the fuse keeps burning. Last player with lives left wins.
--   * Rewards follow the existing server-run rules (gameRewards.ts). The table pot reuses the room-kit pot functions.
--
-- Where things live:
--   bomb_party_sessions / bomb_party_participants : public state (who holds the bomb, the prompt, fuse deadline, lives,
--                                                    checklist, each player's last word).
--   bomb_party_turns   : the public round log (turn by turn: who, prompt, word or "boom"). Also stops a word being used twice.
--   bomb_party_words / bomb_party_prompts : the dictionary and the prompt table. RLS on with NO policies, so only the
--                                            Edge Functions (service role) can read them. The browser never gets the list.
-- Every write goes through the bomb-party-play Edge Function (service role). No insert/update policies.
-- The dictionary itself is loaded by 0130_bomb_party_words.sql.

-- 1. Sessions ------------------------------------------------------------------------------
create table public.bomb_party_sessions (
  id                uuid primary key default gen_random_uuid(),
  host_id           uuid not null references public.profiles (id),   -- only records who started it; no host powers
  status            text not null default 'lobby' check (status in ('lobby', 'starting', 'live', 'ended')),
  server_run        boolean not null default true,
  min_players       integer not null default 2,
  countdown_ends_at timestamptz,
  last_activity_at  timestamptz not null default now(),
  end_reason        text,            -- win, walkover, idle, cancelled, mod, empty
  winner_id         uuid references public.profiles (id),
  spectator_id      uuid references public.profiles (id),            -- unused, kept so close_idle_games() treats every game alike
  -- Bomb state
  bomb_no           integer not null default 0,                      -- which bomb (a bomb lasts until it explodes)
  turn_no           integer not null default 0,                      -- counts every pass and explosion, so late calls can be told apart
  phase             text check (phase in ('turn', 'boom')),
  holder_id         uuid references public.profiles (id),            -- who holds the bomb (or just blew up, during 'boom')
  prompt            text,
  phase_deadline    timestamptz,     -- when the fuse runs out, or when the 3-second pause after an explosion ends
  state_version     integer not null default 0,
  -- Room kit (same columns and meaning as uno_sessions, 0120)
  pot_buyin         integer not null default 0 check (pot_buyin between 0 and 500),
  pot_payout        text not null default 'winner' check (pot_payout in ('winner', 'top3')),
  next_session_id   uuid references public.bomb_party_sessions (id) on delete set null,
  created_at        timestamptz not null default now(),
  started_at        timestamptz,
  ended_at          timestamptz
);
create index idx_bomb_party_sessions_status on public.bomb_party_sessions (status);

alter table public.bomb_party_sessions enable row level security;
create policy "bomb_party_sessions: members read"
  on public.bomb_party_sessions for select
  using (public.is_verified_member());

-- 2. Participants ----------------------------------------------------------------------------
create table public.bomb_party_participants (
  id             uuid primary key default gen_random_uuid(),
  session_id     uuid not null references public.bomb_party_sessions (id) on delete cascade,
  user_id        uuid not null references public.profiles (id),
  seat_order     integer not null,
  ready          boolean not null default false,
  lives          integer not null default 2 check (lives between 0 and 3),
  letters        text not null default '',        -- checklist letters done so far (a-z, no q, x or z), in alphabetical order
  out_bomb       integer,                         -- the bomb they were knocked out on (null = still in)
  finish_rank    integer,                         -- set when the game ends; ties share a rank
  finished_at    timestamptz,
  abandoned_at   timestamptz,                     -- left, dropped for 2 minutes, or blew up 3 turns in a row
  last_seen_at   timestamptz not null default now(),
  missed_turns   integer not null default 0,      -- explosions in a row on their own turns with no accepted word
  last_word      text,                            -- the word they last played (public), and the prompt it answered
  last_prompt    text,
  last_submit_at timestamptz,                     -- rate limit: one word every half second
  joined_at      timestamptz not null default now(),
  unique (session_id, user_id),
  unique (session_id, seat_order)
);
create index idx_bomb_party_participants_session on public.bomb_party_participants (session_id, seat_order);

alter table public.bomb_party_participants enable row level security;
create policy "bomb_party_participants: members read roster"
  on public.bomb_party_participants for select
  using (public.is_verified_member());

-- 3. Public turn log -------------------------------------------------------------------------
create table public.bomb_party_turns (
  session_id uuid not null references public.bomb_party_sessions (id) on delete cascade,
  turn_no    integer not null,
  bomb_no    integer not null,
  user_id    uuid not null references public.profiles (id),
  prompt     text not null,
  word       text,                                 -- null when the bomb exploded on them
  result     text not null check (result in ('word', 'boom')),
  created_at timestamptz not null default now(),
  primary key (session_id, turn_no)
);
-- A word can be played once per game: the database enforces it, whatever the Edge Function does.
create unique index uq_bomb_party_turns_word on public.bomb_party_turns (session_id, word) where word is not null;
create index idx_bomb_party_turns_bomb on public.bomb_party_turns (session_id, bomb_no);

alter table public.bomb_party_turns enable row level security;
create policy "bomb_party_turns: members read"
  on public.bomb_party_turns for select
  using (public.is_verified_member());

-- 4. The dictionary and the prompt table: not client-facing at all ----------------------------
create table public.bomb_party_words (
  word text primary key check (word ~ '^[a-z]{3,15}$')
);
alter table public.bomb_party_words enable row level security;
revoke all on public.bomb_party_words from anon, authenticated;
-- No policies on purpose.

create table public.bomb_party_prompts (
  prompt text primary key check (prompt ~ '^[a-z]{2,3}$'),
  words  integer not null check (words > 0)       -- how many dictionary words contain it (kept so the threshold can be tuned)
);
alter table public.bomb_party_prompts enable row level security;
revoke all on public.bomb_party_prompts from anon, authenticated;
-- No policies on purpose.

-- 5. Realtime: sessions and participants only ------------------------------------------------
alter publication supabase_realtime add table public.bomb_party_sessions;
alter publication supabase_realtime add table public.bomb_party_participants;

-- 6. Server-run: the starter is not a host --------------------------------------------------
-- Nothing in is_session_host() knows 'bomb_party', so it already answers false for it. Nothing to change.

-- 8. Reports, idle close, live list, chat and stale pots now know Bomb Party ----------------------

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
  check (game in ('trivia', 'uno', 'impostor', 'wheel', 'rebus', 'feud', 'in_between', 'bomb_party'));

create or replace function public.game_has_member(p_game text, p_session uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case p_game
    when 'trivia'   then exists (select 1 from public.session_participants where session_id = p_session and user_id = p_user)
    when 'uno'      then exists (select 1 from public.uno_participants      where session_id = p_session and user_id = p_user)
    when 'impostor' then exists (select 1 from public.impostor_participants where session_id = p_session and user_id = p_user)
    when 'wheel'    then exists (select 1 from public.wheel_participants    where session_id = p_session and user_id = p_user)
    when 'rebus'    then exists (select 1 from public.rebus_participants    where session_id = p_session and user_id = p_user)
    when 'in_between' then exists (select 1 from public.in_between_participants where session_id = p_session and user_id = p_user)
    when 'bomb_party' then exists (select 1 from public.bomb_party_participants where session_id = p_session and user_id = p_user)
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
  elsif p_game = 'bomb_party' then select ended_at, true into v_ended, v_found from public.bomb_party_sessions where id = p_session;
  elsif p_game = 'feud' then select ended_at, true into v_ended, v_found from public.feud_sessions where id = p_session;
  end if;
  return coalesce(v_found, false) and (v_ended is null or v_ended > now() - interval '24 hours');
end;
$$;

create or replace function public.game_report_players(p_user uuid, p_game text, p_session uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_ids uuid[];
begin
  if p_game not in ('trivia', 'uno', 'impostor', 'wheel', 'rebus', 'feud', 'in_between', 'bomb_party') then return '[]'::jsonb; end if;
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
    when 'bomb_party' then array(select user_id from public.bomb_party_participants where session_id = p_session)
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
  if p_game not in ('trivia', 'uno', 'impostor', 'wheel', 'rebus', 'feud', 'in_between', 'bomb_party')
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
    union all
    select 'bomb_party', id from public.bomb_party_sessions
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
      when 'bomb_party' then update public.bomb_party_sessions set status = 'ended', ended_at = now(), spectator_id = null, end_reason = 'idle' where id = r.id and status <> 'ended';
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
    union all
    select 'bomb_party', s.id, s.status::text, p.username,
           (select count(*)::int from public.bomb_party_participants x where x.session_id = s.id and x.abandoned_at is null), s.created_at
      from public.bomb_party_sessions s left join public.profiles p on p.id = s.host_id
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
    and not (
      game = 'bomb_party'
      and exists (
        select 1 from public.bomb_party_sessions s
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

  with gone as (
    delete from public.room_messages m
     using public.bomb_party_sessions s
     where m.game = 'bomb_party' and s.id = m.session_id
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
         or (k.game = 'bomb_party' and exists (select 1 from public.bomb_party_sessions s where s.id = k.session_id and s.status = 'ended' and s.ended_at < now() - interval '10 minutes'))
       )
  loop
    n := n + public.pot_refund_all(r.session_id);
  end loop;
  return n;
end;
$$;
revoke all on function public.pot_refund_stale() from public, anon, authenticated;
grant execute on function public.pot_refund_stale() to service_role;

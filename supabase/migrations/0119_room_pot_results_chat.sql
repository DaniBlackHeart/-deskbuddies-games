-- 0119_room_pot_results_chat.sql
-- Party-game room kit, first game: Trivia Night.
--   1. Table pot (deskbits only): buy-in chosen in the lobby, held when a player presses Ready,
--      paid out or refunded by the server in one transaction. Every movement is a reward_ledger row.
--   2. game_results + game_hall_of_fame(): the per-game all-time board (wins and games played).
--   3. room_messages: room chat for players and spectators. Written only by the room-chat Edge Function.
--   4. trivia_sessions gains the pot settings and a pointer to the "Play again" lobby.
--
-- All pot numbers (the buy-in ladder, 60/30/10, the 3-player minimum) are provisional configuration that
-- lives in the Edge Function (supabase/functions/_shared/roomPot.ts), not here. The pot never pays XP.
-- Nothing in this file pays anyone by itself: the pot rows are written by the functions below, which
-- only the service role can run.

-- ---------------------------------------------------------------------------
-- 1. Pot settings on the session
-- ---------------------------------------------------------------------------
alter table public.trivia_sessions
  add column pot_buyin integer not null default 0 check (pot_buyin between 0 and 500),
  add column pot_payout text not null default 'winner' check (pot_payout in ('winner', 'top3')),
  add column next_session_id uuid references public.trivia_sessions(id) on delete set null;

-- ---------------------------------------------------------------------------
-- 2. Stakes: one row per player per session
--    held      buy-in taken from the wallet, waiting for the game to end
--    forfeited the player left mid-game; the stake stays in the pot
--    paid      settled, the player received a share
--    lost      settled, no share
--    refunded  given back (un-ready, left the lobby, cancelled, idle close, walkover)
-- ---------------------------------------------------------------------------
create table public.game_pot_stakes (
  session_id uuid not null,
  game       text not null,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  amount     integer not null check (amount > 0),
  status     text not null check (status in ('held', 'forfeited', 'paid', 'lost', 'refunded')),
  payout     integer not null default 0 check (payout >= 0),
  cycle      integer not null default 1,   -- bumps each time the player re-holds, so ledger keys stay unique
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (session_id, user_id)
);
create index game_pot_stakes_session_idx on public.game_pot_stakes (session_id, status);

alter table public.game_pot_stakes enable row level security;
revoke all on public.game_pot_stakes from anon, authenticated;
grant select on public.game_pot_stakes to authenticated;
-- The buy-in is shown at the table, so members can read the stake rows. Nobody can write them.
create policy "game_pot_stakes: members read"
  on public.game_pot_stakes for select
  using (public.is_verified_member());

-- Ledger needs a rule row per event type. All three stay inactive so grant_reward() can never pay them.
insert into public.reward_rules (event_type, label, xp, deskbits, is_active) values
  ('pot_buyin',  'Table pot buy-in',  0, 0, false),
  ('pot_payout', 'Table pot winnings', 0, 0, false),
  ('pot_refund', 'Table pot refund',  0, 0, false);

-- Take a player's buy-in. One transaction: lock the wallet, check the balance, write the ledger row.
create function public.pot_hold(p_game text, p_session uuid, p_user uuid, p_amount integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_balance bigint;
  v_rule    public.reward_rules;
  v_stake   public.game_pot_stakes;
  v_cycle   integer := 1;
begin
  if p_amount is null or p_amount <= 0 then
    return jsonb_build_object('status', 'bad_amount');
  end if;
  if not exists (select 1 from public.profiles where id = p_user and is_member) then
    return jsonb_build_object('status', 'not_member');
  end if;

  insert into public.member_progress (user_id) values (p_user) on conflict (user_id) do nothing;
  select deskbits_balance into v_balance from public.member_progress where user_id = p_user for update;

  select * into v_stake from public.game_pot_stakes where session_id = p_session and user_id = p_user for update;
  if found then
    if v_stake.status = 'held' then
      return jsonb_build_object('status', 'already_held', 'balance', v_balance);
    elsif v_stake.status <> 'refunded' then
      return jsonb_build_object('status', 'closed');
    end if;
    v_cycle := v_stake.cycle + 1;
  end if;

  if v_balance < p_amount then
    return jsonb_build_object('status', 'insufficient', 'balance', v_balance);
  end if;

  select * into v_rule from public.reward_rules where event_type = 'pot_buyin';
  insert into public.reward_ledger
    (user_id, event_type, source_key, xp_delta, deskbits_delta, payout, cap_group, community_day, rule_version, meta)
  values
    (p_user, 'pot_buyin', 'pot:' || p_session || ':buyin:' || v_cycle, 0, -p_amount, 'paid',
     null, public.community_today(), v_rule.version, jsonb_build_object('game', p_game));
  update public.member_progress set deskbits_balance = deskbits_balance - p_amount, updated_at = now() where user_id = p_user;

  insert into public.game_pot_stakes (session_id, game, user_id, amount, status, cycle)
  values (p_session, p_game, p_user, p_amount, 'held', v_cycle)
  on conflict (session_id, user_id)
  do update set amount = excluded.amount, status = 'held', cycle = excluded.cycle, payout = 0, updated_at = now();

  return jsonb_build_object('status', 'held', 'balance', v_balance - p_amount);
end;
$$;

-- Give one player's stake back (held or forfeited). Safe to call twice: the second call finds nothing.
create function public.pot_release(p_session uuid, p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_stake public.game_pot_stakes;
  v_rule  public.reward_rules;
begin
  insert into public.member_progress (user_id) values (p_user) on conflict (user_id) do nothing;
  perform 1 from public.member_progress where user_id = p_user for update;

  select * into v_stake from public.game_pot_stakes
   where session_id = p_session and user_id = p_user and status in ('held', 'forfeited') for update;
  if not found then
    return jsonb_build_object('status', 'none');
  end if;

  select * into v_rule from public.reward_rules where event_type = 'pot_refund';
  insert into public.reward_ledger
    (user_id, event_type, source_key, xp_delta, deskbits_delta, payout, cap_group, community_day, rule_version, meta)
  values
    (p_user, 'pot_refund', 'pot:' || p_session || ':refund:' || v_stake.cycle, 0, v_stake.amount, 'paid',
     null, public.community_today(), v_rule.version, jsonb_build_object('game', v_stake.game));
  update public.member_progress set deskbits_balance = deskbits_balance + v_stake.amount, updated_at = now() where user_id = p_user;
  update public.game_pot_stakes set status = 'refunded', updated_at = now() where session_id = p_session and user_id = p_user;

  return jsonb_build_object('status', 'refunded', 'amount', v_stake.amount);
end;
$$;

-- Refund everyone still in the pot (cancelled, idle close, walkover, nobody scored).
create function public.pot_refund_all(p_session uuid)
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
    select user_id from public.game_pot_stakes
     where session_id = p_session and status in ('held', 'forfeited')
     order by user_id
  loop
    if (public.pot_release(p_session, r.user_id)->>'status') = 'refunded' then n := n + 1; end if;
  end loop;
  return n;
end;
$$;

-- A player left mid-game: their stake stays in the pot but they can no longer win it.
create function public.pot_forfeit(p_session uuid, p_user uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.game_pot_stakes set status = 'forfeited', updated_at = now()
   where session_id = p_session and user_id = p_user and status = 'held';
$$;

-- Pay the pot out. p_payouts = [{"user_id": "...", "amount": 123}, ...], worked out by the Edge Function from
-- the finished game. The database checks it: every winner has a held stake, and the payouts add up to exactly
-- the pot (nothing is created, nothing is lost). Runs once: a second call finds no open stakes.
create function public.pot_settle(p_session uuid, p_payouts jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_total   bigint;
  v_paying  bigint;
  v_rule    public.reward_rules;
  s         record;
  v_amount  integer;
begin
  select coalesce(sum(amount), 0) into v_total
    from public.game_pot_stakes where session_id = p_session and status in ('held', 'forfeited');
  if v_total = 0 then
    return jsonb_build_object('status', 'nothing');
  end if;

  select coalesce(sum((e->>'amount')::integer), 0) into v_paying from jsonb_array_elements(p_payouts) e;
  if v_paying <> v_total then
    raise exception 'pot_settle: payouts (%) do not match the pot (%)', v_paying, v_total;
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_payouts) e
     where (e->>'amount')::integer > 0
       and not exists (
         select 1 from public.game_pot_stakes k
          where k.session_id = p_session and k.user_id = (e->>'user_id')::uuid and k.status = 'held')
  ) then
    raise exception 'pot_settle: a payout goes to someone who is not in the pot';
  end if;

  select * into v_rule from public.reward_rules where event_type = 'pot_payout';

  for s in
    select user_id, status from public.game_pot_stakes
     where session_id = p_session and status in ('held', 'forfeited')
     order by user_id for update
  loop
    select coalesce(sum((e->>'amount')::integer), 0) into v_amount
      from jsonb_array_elements(p_payouts) e where (e->>'user_id')::uuid = s.user_id;
    if v_amount > 0 then
      insert into public.member_progress (user_id) values (s.user_id) on conflict (user_id) do nothing;
      perform 1 from public.member_progress where user_id = s.user_id for update;
      insert into public.reward_ledger
        (user_id, event_type, source_key, xp_delta, deskbits_delta, payout, cap_group, community_day, rule_version, meta)
      values
        (s.user_id, 'pot_payout', 'pot:' || p_session || ':payout', 0, v_amount, 'paid',
         null, public.community_today(), v_rule.version, '{}'::jsonb);
      update public.member_progress set deskbits_balance = deskbits_balance + v_amount, updated_at = now() where user_id = s.user_id;
    end if;
    update public.game_pot_stakes
       set status = case when v_amount > 0 then 'paid' else 'lost' end, payout = v_amount, updated_at = now()
     where session_id = p_session and user_id = s.user_id;
  end loop;

  return jsonb_build_object('status', 'settled', 'total', v_total);
end;
$$;

revoke all on function public.pot_hold(text, uuid, uuid, integer)  from public, anon, authenticated;
revoke all on function public.pot_release(uuid, uuid)              from public, anon, authenticated;
revoke all on function public.pot_refund_all(uuid)                 from public, anon, authenticated;
revoke all on function public.pot_forfeit(uuid, uuid)              from public, anon, authenticated;
revoke all on function public.pot_settle(uuid, jsonb)              from public, anon, authenticated;
grant execute on function public.pot_hold(text, uuid, uuid, integer)  to service_role;
grant execute on function public.pot_release(uuid, uuid)              to service_role;
grant execute on function public.pot_refund_all(uuid)                 to service_role;
grant execute on function public.pot_forfeit(uuid, uuid)              to service_role;
grant execute on function public.pot_settle(uuid, jsonb)              to service_role;

-- ---------------------------------------------------------------------------
-- 3. Results and the per-game hall of fame
--    One row per player who stayed to the end of a game that was played to a result.
--    Starts empty: games played before this migration are not counted.
-- ---------------------------------------------------------------------------
create table public.game_results (
  session_id uuid not null,
  game       text not null,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  rank       integer not null check (rank >= 1),
  is_winner  boolean not null default false,
  score      integer not null default 0,
  players    integer not null,
  created_at timestamptz not null default now(),
  primary key (session_id, user_id)
);
create index game_results_game_user_idx on public.game_results (game, user_id);

alter table public.game_results enable row level security;
revoke all on public.game_results from anon, authenticated;
-- No policies: members read the board through game_hall_of_fame() below.

create function public.game_hall_of_fame(p_game text, p_limit integer default 15)
returns table (user_id uuid, username text, avatar_url text, wins bigint, games bigint)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_verified_member() then
    return;
  end if;
  return query
    select r.user_id, p.username, p.avatar_url,
           count(*) filter (where r.is_winner) as wins,
           count(*) as games
      from public.game_results r
      join public.profiles p on p.id = r.user_id
     where r.game = p_game
     group by r.user_id, p.username, p.avatar_url
     order by 4 desc, 5 asc, p.username asc
     limit least(greatest(p_limit, 1), 50);
end;
$$;
revoke all on function public.game_hall_of_fame(text, integer) from public, anon;
grant execute on function public.game_hall_of_fame(text, integer) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Room chat
--    Written only by the room-chat Edge Function (service role), which decides who may speak and when.
--    Read by any verified member, so spectators see it too. Messages are deleted when the room closes:
--    at once for a cancelled or abandoned game, 2 minutes after a finished one.
-- ---------------------------------------------------------------------------
create table public.room_messages (
  id         uuid primary key default gen_random_uuid(),
  game       text not null,
  session_id uuid not null,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  body       text not null check (char_length(body) between 1 and 200),
  as_watcher boolean not null default false,
  created_at timestamptz not null default now()
);
create index room_messages_room_idx on public.room_messages (game, session_id, created_at);

alter table public.room_messages enable row level security;
revoke all on public.room_messages from anon, authenticated;
grant select on public.room_messages to authenticated;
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
  );

-- The safety net for the 2-minute clear. room-chat and the game functions call it; deleting is idempotent.
create function public.room_messages_sweep()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare n integer;
begin
  with gone as (
    delete from public.room_messages m
     using public.trivia_sessions s
     where m.game = 'trivia' and s.id = m.session_id
       and s.status = 'ended' and s.ended_at < now() - interval '2 minutes'
    returning 1
  )
  select count(*) into n from gone;
  return coalesce(n, 0);
end;
$$;
revoke all on function public.room_messages_sweep() from public, anon, authenticated;
grant execute on function public.room_messages_sweep() to service_role;

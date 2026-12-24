-- In Between: call and raise (deskbits only, never XP).
--
-- A round has up to two steps. 'deciding': everyone picks Deal, Fold or Raise at once. If anyone raised, 'calling':
-- the others call the highest raise or fold. The most a player can put in per round is bet_cap, which starts at the
-- table buy-in and steps down 500 -> 250 -> 100 -> 50 -> off with each round that does not end the game.
-- Raises and calls are added to the player's stake in game_pot_stakes, so the existing pot functions pay them out
-- (or refund them) together with the buy-in.

alter table public.in_between_sessions
  add column if not exists bet_cap    integer not null default 0 check (bet_cap between 0 and 500),
  add column if not exists bet_amount integer not null default 0 check (bet_amount between 0 and 500);

alter table public.in_between_sessions drop constraint if exists in_between_sessions_phase_check;
alter table public.in_between_sessions
  add constraint in_between_sessions_phase_check check (phase in ('deciding', 'calling', 'reveal'));

-- Public: what each player has put in this round. Only filled once step one is over, so raises stay hidden until then.
alter table public.in_between_participants
  add column if not exists round_bet integer not null default 0;

alter table public.in_between_hands
  add column if not exists bet integer not null default 0 check (bet between 0 and 500);
alter table public.in_between_hands drop constraint if exists in_between_hands_choice_check;
alter table public.in_between_hands
  add constraint in_between_hands_choice_check check (choice in ('deal', 'fold', 'raise'));

insert into public.reward_rules (event_type, label, xp, deskbits, is_active)
values ('pot_bet', 'Table pot raise or call', 0, 0, false)
on conflict (event_type) do nothing;

-- One player's choice, and any deskbits it costs, in a single transaction.
create or replace function public.in_between_act(p_session uuid, p_user uuid, p_choice text, p_amount integer default 0)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  s         public.in_between_sessions;
  me        public.in_between_participants;
  h         public.in_between_hands;
  v_rule    public.reward_rules;
  v_balance bigint;
  v_pay     integer := 0;
  v_choice  text := p_choice;
begin
  select * into s from public.in_between_sessions where id = p_session for share;
  if not found or s.status <> 'live' or s.phase is null or s.phase not in ('deciding', 'calling') then
    return jsonb_build_object('status', 'nothing');
  end if;
  if s.phase_deadline is not null and now() > s.phase_deadline + interval '1 second' then
    return jsonb_build_object('status', 'late');
  end if;

  select * into me from public.in_between_participants where session_id = p_session and user_id = p_user for update;
  if not found or me.abandoned_at is not null then return jsonb_build_object('status', 'not_player'); end if;
  if me.out_round is not null then return jsonb_build_object('status', 'out'); end if;

  select * into h from public.in_between_hands where session_id = p_session and user_id = p_user for update;
  if not found or h.round_no <> s.round_no then return jsonb_build_object('status', 'no_hand'); end if;

  if s.phase = 'deciding' then
    if h.choice is not null then return jsonb_build_object('status', 'already', 'same', h.choice = p_choice); end if;
    if p_choice is null or p_choice not in ('deal', 'fold', 'raise') then return jsonb_build_object('status', 'bad_choice'); end if;
    if p_choice = 'fold' and s.fold_off then return jsonb_build_object('status', 'fold_off'); end if;
    if p_choice = 'raise' then
      if p_amount is null or p_amount not in (50, 100, 250, 500) or p_amount > s.bet_cap then
        return jsonb_build_object('status', 'bad_amount');
      end if;
      v_pay := p_amount;
    end if;
  else
    -- Calling: 'deal' means call. Folding to a raise is always allowed.
    if me.decided or h.choice = 'fold' then return jsonb_build_object('status', 'already', 'same', false); end if;
    if p_choice is null or p_choice not in ('deal', 'fold') then return jsonb_build_object('status', 'bad_choice'); end if;
    if p_choice = 'deal' then
      v_pay := greatest(s.bet_amount - h.bet, 0);
      v_choice := h.choice;
    end if;
  end if;

  if v_pay > 0 then
    select deskbits_balance into v_balance from public.member_progress where user_id = p_user for update;
    if v_balance is null or v_balance < v_pay then return jsonb_build_object('status', 'insufficient'); end if;
    perform 1 from public.game_pot_stakes where session_id = p_session and user_id = p_user and status = 'held' for update;
    if not found then return jsonb_build_object('status', 'no_stake'); end if;

    select * into v_rule from public.reward_rules where event_type = 'pot_bet';
    insert into public.reward_ledger
      (user_id, event_type, source_key, xp_delta, deskbits_delta, payout, cap_group, community_day, rule_version, meta)
    values
      (p_user, 'pot_bet', 'pot:' || p_session || ':bet:' || s.round_no || ':' || s.phase, 0, -v_pay, 'paid',
       null, public.community_today(), v_rule.version, jsonb_build_object('game', 'in_between'));
    update public.member_progress set deskbits_balance = deskbits_balance - v_pay, updated_at = now() where user_id = p_user;
    update public.game_pot_stakes set amount = amount + v_pay, updated_at = now() where session_id = p_session and user_id = p_user;
  end if;

  update public.in_between_hands set choice = v_choice, bet = bet + v_pay where session_id = p_session and user_id = p_user;
  update public.in_between_participants
     set decided = true, missed_turns = 0, last_seen_at = now(),
         round_bet = case when s.phase = 'calling' then h.bet + v_pay else round_bet end
   where id = me.id;

  return jsonb_build_object('status', 'ok', 'paid', v_pay);
end;
$$;

-- After step one: if somebody raised and somebody still has to answer, open step two.
-- Returns 'opened', 'none' (settle the round now) or 'stale' (the round already moved on).
create or replace function public.in_between_open_calling(p_session uuid, p_round integer, p_ms integer)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  s     public.in_between_sessions;
  v_max integer;
begin
  select * into s from public.in_between_sessions where id = p_session for update;
  if not found or s.status <> 'live' or s.phase is distinct from 'deciding' or s.round_no <> p_round then
    return 'stale';
  end if;

  select coalesce(max(h.bet), 0) into v_max
    from public.in_between_hands h
    join public.in_between_participants p on p.session_id = h.session_id and p.user_id = h.user_id
   where h.session_id = p_session and h.round_no = p_round and p.abandoned_at is null and p.out_round is null;
  if v_max = 0 then return 'none'; end if;

  update public.in_between_participants p
     set round_bet = h.bet,
         decided = not (h.choice is not null and h.choice <> 'fold' and h.bet < v_max)
    from public.in_between_hands h
   where h.session_id = p.session_id and h.user_id = p.user_id and h.round_no = p_round
     and p.session_id = p_session and p.abandoned_at is null and p.out_round is null;

  if not exists (
    select 1 from public.in_between_participants
     where session_id = p_session and abandoned_at is null and out_round is null and not decided
  ) then
    return 'none';
  end if;

  update public.in_between_sessions
     set phase = 'calling', bet_amount = v_max, phase_deadline = now() + make_interval(secs => p_ms / 1000.0),
         state_version = state_version + 1, last_activity_at = now()
   where id = p_session;
  return 'opened';
end;
$$;

revoke all on function public.in_between_act(uuid, uuid, text, integer)   from public, anon, authenticated;
revoke all on function public.in_between_open_calling(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.in_between_act(uuid, uuid, text, integer)    to service_role;
grant execute on function public.in_between_open_calling(uuid, integer, integer) to service_role;

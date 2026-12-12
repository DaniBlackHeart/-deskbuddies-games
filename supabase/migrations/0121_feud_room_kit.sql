-- 0121_feud_room_kit.sql
-- Party-game room kit, third game: Family Feud.
--   1. feud_sessions gains the table pot buy-in and a pointer to the "Play again" lobby.
--      Family Feud is a team game: the winning team splits the pot equally, so there is no payout option column
--      (Top 3 split is off for Feud, per the 12 Dec pot proposal).
--   2. Room chat now covers Family Feud: the read policy and the cleanup sweep also look at feud_sessions.
--   3. pot_refund_stale(): safety net for buy-ins left behind when a game is closed by close_idle_games() in SQL
--      (that function ends a session without touching the pot). Buy-ins of any ended trivia, uno or feud game that
--      are still held 10 minutes after the game ended are given back.
--
-- The pot functions, game_results and game_hall_of_fame() from 0119 are not game-specific, so Feud reuses them.
-- Nothing here pays anyone by itself. The pot never pays XP.

-- 1. Pot settings on the session -------------------------------------------
alter table public.feud_sessions
  add column if not exists pot_buyin integer not null default 0 check (pot_buyin between 0 and 500),
  add column if not exists next_session_id uuid references public.feud_sessions(id) on delete set null;

-- 2. Room chat: Feud rooms close 2 minutes after the game ends ----------------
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

  return n;
end;
$$;
revoke all on function public.room_messages_sweep() from public, anon, authenticated;
grant execute on function public.room_messages_sweep() to service_role;

-- 3. Stale buy-ins ------------------------------------------------------------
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
       )
  loop
    n := n + public.pot_refund_all(r.session_id);
  end loop;
  return n;
end;
$$;
revoke all on function public.pot_refund_stale() from public, anon, authenticated;
grant execute on function public.pot_refund_stale() to service_role;

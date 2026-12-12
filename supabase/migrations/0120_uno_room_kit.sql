-- 0120_uno_room_kit.sql
-- Party-game room kit, second game: UNO.
--   1. uno_sessions gains the table pot settings and a pointer to the "Play again" lobby
--      (same columns and meaning as trivia_sessions got in 0119).
--   2. Room chat now covers UNO too: the read policy and the cleanup sweep also look at uno_sessions.
--
-- The pot functions (pot_hold / pot_release / pot_refund_all / pot_forfeit / pot_settle), game_results and
-- game_hall_of_fame() from 0119 are not game-specific, so UNO reuses them as they are.
-- UNO is one round per game today, so there is no round or "rounds won" data to store.
-- Nothing here pays anyone by itself. The pot never pays XP.

-- 1. Pot settings on the session -------------------------------------------
alter table public.uno_sessions
  add column if not exists pot_buyin integer not null default 0 check (pot_buyin between 0 and 500),
  add column if not exists pot_payout text not null default 'winner' check (pot_payout in ('winner', 'top3')),
  add column if not exists next_session_id uuid references public.uno_sessions(id) on delete set null;

-- 2. Room chat: UNO rooms close 2 minutes after the game ends, like Trivia ------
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

  return n;
end;
$$;
revoke all on function public.room_messages_sweep() from public, anon, authenticated;
grant execute on function public.room_messages_sweep() to service_role;

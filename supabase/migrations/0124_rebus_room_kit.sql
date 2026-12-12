-- 0124_rebus_room_kit.sql
-- Party-game room kit, sixth game: Type What You See.
--   1. rebus_sessions gains the table pot (buy-in and payout) and a pointer to the "Play again" lobby.
--      Solo games can pay Winner takes all or Top 3 split (final standings, ties share). Teams games always pay the
--      winning team equally (the team's members share one score), so the app only offers Winner there.
--   2. Room chat now covers Type What You See: the read policy and the cleanup sweep also look at rebus_sessions.
--   3. pot_refund_stale() also covers ended Type What You See games.
--
-- This migration rewrites room_messages' read policy, room_messages_sweep() and pot_refund_stale() in full, keeping
-- every earlier game and adding rebus. The pot functions, game_results and game_hall_of_fame() from 0119 are not
-- game-specific, so they are reused as they are. Nothing here pays anyone by itself. The pot never pays XP.

alter table public.rebus_sessions
  add column if not exists pot_buyin integer not null default 0 check (pot_buyin between 0 and 500),
  add column if not exists pot_payout text not null default 'winner' check (pot_payout in ('winner', 'top3')),
  add column if not exists next_session_id uuid references public.rebus_sessions(id) on delete set null;

-- 2. Room chat: Wheel and Type What You See rooms close 2 minutes after the game ends ----------------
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

  return n;
end;
$$;
revoke all on function public.room_messages_sweep() from public, anon, authenticated;
grant execute on function public.room_messages_sweep() to service_role;

-- 3. Stale buy-ins (trivia, uno, feud, impostor, wheel, rebus) ------------------------------------------------------------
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
       )
  loop
    n := n + public.pot_refund_all(r.session_id);
  end loop;
  return n;
end;
$$;
revoke all on function public.pot_refund_stale() from public, anon, authenticated;
grant execute on function public.pot_refund_stale() to service_role;

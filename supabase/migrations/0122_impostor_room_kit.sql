-- 0122_impostor_room_kit.sql
-- Party-game room kit, fourth game: Impostor WHO?
--   1. impostor_sessions gains the table pot buy-in and a pointer to the "Play again" lobby.
--      Impostor is a sides game: the winning side (the crew, or the lone Impostor) splits the pot equally,
--      so there is no payout option column (Top 3 split is off, per the 12 Dec pot proposal).
--   2. Room chat now covers Impostor WHO?: the read policy and the cleanup sweep also look at impostor_sessions.
--   3. pot_refund_stale() also covers ended Impostor games.
--
-- The pot functions, game_results and game_hall_of_fame() from 0119 are not game-specific, so Impostor reuses them.
-- Nothing here pays anyone by itself. The pot never pays XP.

alter table public.impostor_sessions
  add column if not exists pot_buyin integer not null default 0 check (pot_buyin between 0 and 500),
  add column if not exists next_session_id uuid references public.impostor_sessions(id) on delete set null;

-- 2. Room chat: Impostor rooms close 2 minutes after the game ends ----------------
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

  return n;
end;
$$;
revoke all on function public.room_messages_sweep() from public, anon, authenticated;
grant execute on function public.room_messages_sweep() to service_role;

-- 3. Stale buy-ins (trivia, uno, feud, impostor) ------------------------------------------------------------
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
       )
  loop
    n := n + public.pot_refund_all(r.session_id);
  end loop;
  return n;
end;
$$;
revoke all on function public.pot_refund_stale() from public, anon, authenticated;
grant execute on function public.pot_refund_stale() to service_role;

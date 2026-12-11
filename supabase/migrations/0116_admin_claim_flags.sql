-- 0116_admin_claim_flags: the read-only "Duplicate-claim flags" page (Rewards and corrections in the Admin design).
-- Admins only (the admin-money function checks that on every call). Writes nothing and changes no balance.
--
-- The ledger already refuses a second row for the same real action (unique on user_id + source_key), so a true duplicate cannot exist.
-- What this page shows instead are the SIGNS worth a human look, all from reward_ledger over the last N days (Manila community days):
--   * counts of paid rows and of rows that paid nothing because a type cap or the daily ceiling was reached
--   * members who reached the daily ceiling on several days
--   * the top earners (paid XP)
--   * pairs of members who finished two-player live games together again and again (the second-account farming case in the Bomb Party draft)
-- A flag is a prompt to look, never proof. Nothing here removes, reverses or blocks anything. No meta text, journals or private content is read.

create or replace function public.staff_claim_flags(p_days integer default 30, p_pair_min integer default 5) returns jsonb
language sql stable security definer set search_path = public as $$
  with win as (
    select l.* from public.reward_ledger l
     where l.reverses_id is null
       and l.community_day >= (now() at time zone 'Asia/Manila')::date - (greatest(1, least(coalesce(p_days, 30), 90)) - 1)
  ),
  pairs_src as (
    select source_key, array_agg(user_id order by user_id) as users
      from win
     where event_type = 'game_session_finished' and payout = 'paid' and source_key ~ '^game:[a-z-]+:[0-9a-f-]{36}$'
     group by source_key
    having count(*) = 2
  ),
  pair_counts as (
    select users[1] as a, users[2] as b, count(*)::int as sessions
      from pairs_src group by users[1], users[2]
    having count(*) >= greatest(2, coalesce(p_pair_min, 5))
  )
  select jsonb_build_object(
    'days', greatest(1, least(coalesce(p_days, 30), 90)),
    'pair_min', greatest(2, coalesce(p_pair_min, 5)),
    'counts', jsonb_build_object(
      'paid',          (select count(*) from win where payout = 'paid'),
      'capped_type',   (select count(*) from win where payout = 'capped_type'),
      'capped_daily',  (select count(*) from win where payout = 'capped_daily')),
    'ceiling', coalesce((
      select jsonb_agg(x order by (x->>'days_at_ceiling')::int desc, (x->>'xp')::int desc) from (
        select jsonb_build_object('id', p.id, 'name', p.username, 'left', not p.is_member,
                 'days_at_ceiling', c.d, 'capped_rows', c.n, 'xp', coalesce(e.xp, 0)) as x
          from (select user_id, count(distinct community_day) as d, count(*) as n from win where payout = 'capped_daily' group by user_id) c
          join public.profiles p on p.id = c.user_id
          left join (select user_id, sum(xp_delta) as xp from win where payout = 'paid' group by user_id) e on e.user_id = c.user_id
         order by c.d desc, e.xp desc nulls last limit 15) q), '[]'::jsonb),
    'top', coalesce((
      select jsonb_agg(x order by (x->>'xp')::int desc) from (
        select jsonb_build_object('id', p.id, 'name', p.username, 'left', not p.is_member, 'xp', e.xp, 'deskbits', e.db, 'days', e.d) as x
          from (select user_id, sum(xp_delta) as xp, sum(greatest(deskbits_delta, 0)) as db, count(distinct community_day) as d
                  from win where payout = 'paid' group by user_id order by sum(xp_delta) desc limit 10) e
          join public.profiles p on p.id = e.user_id) q), '[]'::jsonb),
    'pairs', coalesce((
      select jsonb_agg(x order by (x->>'sessions')::int desc) from (
        select jsonb_build_object('a_id', pa.id, 'a', pa.username, 'b_id', pb.id, 'b', pb.username, 'sessions', c.sessions) as x
          from pair_counts c join public.profiles pa on pa.id = c.a join public.profiles pb on pb.id = c.b
         order by c.sessions desc limit 15) q), '[]'::jsonb)
  );
$$;

revoke all on function public.staff_claim_flags(integer, integer) from public, anon, authenticated;
grant execute on function public.staff_claim_flags(integer, integer) to service_role;

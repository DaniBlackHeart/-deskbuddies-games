-- 0093: the Buddy Level curve, the hosting level check, and Keepsake/stamp XP outside the daily ceiling.
--
-- Decided 2 Dec (Debbie_XP_Curve_Answers_2026-12-02.md, with Rika's corrections; Rika still confirms the Noctaly
-- credit bands, but none of that is built here):
--   * Curve: Buddy XP to reach level n = round(1300 / 20,550 x Noctaly's total XP for level n), levels 1 to 50.
--     Level 5 = 68, 10 = 255, 15 = 639, 20 = 1,300, 30 = 3,769, 40 = 8,293, 50 = 15,507 (top level).
--     Below 8 XP a member is level 0; the first check-in (10 XP) makes them level 1.
--   * The curve lives in level_thresholds (config). Changing the pace later re-derives levels from stored XP.
--     It never edits history, and spending deskbits never changes XP or level.
--   * Daily ceiling (200, Focus Blocks included) is already enforced in grant_reward (0028/0065): nothing to add.
--   * Side quests are already outside the ceiling (0065). Keepsake steps and stamps are one-off and now sit
--     outside it too (they were not flagged until now, so a Keepsake earned on a day already at 200 XP would have
--     paid 0 and could not be retried).
--   * Hosting casual member-run activities opens at level 15 on EARNED level only: total Buddy XP in
--     member_progress, which includes the one-time legacy_noctaly credit when that exists, never the Noctaly
--     access_floor. Separate from the MOD check. can_host_casual() is the server-side check; nothing calls it yet
--     because member-hosted activities are not built.

-- 1. The curve ----------------------------------------------------------------
create table public.level_thresholds (
  level       integer primary key check (level between 1 and 50),
  xp_required bigint not null check (xp_required > 0)
);

insert into public.level_thresholds (level, xp_required)
select n, round(noct * 1300.0 / 20550.0)::bigint
  from (select n, sum(5 * n * n + 20 * n + 100) over (order by n) as noct
          from generate_series(1, 50) as n) t;

do $$
begin
  if (select count(*) from public.level_thresholds) <> 50
     or exists (select 1 from public.level_thresholds a join public.level_thresholds b on b.level = a.level + 1
                 where b.xp_required <= a.xp_required)
     or (select xp_required from public.level_thresholds where level = 20) <> 1300
     or (select xp_required from public.level_thresholds where level = 50) <> 15507 then
    raise exception '0093: level_thresholds does not match the agreed curve';
  end if;
end $$;

alter table public.level_thresholds enable row level security;
revoke all on public.level_thresholds from anon, authenticated;
grant select on public.level_thresholds to authenticated;
create policy "level_thresholds: members read"
  on public.level_thresholds for select
  using (public.is_verified_member());
-- No write policy: only the service role (migrations, Admin tools) changes the curve.

-- 2. XP -> level --------------------------------------------------------------
create function public.level_for_xp(p_xp bigint) returns integer
language sql stable set search_path = public as $$
  select coalesce(max(level), 0) from public.level_thresholds where xp_required <= coalesce(p_xp, 0);
$$;

-- A member's earned level: from their total Buddy XP only.
create function public.member_level(p_user uuid) returns integer
language sql stable security definer set search_path = public as $$
  select public.level_for_xp(coalesce((select xp_total from public.member_progress where user_id = p_user), 0));
$$;

-- 3. Hosting ------------------------------------------------------------------
alter table public.earning_settings
  add column if not exists casual_host_min_level integer not null default 15
    check (casual_host_min_level between 1 and 50);

-- May this member host casual member-run activities? Verified member + earned level at or above the setting.
-- Activities that need approval keep a separate check, and this is never the MOD check.
create function public.can_host_casual(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select p.is_member from public.profiles p where p.id = p_user), false)
     and public.member_level(p_user) >= (select casual_host_min_level from public.earning_settings where id);
$$;

revoke all on function public.level_for_xp(bigint), public.member_level(uuid), public.can_host_casual(uuid)
  from public, anon, authenticated;
grant execute on function public.level_for_xp(bigint), public.member_level(uuid), public.can_host_casual(uuid)
  to service_role;

-- 4. Keepsake steps and stamps: one-off, outside the daily ceiling ---------------
update public.reward_rules
   set ceiling_exempt = true
 where (event_type like 'keep\_%' or event_type like 'stamp\_%')
   and not ceiling_exempt;

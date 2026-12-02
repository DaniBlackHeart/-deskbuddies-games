-- 0068_staff_foundation_sticky_reports: Mod/Admin foundation + the Mod side of Desk Sticky reports.
-- Decided: claude/Debbie_Admin_Decisions_2026-12-01.md (two tiers; every action leaves a record) and
-- the Admin canvas "Who can do what". Chosen by Dani, 2 Dec: in-app queue only (no Discord ping yet);
-- restrict a sticky sender for 7 days, 30 days or until a Mod lifts it.
--
-- What this adds (all service-role only; no policies, no grants):
--  * profiles.is_admin: a CACHE of the Admin Discord role, refreshed with is_member / is_mod. Members can
--    already read profiles, so this column is visible like is_mod is; the server never trusts the browser.
--  * staff_actions: append-only record of every staff action (who, what, which member, why). No sticky text.
--  * desk_sticky_reports gains status / handled_by / handled_at / handled_reason.
--  * desk_stickies.removed_by_mod: a removed sticky stops counting on the "Stickies left" board.
--  * sticky_restrictions: a restricted sender cannot leave stickies. Nothing else about them changes.
--    The member is only told "Desk Stickies are paused for you right now."; the reason is never shown.
--  * sticky_can_leave now also answers 'restricted'.
--  * staff_sticky_reports / staff_sticky_resolve / staff_restrictions / staff_restriction_lift / staff_log_list:
--    the queue and its actions. Every action needs a reason (3 to 200 characters).
-- Reporter names are never returned to staff; the queue shows only how many members reported.
-- Not built here (next): Admin-only tools (prices, reward values, manual grants, reversals), the member record.

alter table public.profiles add column if not exists is_admin boolean not null default false;

create table public.staff_actions (
  id         uuid primary key default gen_random_uuid(),
  actor      uuid references public.profiles (id) on delete set null,
  action     text not null check (char_length(action) between 1 and 60),
  target     uuid references public.profiles (id) on delete set null,   -- the member the action was about, if any
  reason     text check (reason is null or char_length(reason) <= 200),
  details    jsonb not null default '{}'::jsonb,                         -- never message text
  created_at timestamptz not null default now()
);
create index staff_actions_recent on public.staff_actions (created_at desc);
alter table public.staff_actions enable row level security;
revoke all on public.staff_actions from anon, authenticated;

alter table public.desk_sticky_reports
  add column if not exists status text not null default 'open' check (status in ('open', 'removed', 'dismissed')),
  add column if not exists handled_by uuid references public.profiles (id) on delete set null,
  add column if not exists handled_at timestamptz,
  add column if not exists handled_reason text;
create index if not exists desk_sticky_reports_open on public.desk_sticky_reports (created_at) where status = 'open';

alter table public.desk_stickies add column if not exists removed_by_mod boolean not null default false;

create table public.sticky_restrictions (
  id         uuid primary key default gen_random_uuid(),
  member     uuid not null references public.profiles (id) on delete cascade,
  until_at   timestamptz,                       -- null = until a Mod lifts it
  set_by     uuid references public.profiles (id) on delete set null,
  reason     text not null check (char_length(reason) between 3 and 200),
  created_at timestamptz not null default now(),
  lifted_at  timestamptz,
  lifted_by  uuid references public.profiles (id) on delete set null
);
create index sticky_restrictions_member on public.sticky_restrictions (member) where lifted_at is null;
alter table public.sticky_restrictions enable row level security;
revoke all on public.sticky_restrictions from anon, authenticated;

create or replace function public.sticky_is_restricted(p_member uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.sticky_restrictions r
                  where r.member = p_member and r.lifted_at is null and (r.until_at is null or r.until_at > now()));
$$;

create or replace function public.sticky_can_leave(p_sender uuid, p_owner uuid)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_allow boolean;
  v_on_board integer;
begin
  if p_sender = p_owner then return 'self'; end if;
  if not exists (select 1 from public.profiles where id = p_owner and is_member) then return 'missing'; end if;
  if not exists (select 1 from public.profiles where id = p_sender and is_member) then return 'not_member'; end if;
  if public.sticky_is_restricted(p_sender) then return 'restricted'; end if;

  select allow_stickies into v_allow from public.member_settings where user_id = p_owner;
  if v_allow is false then return 'off'; end if;

  if not exists (select 1 from public.daily_checkins where user_id = p_sender and checkin_date = public.community_today()) then
    return 'not_checked_in';
  end if;

  select count(*) into v_on_board from public.desk_stickies
   where desk_owner = p_owner and week_start = public.sticky_week() and status in ('new', 'seen');
  if v_on_board >= 20 then return 'full'; end if;

  return 'ok';
end;
$$;

-- Open reports, one row per reported sticky. Text comes from the snapshot taken at report time.
create or replace function public.staff_sticky_reports() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by x->>'first_reported_at'), '[]'::jsonb) from (
    select jsonb_build_object(
      'sticky_id', r.sticky_id,
      'text', (array_agg(r.body_snapshot order by r.created_at))[1],
      'sender_id', r.sender,
      'sender_name', sp.username,
      'owner_name', op.username,
      'reports', count(*),
      'first_reported_at', min(r.created_at),
      'sender_removed_before', (select count(*) from public.desk_stickies d where d.sender = r.sender and d.removed_by_mod),
      'sender_restricted', public.sticky_is_restricted(r.sender)
    ) as x
    from public.desk_sticky_reports r
    join public.profiles sp on sp.id = r.sender
    join public.profiles op on op.id = r.desk_owner
    where r.status = 'open'
    group by r.sticky_id, r.sender, sp.username, op.username
  ) q;
$$;

-- Resolve one reported sticky. p_outcome: 'dismiss' | 'remove' | 'remove_restrict'.
-- p_days: 7 | 30 | null (until lifted); used only by remove_restrict.
-- Returns 'ok', 'gone' (nothing open), 'bad_reason', 'bad_outcome' or 'bad_days'.
create or replace function public.staff_sticky_resolve(p_actor uuid, p_sticky uuid, p_outcome text, p_days integer, p_reason text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_sender uuid;
  v_status text;
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 200 then return 'bad_reason'; end if;
  if p_outcome not in ('dismiss', 'remove', 'remove_restrict') then return 'bad_outcome'; end if;
  if p_outcome = 'remove_restrict' and p_days is not null and p_days not in (7, 30) then return 'bad_days'; end if;

  select sender into v_sender from public.desk_stickies where id = p_sticky for update;
  if not found then return 'gone'; end if;
  if not exists (select 1 from public.desk_sticky_reports where sticky_id = p_sticky and status = 'open') then return 'gone'; end if;

  v_status := case when p_outcome = 'dismiss' then 'dismissed' else 'removed' end;
  update public.desk_sticky_reports
     set status = v_status, handled_by = p_actor, handled_at = now(), handled_reason = v_reason
   where sticky_id = p_sticky and status = 'open';

  if p_outcome in ('remove', 'remove_restrict') then
    -- Gone from the board and from any Buddybook copy; the text is cleared.
    update public.desk_stickies set status = 'trashed', body = '', removed_by_mod = true where id = p_sticky;
  end if;

  if p_outcome = 'remove_restrict' then
    insert into public.sticky_restrictions (member, until_at, set_by, reason)
    values (v_sender, case when p_days is null then null else now() + make_interval(days => p_days) end, p_actor, v_reason);
  end if;

  insert into public.staff_actions (actor, action, target, reason, details)
  values (p_actor, 'sticky_report_' || p_outcome, v_sender, v_reason,
          jsonb_build_object('sticky_id', p_sticky, 'days', case when p_outcome = 'remove_restrict' then p_days end));
  return 'ok';
end;
$$;

create or replace function public.staff_restrictions() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id, 'member_name', p.username, 'until_at', r.until_at, 'created_at', r.created_at, 'reason', r.reason
  ) order by r.created_at desc), '[]'::jsonb)
  from public.sticky_restrictions r join public.profiles p on p.id = r.member
  where r.lifted_at is null and (r.until_at is null or r.until_at > now());
$$;

create or replace function public.staff_restriction_lift(p_actor uuid, p_id uuid, p_reason text) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_member uuid;
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 200 then return 'bad_reason'; end if;
  update public.sticky_restrictions set lifted_at = now(), lifted_by = p_actor
   where id = p_id and lifted_at is null and (until_at is null or until_at > now())
   returning member into v_member;
  if v_member is null then return 'gone'; end if;
  insert into public.staff_actions (actor, action, target, reason) values (p_actor, 'sticky_restriction_lift', v_member, v_reason);
  return 'ok';
end;
$$;

create or replace function public.staff_log_list() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'at', a.created_at, 'actor', ap.username, 'action', a.action, 'member', tp.username, 'reason', a.reason
  ) order by a.created_at desc), '[]'::jsonb)
  from (select * from public.staff_actions order by created_at desc limit 30) a
  left join public.profiles ap on ap.id = a.actor
  left join public.profiles tp on tp.id = a.target;
$$;

revoke all on function public.sticky_is_restricted(uuid), public.sticky_can_leave(uuid, uuid), public.staff_sticky_reports(),
  public.staff_sticky_resolve(uuid, uuid, text, integer, text), public.staff_restrictions(),
  public.staff_restriction_lift(uuid, uuid, text), public.staff_log_list() from public, anon, authenticated;
grant execute on function public.sticky_is_restricted(uuid), public.sticky_can_leave(uuid, uuid), public.staff_sticky_reports(),
  public.staff_sticky_resolve(uuid, uuid, text, integer, text), public.staff_restrictions(),
  public.staff_restriction_lift(uuid, uuid, text), public.staff_log_list() to service_role;

-- "Stickies left" on Buddy Boards (0067) must not count a sticky a Mod removed. Same functions as 0067 plus that filter.
create or replace function public.buddy_board_values(p_board text, p_start date, p_end date)
returns table (user_id uuid, k1 numeric, k2 numeric, v bigint, v2 bigint)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_today date := public.community_today();
begin
  if p_board = 'five_tiles' then
    return query select a.user_id, a.guess_count::numeric, extract(epoch from (a.finished_at - a.started_at)) * 1000,
                        a.guess_count::bigint, (extract(epoch from (a.finished_at - a.started_at)) * 1000)::bigint
                   from daily.puzzle_attempts a where a.puzzle_date = v_today and a.status = 'solved';
  elsif p_board = 'minute_quiz' then
    return query select a.user_id, extract(epoch from (a.finished_at - a.started_at)) * 1000, 0::numeric,
                        (extract(epoch from (a.finished_at - a.started_at)) * 1000)::bigint, null::bigint
                   from daily.trivia_attempts a where a.trivia_date = v_today and a.status = 'correct';
  elsif p_board = 'letter_shuffle' then
    return query select a.user_id, a.solve_ms::numeric, 0::numeric, a.solve_ms::bigint, null::bigint
                   from daily.anagram_attempts a where a.anagram_date = v_today and a.status = 'solved';
  elsif p_board = 'number_nook' then
    return query select a.user_id, a.solve_ms::numeric, 0::numeric, a.solve_ms::bigint, null::bigint
                   from daily.sudoku_attempts a where a.sudoku_date = v_today and a.status = 'solved';
  elsif p_board = 'word_hunt' then
    return query select a.user_id, a.solve_ms::numeric, 0::numeric, a.solve_ms::bigint, null::bigint
                   from daily.word_search_attempts a where a.search_date = v_today and a.status = 'solved';
  elsif p_board = 'focus_days' then
    return query select f.user_id, -count(distinct f.community_day)::numeric, 0::numeric, count(distinct f.community_day)::bigint, null::bigint
                   from focus_blocks f
                  where f.status = 'completed' and f.community_day >= p_start and f.community_day < p_end
                  group by f.user_id;
  elsif p_board = 'streaks' then
    return query
      with ck as (select distinct c.user_id as uid, c.checkin_date as d from daily_checkins c),
      runs as (select uid, d, d - (row_number() over (partition by uid order by d))::int as grp from ck),
      r as (select uid, count(*) as c, max(d) as last_d from runs group by uid, grp)
      select r.uid, -r.c::numeric, 0::numeric, r.c::bigint, null::bigint from r where r.last_d >= v_today - 1;
  elsif p_board = 'quests' then
    return query select q.user_id, -count(*)::numeric, 0::numeric, count(*)::bigint, null::bigint
                   from side_quest_done q where q.done_on >= p_start and q.done_on < p_end group by q.user_id;
  elsif p_board = 'stickies_left' then
    return query select s.sender, -count(*)::numeric, 0::numeric, count(*)::bigint, null::bigint
                   from desk_stickies s
                  where not s.removed_by_mod
                    and public.community_day_of(s.created_at) >= p_start and public.community_day_of(s.created_at) < p_end
                  group by s.sender;
  elsif p_board = 'events_joined' then
    return query select e.user_id, -count(*)::numeric, 0::numeric, count(*)::bigint, null::bigint
                   from event_checkins e
                  where public.community_day_of(e.created_at) >= p_start and public.community_day_of(e.created_at) < p_end
                  group by e.user_id;
  elsif p_board = 'buddies' then
    return query select m.user_id, -count(*)::numeric, 0::numeric, count(*)::bigint, null::bigint
                   from member_items m where m.item_key like 'companion:%' group by m.user_id;
  else
    raise exception 'unknown board';
  end if;
end;
$$;

revoke all on function public.buddy_board_values(text, date, date) from public, anon, authenticated;

create or replace function public.buddy_boards_overview(p_user_id uuid, p_period text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_this date := date_trunc('month', public.community_today()::timestamp)::date;
  v_start date;
  v_end date;
  v_hidden boolean;
  v_places jsonb := '[]'::jsonb;
  v_b text;
  v_rank bigint;
  v_stats jsonb;
begin
  if p_period not in ('this', 'last') then raise exception 'bad period'; end if;
  if p_period = 'this' then v_start := v_this; v_end := (v_this + interval '1 month')::date;
  else v_start := (v_this - interval '1 month')::date; v_end := v_this; end if;

  v_hidden := coalesce((select not s.show_on_boards from member_settings s where s.user_id = p_user_id), false);

  if not v_hidden then
    foreach v_b in array array['five_tiles','minute_quiz','letter_shuffle','number_nook','word_hunt',
                               'focus_days','streaks','quests','stickies_left','events_joined','buddies'] loop
      select r.rnk into v_rank from (
        select b.user_id, rank() over (order by b.k1, b.k2) as rnk
          from public.buddy_board_values(v_b, v_start, v_end) b
          join profiles p on p.id = b.user_id and p.is_member
          left join member_settings s on s.user_id = b.user_id
         where coalesce(s.show_on_boards, true)
      ) r where r.user_id = p_user_id;
      if v_rank is not null then
        v_places := v_places || jsonb_build_array(jsonb_build_object('board', v_b, 'rank', v_rank));
      end if;
    end loop;
  end if;

  v_stats := jsonb_build_object(
    'focus_blocks', (select count(*) from focus_blocks f where f.status = 'completed' and f.community_day >= v_start and f.community_day < v_end),
    'check_ins',    (select count(*) from daily_checkins c where c.checkin_date >= v_start and c.checkin_date < v_end),
    'quests',       (select count(*) from side_quest_done q where q.done_on >= v_start and q.done_on < v_end),
    'stickies',     (select count(*) from desk_stickies s where not s.removed_by_mod and public.community_day_of(s.created_at) >= v_start and public.community_day_of(s.created_at) < v_end),
    'events',       (select count(*) from event_checkins e where public.community_day_of(e.created_at) >= v_start and public.community_day_of(e.created_at) < v_end)
  );

  return jsonb_build_object('month_start', v_start, 'hidden', v_hidden, 'places', v_places, 'stats', v_stats);
end;
$$;

revoke all on function public.buddy_boards_overview(uuid, text) from public, anon, authenticated;

-- 0141: Weekly Wins rework (13 Dec 2026 decisions) with QOTDs live.
--
--   * 8 goals a week: 4 pinned (they pay through the weekly_win rule) and 4 rotating (they pay no
--     XP or deskbits; they count toward Keepsakes).
--   * Full week = every open goal finished. Weeks picked before this file keep the old "3 goals" rule.
--   * Each week keeps its own copy of target, text and pay, so changing the pool never rewrites a week.
--   * A goal met inside its week is recorded even if the member did not open the page that week
--     (nightly job + on the next visit) and is paid on the next visit.
--
-- Starts Monday 28 Dec 2026: the week in progress is stored with the old goals first.
-- Changes no reward rule and switches nothing on. Targets are provisional config.

-- 1. Freeze the week in progress (only before 28 Dec) ---------------------------------------
do $$
declare
  v_week date := date_trunc('week', public.community_today()::timestamp)::date;
begin
  if v_week < date '2026-12-28' then
    perform public.ensure_goal_week(v_week);
  end if;
end $$;

-- 2. New columns ----------------------------------------------------------------------------
alter table public.weekly_goal_pool
  add column pays    boolean not null default true,
  add column is_open boolean not null default true;   -- false = shown as "Coming soon", never counts

alter table public.weekly_goal_weeks
  add column goal_text text,
  add column target    integer,
  add column pays      boolean not null default true,
  add column is_open   boolean not null default true,
  add column grp       text check (grp in ('every', 'extra'));   -- null = a week from before the rework

-- Weeks already stored keep exactly what members were shown.
update public.weekly_goal_weeks w
   set goal_text = g.goal_text, target = g.target
  from public.weekly_goal_pool g
 where g.key = w.goal_key;

alter table public.weekly_goal_weeks
  alter column goal_text set not null,
  alter column target set not null;

-- 3. The pool -------------------------------------------------------------------------------
alter table public.weekly_goal_pool drop constraint weekly_goal_pool_counter_check;
alter table public.weekly_goal_pool add constraint weekly_goal_pool_counter_check check (counter in
  ('checkin_days', 'focus_blocks', 'detours', 'common_room_posts', 'brain_breaks', 'party_people',
   'live_games', 'qotd_answers', 'voice_minutes'));

update public.weekly_goal_pool set is_pinned = true, sort = 1 where key = 'ww_show_up';
update public.weekly_goal_pool set is_pinned = true, sort = 2, target = 15, goal_text = 'Finish 15 Focus Blocks.' where key = 'ww_settle_in';
update public.weekly_goal_pool set is_pinned = true, sort = 3, target = 10, goal_text = 'Do 10 Daily Detours.' where key = 'ww_little_detours';

insert into public.weekly_goal_pool (key, name, goal_text, counter, target, unit, is_pinned, sort, pays, is_open) values
  ('ww_common_room', 'Common Room', 'Share 7 posts in the Common Room, any category. Up to 2 a day count.', 'common_room_posts', 7, 'posts', true, 4, true, true),
  ('ww_brain_break', 'Brain Break', 'Finish 15 daily brain breaks.', 'brain_breaks', 15, 'brain breaks', false, 5, false, true),
  ('ww_voice_time', 'Voice Time', 'Spend 1 hour in a voice channel, in total.', 'voice_minutes', 60, 'minutes', false, 6, false, false),
  ('ww_party_games', 'Party Games', 'Play party games with 5 different people.', 'party_people', 5, 'people', false, 7, false, true),
  ('ww_qotd', 'QOTDs', 'Answer 5 questions of the day.', 'qotd_answers', 5, 'answers', false, 8, false, true),
  ('ww_game_night', 'Game Night', 'Finish 1 live game.', 'live_games', 1, 'games', false, 9, false, true);

alter table public.beyond_settings add column settle_from date;
update public.beyond_settings
   set weekly_goals_shown = 8,
       settle_from = date_trunc('week', public.community_today()::timestamp)::date;
alter table public.beyond_settings alter column settle_from set not null;

-- 4. Picking a week now copies the goal's values --------------------------------------------
create or replace function public.ensure_goal_week(p_week date)
returns table (goal_key text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_shown integer;
begin
  if p_week is distinct from date_trunc('week', public.community_today()::timestamp)::date then
    raise exception 'ensure_goal_week: only the current week can be picked';
  end if;

  perform pg_advisory_xact_lock(hashtext('goal_week:' || p_week::text));

  if not exists (select 1 from public.weekly_goal_weeks w where w.week_start = p_week) then
    select weekly_goals_shown into v_shown from public.beyond_settings where id;

    -- Before the rework has been applied these columns do not exist, so this body only runs after it.
    insert into public.weekly_goal_weeks (week_start, goal_key, goal_text, target, pays, is_open, grp)
    select p_week, g.key, g.goal_text, g.target, g.pays, g.is_open,
           case when g.is_pinned then 'every' else 'extra' end
      from public.weekly_goal_pool g
     where g.is_live
     order by g.is_pinned desc,
              (select max(w.week_start) from public.weekly_goal_weeks w where w.goal_key = g.key) asc nulls first,
              md5(p_week::text || g.key)
     limit v_shown;
  end if;

  return query select w.goal_key from public.weekly_goal_weeks w where w.week_start = p_week;
end;
$$;

-- 5. What a member did in a week ------------------------------------------------------------
create or replace function public.beyond_week_counters(p_user uuid, p_week date)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'checkin_days', (select count(*) from public.daily_checkins
                      where user_id = p_user and checkin_date between p_week and p_week + 6),
    'focus_blocks', (select count(*) from public.focus_blocks
                      where user_id = p_user and status = 'completed'
                        and community_day between p_week and p_week + 6),
    'detours',      (select count(*) from public.detour_claims
                      where user_id = p_user and community_day between p_week and p_week + 6),
    -- Visible posts, at most 2 counted per Manila day.
    'common_room_posts', (select coalesce(sum(least(n, 2)), 0) from (
                            select count(*) as n from public.common_room_posts
                             where user_id = p_user and status = 'visible'
                               and public.community_day_of(created_at) between p_week and p_week + 6
                             group by public.community_day_of(created_at)) d),
    'brain_breaks', (select count(*) from daily.puzzle_attempts
                      where user_id = p_user and status <> 'in_progress' and puzzle_date between p_week and p_week + 6)
                  + (select count(*) from daily.trivia_attempts
                      where user_id = p_user and status <> 'in_progress' and trivia_date between p_week and p_week + 6)
                  + (select count(*) from daily.anagram_attempts
                      where user_id = p_user and status <> 'in_progress' and anagram_date between p_week and p_week + 6)
                  + (select count(*) from daily.sudoku_attempts
                      where user_id = p_user and status <> 'in_progress' and sudoku_date between p_week and p_week + 6)
                  + (select count(*) from daily.word_search_attempts
                      where user_id = p_user and status <> 'in_progress' and search_date between p_week and p_week + 6),
    'party_people', (select count(distinct other.user_id)
                       from public.game_results mine
                       join public.game_results other
                         on other.session_id = mine.session_id and other.game = mine.game and other.user_id <> mine.user_id
                      where mine.user_id = p_user
                        and public.community_day_of(mine.created_at) between p_week and p_week + 6),
    'live_games',   (select count(*) from public.game_results
                      where user_id = p_user and public.community_day_of(created_at) between p_week and p_week + 6),
    'qotd_answers', public.qotd_week_count(p_user, p_week),
    'voice_minutes', 0
  );
$$;

-- 6. Recording a goal met in an earlier week ------------------------------------------------
-- owed = the Weekly Win reward was switched on when the goal was recorded. Only those are paid
-- late, so switching the rule on later never back-pays old weeks.
create function public.beyond_weekly_paying() returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select earning_enabled from public.earning_settings where id), false)
     and exists (select 1 from public.reward_rules where event_type = 'weekly_win' and is_active);
$$;

alter table public.weekly_goal_claims add column owed boolean not null default false;
alter table public.weekly_goal_claims alter column owed set default public.beyond_weekly_paying();

-- Looks at finished weeks from the last 14 days. p_user null = every member (the nightly job).
create function public.beyond_settle_goals(p_user uuid default null)
returns table (out_week date, out_key text, out_name text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_this date := date_trunc('week', public.community_today()::timestamp)::date;
begin
  return query
  with weeks as (
    select distinct w.week_start
      from public.weekly_goal_weeks w
     where w.week_start < v_this
       and w.week_start >= greatest(v_this - 14, (select s.settle_from from public.beyond_settings s where s.id))
  ),
  counted as materialized (
    select p.id as user_id, wk.week_start, public.beyond_week_counters(p.id, wk.week_start) as c
      from public.profiles p
     cross join weeks wk
     where p.is_member and (p_user is null or p.id = p_user)
  ),
  added as (
    insert into public.weekly_goal_claims (user_id, week_start, goal_key)
    select c.user_id, c.week_start, w.goal_key
      from counted c
      join public.weekly_goal_weeks w on w.week_start = c.week_start and w.is_open
      join public.weekly_goal_pool g on g.key = w.goal_key
     where coalesce((c.c ->> g.counter)::integer, 0) >= w.target
    on conflict (user_id, week_start, goal_key) do nothing
    returning week_start, goal_key
  )
  select a.week_start, a.goal_key, g.name
    from added a join public.weekly_goal_pool g on g.key = a.goal_key;
end;
$$;

-- Recorded, owed and not yet paid.
create function public.beyond_owed_goals(p_user uuid)
returns table (out_week date, out_key text, out_name text)
language sql
stable
security definer
set search_path = public
as $$
  select c.week_start, c.goal_key, g.name
    from public.weekly_goal_claims c
    join public.weekly_goal_weeks w on w.week_start = c.week_start and w.goal_key = c.goal_key
    join public.weekly_goal_pool g on g.key = c.goal_key
   where c.user_id = p_user and c.owed and w.pays
     and c.week_start < date_trunc('week', public.community_today()::timestamp)::date
     and not exists (select 1 from public.reward_ledger l
                      where l.user_id = p_user
                        and l.source_key = 'weekly:' || c.week_start::text || ':' || c.goal_key);
$$;

revoke all on function public.beyond_weekly_paying(), public.beyond_settle_goals(uuid), public.beyond_owed_goals(uuid)
  from public, anon, authenticated;
grant execute on function public.beyond_weekly_paying(), public.beyond_settle_goals(uuid), public.beyond_owed_goals(uuid)
  to service_role;

-- 7. A Full Week keepsake follows the new rule ----------------------------------------------
create or replace function public.beyond_counters(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with ck as (
    select checkin_date as d from public.daily_checkins where user_id = p_user
  ),
  runs as (
    select d, d - (row_number() over (order by d))::int as grp from ck
  ),
  gaps as (
    select d, lag(d) over (order by d) as prev from ck
  ),
  fb as (
    select community_day as d from public.focus_blocks
     where user_id = p_user and status = 'completed' and community_day is not null
  )
  select jsonb_build_object(
    'keep_streak',       coalesce((select max(c) from (select count(*) as c from runs group by grp) x), 0),
    'keep_seat',         (select count(*) from ck),
    'keep_seasons',      (select count(distinct to_char(d, 'YYYY-MM')) from ck),
    'keep_welcome_back', (select count(*) from gaps where prev is not null and d - prev >= 7),
    'keep_focus',        (select count(*) from fb),
    'keep_long_haul',    (select count(distinct d) from fb),
    'keep_detour',       (select count(*) from public.detour_claims where user_id = p_user),
    'keep_many_detours', (select count(distinct prompt_key) from public.detour_claims where user_id = p_user),
    'keep_wins',         (select count(distinct week_start) from public.weekly_goal_claims where user_id = p_user),
    'keep_full_week',    (select count(*) from (
                            select c.week_start from public.weekly_goal_claims c
                             where c.user_id = p_user group by c.week_start
                            having count(*) >= (
                              -- Reworked weeks need every open goal; earlier weeks keep the old number.
                              select case when bool_or(w.grp is not null)
                                          then count(*) filter (where w.is_open)
                                          else (select full_week_goals from public.beyond_settings where id) end
                                from public.weekly_goal_weeks w where w.week_start = c.week_start)
                          ) f),
    'keep_brain_break',  (select count(distinct puzzle_date) from daily.puzzle_attempts
                           where user_id = p_user and status in ('solved', 'unsolved'))
  );
$$;
revoke all on function public.beyond_counters(uuid) from public, anon, authenticated;
grant execute on function public.beyond_counters(uuid) to service_role;

update public.keepsake_cards set counts_text = 'Weeks with a full week of goals finished' where key = 'keep_full_week';

-- 8. Nightly, 03:00 Manila (19:00 UTC): before the 03:30 Common Room purge ------------------
create extension if not exists pg_cron;
select cron.unschedule('beyond-settle-goals') where exists (select 1 from cron.job where jobname = 'beyond-settle-goals');
select cron.schedule('beyond-settle-goals', '0 19 * * *', $$select count(*) from public.beyond_settle_goals()$$);

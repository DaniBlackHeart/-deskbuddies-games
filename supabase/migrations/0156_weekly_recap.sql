-- 0156: Weekly recap (January release, Stage 3). One frozen snapshot of each closed week, and a record of where it was posted.
--
--   * weekly_recaps          one row per closed week (the Monday it started, Asia/Manila). Built once, never changed.
--   * weekly_recap_posts     one row per (week, kind): kind 'dry' = the test post into a mod channel, 'public' = the real one.
--                            A claim, a try count and a short error code, so a retry can never post a week twice.
--   * weekly_recap_settings  one locked row: mode (off / dry / public), the two channels, the schedule secret.
--   * weekly_recap_target()  the last closed week.   weekly_recap_build(week)  builds or returns the snapshot.
--   * weekly_recap_claim(week, kind)  takes the 3-minute claim for a post.
--
-- What is counted (members only; counts include everyone, names leave out anyone who hid themselves from the boards):
--   Focus Blocks finished (and people), people who checked in, Common Room posts (counted from the database; posts are deleted
--   after 14 days, so the snapshot keeps the number), side quests finished (and names), people who finished a full week of
--   Weekly Wins (and the goals most finished), and this week's open goals.
-- Nothing private is read: no goals typed by members, no journals, no activity text.
-- Nothing here is reachable from the browser (RLS on, no policies, privileges revoked). Not applied by this file's author.

create table public.weekly_recaps (
  week_start date primary key check (extract(isodow from week_start) = 1),
  payload    jsonb not null,
  built_at   timestamptz not null default now()
);

create table public.weekly_recap_posts (
  week_start  date not null references public.weekly_recaps (week_start),
  kind        text not null check (kind in ('dry', 'public')),
  message_id  text,
  posted_at   timestamptz,
  claim_until timestamptz,
  attempts    integer not null default 0,
  error_code  text,
  alerted_at  timestamptz,
  created_at  timestamptz not null default now(),
  primary key (week_start, kind)
);

create table public.weekly_recap_settings (
  id                boolean primary key default true check (id),
  mode              text not null default 'off' check (mode in ('off', 'dry', 'public')),
  dry_channel_id    text check (dry_channel_id is null or dry_channel_id ~ '^[0-9]{5,25}$'),
  public_channel_id text check (public_channel_id is null or public_channel_id ~ '^[0-9]{5,25}$'),
  cron_secret       text check (cron_secret is null or char_length(cron_secret) >= 24),
  updated_at        timestamptz not null default now()
);
insert into public.weekly_recap_settings (id) values (true);

alter table public.weekly_recaps enable row level security;
alter table public.weekly_recap_posts enable row level security;
alter table public.weekly_recap_settings enable row level security;
revoke all on public.weekly_recaps, public.weekly_recap_posts, public.weekly_recap_settings from anon, authenticated;

-- The last closed week: the Monday a week before this week's Monday (Asia/Manila, from earning_settings).
create function public.weekly_recap_target() returns date
language sql stable set search_path = public as $$
  select date_trunc('week', public.community_today()::timestamp)::date - 7;
$$;

-- Builds the snapshot for a closed week, once. A second call returns the stored one unchanged.
create function public.weekly_recap_build(p_week date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_end   date := p_week + 6;
  v_this  date := date_trunc('week', public.community_today()::timestamp)::date;
  v       jsonb;
  v_focus jsonb; v_checkins jsonb; v_posts jsonb; v_quests jsonb; v_wins jsonb; v_next jsonb;
begin
  if extract(isodow from p_week) <> 1 then raise exception 'weekly_recap_build: a week starts on a Monday'; end if;
  if p_week + 7 > v_this then raise exception 'weekly_recap_build: that week is not closed yet'; end if;
  perform pg_advisory_xact_lock(hashtext('weekly_recap:' || p_week::text));

  select r.payload into v from public.weekly_recaps r where r.week_start = p_week;
  if found then return v; end if;

  select jsonb_build_object('blocks', count(*), 'people', count(distinct f.user_id)) into v_focus
    from public.focus_blocks f join public.profiles p on p.id = f.user_id and p.is_member
   where f.status = 'completed' and f.community_day between p_week and v_end;

  select jsonb_build_object('people', count(distinct c.user_id)) into v_checkins
    from public.daily_checkins c join public.profiles p on p.id = c.user_id and p.is_member
   where c.checkin_date between p_week and v_end;

  select jsonb_build_object('total', count(*), 'people', count(distinct c.user_id)) into v_posts
    from public.common_room_posts c join public.profiles p on p.id = c.user_id and p.is_member
   where c.status = 'visible' and public.community_day_of(c.created_at) between p_week and v_end;

  select jsonb_build_object(
           'total', (select count(*) from public.side_quest_done d join public.profiles p on p.id = d.user_id and p.is_member
                      where d.done_on between p_week and v_end),
           'people', (select count(distinct d.user_id) from public.side_quest_done d join public.profiles p on p.id = d.user_id and p.is_member
                       where d.done_on between p_week and v_end),
           'names', coalesce((select jsonb_agg(u.username order by u.first_done, u.username) from (
                      select p.username, min(d.done_on) as first_done
                        from public.side_quest_done d
                        join public.profiles p on p.id = d.user_id and p.is_member
                        left join public.member_settings s on s.user_id = p.id
                       where d.done_on between p_week and v_end and coalesce(s.show_on_boards, true)
                       group by p.id, p.username
                       order by min(d.done_on), p.username
                       limit 50) u), '[]'::jsonb))
    into v_quests;

  select jsonb_build_object(
           'full_week_people', coalesce((select count(*) from (
               select c.user_id
                 from public.weekly_goal_claims c
                 join public.weekly_goal_weeks w on w.week_start = c.week_start and w.goal_key = c.goal_key and w.is_open
                 join public.profiles p on p.id = c.user_id and p.is_member
                where c.week_start = p_week
                group by c.user_id
               having count(*) = (select count(*) from public.weekly_goal_weeks x where x.week_start = p_week and x.is_open)
                  and (select count(*) from public.weekly_goal_weeks x where x.week_start = p_week and x.is_open) > 0) fw), 0),
           'top_goals', coalesce((select jsonb_agg(jsonb_build_object('key', t.goal_key, 'name', t.name, 'done', t.n) order by t.n desc, t.name)
              from (select w.goal_key, g.name, count(c.user_id) as n
                      from public.weekly_goal_weeks w
                      join public.weekly_goal_pool g on g.key = w.goal_key
                      left join (select cl.week_start, cl.goal_key, cl.user_id
                                   from public.weekly_goal_claims cl join public.profiles pp on pp.id = cl.user_id and pp.is_member) c
                             on c.week_start = w.week_start and c.goal_key = w.goal_key
                     where w.week_start = p_week and w.is_open
                     group by w.goal_key, g.name) t
             where t.n > 0), '[]'::jsonb))
    into v_wins;

  -- This week's goals: only when the new week is the current one (it is, when the schedule runs on Monday morning).
  -- Picking the week is what the first visit does anyway; it is idempotent. Only open goals, never "Coming soon".
  if p_week + 7 = v_this then
    perform 1 from public.ensure_goal_week(v_this);
    select coalesce(jsonb_agg(w.goal_text order by (w.grp = 'every') desc, w.goal_key), '[]'::jsonb) into v_next
      from public.weekly_goal_weeks w where w.week_start = v_this and w.is_open;
  else
    v_next := '[]'::jsonb;
  end if;

  v := jsonb_build_object('week_start', p_week, 'week_end', v_end, 'focus', v_focus, 'checkins', v_checkins,
                          'posts', v_posts, 'quests', v_quests, 'wins', v_wins, 'next_goals', v_next);
  insert into public.weekly_recaps (week_start, payload) values (p_week, v);
  return v;
end $$;

-- Takes the claim for posting a week's recap of one kind. True = this run should post it.
create function public.weekly_recap_claim(p_week date, p_kind text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  insert into public.weekly_recap_posts (week_start, kind) values (p_week, p_kind) on conflict do nothing;
  update public.weekly_recap_posts
     set claim_until = now() + interval '3 minutes'
   where week_start = p_week and kind = p_kind and posted_at is null and attempts < 5
     and (claim_until is null or claim_until < now());
  return found;
end $$;

revoke all on function public.weekly_recap_target(), public.weekly_recap_build(date), public.weekly_recap_claim(date, text)
  from public, anon, authenticated;
grant execute on function public.weekly_recap_target(), public.weekly_recap_build(date), public.weekly_recap_claim(date, text) to service_role;

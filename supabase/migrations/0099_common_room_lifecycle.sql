-- 0099: Common Room lifecycle. Posts show for 7 days, are removed at 14, and the counts that matter outlive them.
--
-- Decisions (Dani + Rika, 3 Dec 2026):
--   * The feed shows only the last feed_days (7). After that a post is hidden from the feed.
--   * A nightly job deletes posts older than purge_days (14). Between day 7 and 14 a post is invisible to
--     members but still there for staff to look at a report.
--   * The Discord copy is permanent. Deleting a row never touches the Discord message.
--   * Reactions go with their post, but each member's received-reaction totals stay (there is a board for them).
--   * No daily post limit (null). Posting only counts toward a milestone, so the lifetime post count is
--     kept apart from the posts table and survives the purge.
-- The two day counts are settings, not code. Edit the row, not the function.

-- 1. Settings: windows, and the daily limit becomes optional (null = no limit) -----------------------------
alter table public.common_room_settings
  add column feed_days  integer not null default 7  check (feed_days  between 1 and 90),
  add column purge_days integer not null default 14 check (purge_days between 1 and 365),
  add constraint common_room_purge_after_feed check (purge_days >= feed_days);
alter table public.common_room_settings alter column daily_post_limit drop not null;
alter table public.common_room_settings alter column daily_post_limit drop default;
update public.common_room_settings set daily_post_limit = null;   -- Rika: no daily limit

-- create_post: only enforce the limit when one is set
create or replace function public.common_room_create_post(p_user uuid, p_kind text, p_body text, p_request uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_kind   public.common_room_kinds;
  v_set    public.common_room_settings;
  v_body   text := btrim(coalesce(p_body, ''));
  v_id     uuid;
begin
  if (select is_member from public.profiles where id = p_user) is distinct from true then
    return jsonb_build_object('status', 'not_member');
  end if;
  if p_request is null then return jsonb_build_object('status', 'bad_text'); end if;

  select id into v_id from public.common_room_posts where user_id = p_user and request_id = p_request;
  if found then return jsonb_build_object('status', 'duplicate', 'post_id', v_id); end if;

  if char_length(v_body) < 1 or char_length(v_body) > 500 then return jsonb_build_object('status', 'bad_text'); end if;

  select * into v_kind from public.common_room_kinds where key = p_kind and is_active;
  if not found then return jsonb_build_object('status', 'bad_kind'); end if;
  if public.member_level(p_user) < v_kind.min_level then return jsonb_build_object('status', 'locked'); end if;

  perform pg_advisory_xact_lock(hashtextextended('common_room_post:' || p_user::text, 0));

  select * into v_set from public.common_room_settings where id;
  if v_set.daily_post_limit is not null
     and public.common_room_posts_today(p_user) >= v_set.daily_post_limit then
    return jsonb_build_object('status', 'limit');
  end if;

  insert into public.common_room_posts (user_id, kind, body, request_id)
  values (p_user, p_kind, v_body, p_request)
  returning id into v_id;
  return jsonb_build_object('status', 'created', 'post_id', v_id);
end;
$$;

-- 2. Lifetime tallies that outlive the posts --------------------------------------------------------------
-- One row per member: posts ever made (for the milestone) and reactions ever received, by kind (for the board).
create table public.common_room_member_stats (
  user_id        uuid primary key references public.profiles (id) on delete cascade,
  posts_total    integer not null default 0 check (posts_total >= 0),
  cheer_received integer not null default 0 check (cheer_received >= 0),
  metoo_received integer not null default 0 check (metoo_received >= 0),
  cozy_received  integer not null default 0 check (cozy_received >= 0),
  proud_received integer not null default 0 check (proud_received >= 0),
  updated_at     timestamptz not null default now()
);
alter table public.common_room_member_stats enable row level security;
revoke all on public.common_room_member_stats from anon, authenticated;   -- service role only, like the rest

-- Backfill from what exists today.
insert into public.common_room_member_stats (user_id, posts_total)
select user_id, count(*) from public.common_room_posts group by user_id;
insert into public.common_room_member_stats (user_id, cheer_received, metoo_received, cozy_received, proud_received)
select p.user_id,
       count(*) filter (where r.reaction = 'cheer'), count(*) filter (where r.reaction = 'metoo'),
       count(*) filter (where r.reaction = 'cozy'),  count(*) filter (where r.reaction = 'proud')
  from public.common_room_reactions r join public.common_room_posts p on p.id = r.post_id
 group by p.user_id
on conflict (user_id) do update set
  cheer_received = excluded.cheer_received, metoo_received = excluded.metoo_received,
  cozy_received  = excluded.cozy_received,  proud_received = excluded.proud_received;

create function public.common_room_tally_post() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.common_room_member_stats (user_id, posts_total) values (new.user_id, 1)
  on conflict (user_id) do update set posts_total = common_room_member_stats.posts_total + 1, updated_at = now();
  return new;
end;
$$;
create trigger common_room_tally_post after insert on public.common_room_posts
  for each row execute function public.common_room_tally_post();

-- A reaction added counts +1 to the post's author. A reaction the member takes back counts -1.
-- A reaction removed because its post was purged does NOT count back (the purge sets a flag for that).
create function public.common_room_tally_reaction() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_author uuid;
  v_delta  integer := case when tg_op = 'INSERT' then 1 else -1 end;
  v_row    public.common_room_reactions := case when tg_op = 'INSERT' then new else old end;
begin
  if tg_op = 'DELETE' and current_setting('common_room.purging', true) = 'on' then
    return old;
  end if;
  select user_id into v_author from public.common_room_posts where id = v_row.post_id;
  if v_author is null then return coalesce(new, old); end if;
  insert into public.common_room_member_stats (user_id) values (v_author) on conflict do nothing;
  update public.common_room_member_stats set
    cheer_received = greatest(0, cheer_received + case when v_row.reaction = 'cheer' then v_delta else 0 end),
    metoo_received = greatest(0, metoo_received + case when v_row.reaction = 'metoo' then v_delta else 0 end),
    cozy_received  = greatest(0, cozy_received  + case when v_row.reaction = 'cozy'  then v_delta else 0 end),
    proud_received = greatest(0, proud_received + case when v_row.reaction = 'proud' then v_delta else 0 end),
    updated_at = now()
  where user_id = v_author;
  return coalesce(new, old);
end;
$$;
create trigger common_room_tally_reaction after insert or delete on public.common_room_reactions
  for each row execute function public.common_room_tally_reaction();

-- 3. The purge -------------------------------------------------------------------------------------------------
-- Deletes posts (and their reactions) older than purge_days. Returns how many posts went. The staff log keeps
-- post ids only, never text, so nothing there needs cleaning. Discord messages are not touched.
create function public.common_room_purge() returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_days integer;
  n      integer;
begin
  select purge_days into v_days from public.common_room_settings where id;
  perform set_config('common_room.purging', 'on', true);   -- this transaction only
  delete from public.common_room_posts where created_at < now() - make_interval(days => v_days);
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.common_room_purge() from public, anon, authenticated;
grant execute on function public.common_room_purge() to service_role;

-- Nightly at 03:30 Manila time (19:30 UTC). pg_cron runs on UTC.
create extension if not exists pg_cron;
select cron.unschedule('common-room-purge') where exists (select 1 from cron.job where jobname = 'common-room-purge');
select cron.schedule('common-room-purge', '30 19 * * *', $$select public.common_room_purge()$$);

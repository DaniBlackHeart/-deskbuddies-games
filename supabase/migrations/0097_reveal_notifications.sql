-- 0097: reveal notifications (pop-ups slice 2) and Realtime for the bell.
--
-- Design: claude/Debbie_Popups_Proposal_2026-12-02.md ("Rewards and gifts", "Interruptions", "Build notes").
-- The server grants at the moment of the event. A pop-up only SHOWS what already happened, so nothing in
-- this migration pays anything. It adds:
--   1. notifications.reveal + notifications.meta: what kind of reveal a notification opens (stamp, buddy,
--      level up) and the few fixed, server-written facts the pop-up needs (stamp key, buddy key, level).
--      Members still cannot write notifications. Text stays fixed wording plus stamp/buddy names:
--      never journal, goal, photo or note content.
--   2. Level-up notifications: a trigger on member_progress writes one when earned Buddy Level rises.
--      source_key 'level:N' makes each level produce one notification (no double counting, and reopening
--      can never grant twice because nothing is granted). No copy says what a level opens (open decision 3).
--   3. The stamp and buddy triggers now also set reveal/meta. Existing notifications keep reveal = null,
--      so nobody gets a flood of pop-ups for things they already have.
--   4. notifications joins the supabase_realtime publication (the bell and pop-ups did not update live;
--      "missed three times before"). Row-level security still applies: a member only receives their own rows.
-- Not here on purpose: gifts, birthday gift, first-buddy milestone, toasts (they need events or decisions
-- that do not exist yet).

-- 1. Columns ------------------------------------------------------------------
alter table public.notifications
  add column if not exists reveal text
    check (reveal is null or reveal in ('stamp', 'buddy', 'level_up')),
  add column if not exists meta jsonb not null default '{}'::jsonb
    check (jsonb_typeof(meta) = 'object' and pg_column_size(meta) <= 1024);

-- 2. Stamp and buddy triggers now say what kind of reveal they are -------------
create or replace function public.notify_stamp_earned() returns trigger
language plpgsql security definer set search_path = public as $$
declare d record;
begin
  select name, earned_line into d from stamp_defs where key = new.stamp_key;
  insert into notifications (user_id, kind, title, body, href, source_key, reveal, meta)
  values (new.user_id, 'earned', 'A new stamp in your Buddybook: ' || coalesce(d.name, 'a new stamp'), d.earned_line,
          '/buddybook', 'stamp:' || new.stamp_key, 'stamp', jsonb_build_object('stamp_key', new.stamp_key))
  on conflict (user_id, source_key) do nothing;
  return new;
end;
$$;

create or replace function public.notify_buddy_found() returns trigger
language plpgsql security definer set search_path = public as $$
declare nm text;
begin
  if new.item_key like 'companion:%' then
    select name into nm from buddy_defs where key = substr(new.item_key, 11);
    insert into notifications (user_id, kind, title, body, href, source_key, reveal, meta)
    values (new.user_id, 'earned', 'You found a new buddy: ' || coalesce(nm, 'a new buddy'), 'It is in your Buddybook now.',
            '/buddybook', 'buddy:' || new.item_key, 'buddy', jsonb_build_object('buddy_key', substr(new.item_key, 11)))
    on conflict (user_id, source_key) do nothing;
  end if;
  return new;
end;
$$;

-- 3. Level up -----------------------------------------------------------------
-- Fires when total Buddy XP moves the member into a higher level. A jump of several levels at once
-- (for example a later one-time legacy credit) writes one notification for the level they land on.
-- It is a plain after-trigger on member_progress, so it runs inside the same transaction as grant_reward.
create or replace function public.notify_level_up() returns trigger
language plpgsql security definer set search_path = public as $$
declare old_lvl integer; new_lvl integer;
begin
  old_lvl := case when tg_op = 'UPDATE' then public.level_for_xp(old.xp_total) else 0 end;
  new_lvl := public.level_for_xp(new.xp_total);
  if new_lvl > old_lvl and new_lvl >= 1 then
    insert into notifications (user_id, kind, title, body, href, source_key, reveal, meta)
    values (new.user_id, 'earned', 'You reached Buddy Level ' || new_lvl,
            'Your Buddy Level grows as you take part. Spending deskbits never lowers it.',
            null, 'level:' || new_lvl, 'level_up', jsonb_build_object('level', new_lvl))
    on conflict (user_id, source_key) do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists member_progress_level_notify on public.member_progress;
create trigger member_progress_level_notify
  after insert or update of xp_total on public.member_progress
  for each row execute function public.notify_level_up();

revoke all on function public.notify_level_up() from public, anon, authenticated;

-- 4. Realtime ------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications'
  ) then
    alter publication supabase_realtime add table public.notifications;
  end if;
end $$;

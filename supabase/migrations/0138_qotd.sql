-- 0138_qotd: Question of the Day (QOTD), first slice: the data and the read side.
--
-- See claude/Debbie_QOTD_Spec_Draft_v0_2026-12-16.md.
--
-- What this file does:
--   * qotd_settings   one row: the feature flag and kill switch (OFF by default), the QOTD channel id.
--   * qotd_questions  the pool: key, text, theme, active flag, optional pinned date (MM-DD).
--   * qotd_days       one row per community day: which question, plus the Discord message and thread
--                     once Debbie has posted. A day is picked once and never changes.
--   * qotd_answers    one row per Discord user per question day. WHO answered and WHEN, never WHAT.
--   * ensure_qotd_day(date)   picks today's question (pinned date first, else the least recently shown).
--   * qotd_week_count(...)    answers in the Monday to Sunday week of a day (community timezone).
--
-- What this file does NOT do (later slices): post to Discord, open the thread, read the thread to fill
-- qotd_answers, or pay or count any Weekly Win / Keepsake / stamp. The Weekly Win "QOTDs", the QOTD Days
-- Keepsake and the First QOTD stamp are still waiting for Rika's approval. Nothing here grants XP or
-- deskbits, and no reward value is set.
--
-- Privacy: answer text is never stored (the bot has no Message Content permission). Members only see
-- today's question, the thread link and their own count, through the qotd Edge Function (service role).
-- The browser has no direct access to any of these tables.
--
-- The pool is empty here on purpose: load it from the approved Batch 1 file (supabase/seed/) after review.
-- The feature stays hidden until qotd_settings.is_enabled is switched on.
--
-- Not applied by this file's author: run it with `supabase db push` after review.

create table public.qotd_settings (
  id               boolean primary key default true check (id),   -- single row
  is_enabled       boolean not null default false,                -- feature flag and kill switch
  channel_id       text check (channel_id is null or channel_id ~ '^[0-9]{5,25}$'),
  weekly_target    integer not null default 5 check (weekly_target between 1 and 7),  -- provisional: Weekly Win not approved
  updated_at       timestamptz not null default now()
);
insert into public.qotd_settings (id) values (true);

create table public.qotd_questions (
  key           text primary key check (key ~ '^[a-z0-9_]{3,40}$'),
  text          text not null check (char_length(text) between 5 and 280),
  theme         text not null check (theme in ('cozy','food','games','memories','wins','hobbies','imagination','balance')),
  is_active     boolean not null default true,
  pinned_date   text check (pinned_date ~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'),  -- MM-DD, asked only on that day
  banner        text check (banner ~ '^qotd-[a-z]{3,20}$'),      -- overrides the theme banner (newyear, valentines)
  created_at    timestamptz not null default now()
);
create unique index qotd_questions_pinned_idx on public.qotd_questions (pinned_date) where pinned_date is not null;

create table public.qotd_days (
  community_day date primary key,
  question_key  text not null references public.qotd_questions (key),
  message_id    text,                -- Discord post, set when Debbie has posted
  thread_id     text,
  posted_at     timestamptz,
  created_at    timestamptz not null default now(),
  check ((message_id is null) = (thread_id is null))
);
create index qotd_days_question_idx on public.qotd_days (question_key, community_day desc);

create table public.qotd_answers (
  community_day date not null references public.qotd_days (community_day) on delete cascade,
  discord_id    text not null check (discord_id ~ '^[0-9]{5,25}$'),
  message_id    text not null,
  answered_at   timestamptz not null,
  recorded_at   timestamptz not null default now(),
  primary key (community_day, discord_id)     -- one member counts once per question, however many messages
);
create index qotd_answers_discord_idx on public.qotd_answers (discord_id, community_day desc);

alter table public.qotd_settings  enable row level security;
alter table public.qotd_questions enable row level security;
alter table public.qotd_days      enable row level security;
alter table public.qotd_answers   enable row level security;
revoke all on public.qotd_settings, public.qotd_questions, public.qotd_days, public.qotd_answers
  from anon, authenticated;
-- No policies: the qotd Edge Function reads and writes these with the service role.

-- ---------------------------------------------------------------------------
-- The day's question. Stored the first time anyone asks, so everyone sees the same one.
-- Order: the question pinned to this calendar date, else the active unpinned question shown least
-- recently (never shown first), ties by a hash of the date. Returns no row if the pool is empty.
-- Editing or switching off a question never changes a day already stored.
-- ---------------------------------------------------------------------------
create function public.ensure_qotd_day(p_day date)
returns table (out_day date, out_key text, out_text text, out_theme text, out_banner text, out_message_id text, out_thread_id text, out_posted_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_day is distinct from public.community_today() then
    raise exception 'ensure_qotd_day: only today can be picked';
  end if;

  perform pg_advisory_xact_lock(hashtext('qotd_day:' || p_day::text));

  if not exists (select 1 from public.qotd_days d where d.community_day = p_day) then
    insert into public.qotd_days (community_day, question_key)
    select p_day, q.key
      from public.qotd_questions q
     where q.is_active
       and (q.pinned_date = to_char(p_day, 'MM-DD') or q.pinned_date is null)
     order by (q.pinned_date is not null) desc,
              (select max(d.community_day) from public.qotd_days d where d.question_key = q.key) asc nulls first,
              md5(p_day::text || q.key)
     limit 1;
  end if;

  return query
    select d.community_day, d.question_key, q.text, q.theme, q.banner, d.message_id, d.thread_id, d.posted_at
      from public.qotd_days d
      join public.qotd_questions q on q.key = d.question_key
     where d.community_day = p_day;
end;
$$;

-- Answers by one member in the Monday to Sunday week that contains p_day.
create function public.qotd_week_count(p_user uuid, p_day date)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::integer
    from public.qotd_answers a
    join public.profiles p on p.discord_id = a.discord_id
   where p.id = p_user
     and a.community_day >= date_trunc('week', p_day::timestamp)::date
     and a.community_day <  date_trunc('week', p_day::timestamp)::date + 7;
$$;

-- How many members answered a given day (a number only, no names).
create function public.qotd_answer_count(p_day date)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::integer from public.qotd_answers where community_day = p_day;
$$;

revoke all on function public.ensure_qotd_day(date), public.qotd_week_count(uuid, date), public.qotd_answer_count(date)
  from public, anon, authenticated;
grant execute on function public.ensure_qotd_day(date), public.qotd_week_count(uuid, date), public.qotd_answer_count(date)
  to service_role;

-- 0098: The Common Room, first real slice (member posts, reactions, Discord delivery, mod hide).
--
-- Design: claude/Debbie_Common_Room_Decisions_2026-11-21.md (hybrid routing; #common-room is post-only,
-- the bot posts; one post goes to one Discord destination; member-visible, not public; routine reward
-- and gift logs never go in this feed) and Debbie_Common_Room_Icons_v1.2_LOCKED.md.
--
-- Everything below is PROVISIONAL where the decisions doc leaves it open:
--   * kind labels and the kind -> channel map (placeholders, edit the rows),
--   * daily post limit (5), minimum level per kind (0 = open to everyone),
--   * what happens on edit/delete: members cannot edit or delete yet; Staff can HIDE a post on the site only
--     (the Discord message is not touched),
--   * photos and image storage: not in this slice (no column, no upload),
--   * replies live in the Discord thread; the site links to it.
-- NOTHING IS SENT TO DISCORD until a person turns it on:
--     update public.common_room_settings set delivery_enabled = true;
--   and a kind's discord_channel_id is filled in. #common-room does not exist yet; creating it is a server
--   change that needs authorization, so those kinds simply stay "pending" until its ID is set.
-- Reactions earn nothing. Posting pays nothing (quest/reward links are parked).
-- The browser has no direct access to these tables: the common-room Edge Function does everything with
-- the service role, after checking the caller is a verified member (and staff for moderation).

-- 1. Settings (single row) ------------------------------------------------------
create table public.common_room_settings (
  id                 boolean primary key default true check (id),
  delivery_enabled   boolean not null default false,       -- master switch for sending to Discord
  daily_post_limit   integer not null default 5 check (daily_post_limit between 1 and 50),
  updated_at         timestamptz not null default now()
);
insert into public.common_room_settings (id) values (true);

-- 2. Kinds (config) ---------------------------------------------------------------
create table public.common_room_kinds (
  key                text primary key check (key ~ '^[a-z]{2,12}$'),
  label              text not null check (char_length(label) between 1 and 30),   -- placeholder wording
  channel_label      text not null check (char_length(channel_label) between 1 and 60), -- shown to members, e.g. '#foodies'
  discord_channel_id text check (discord_channel_id is null or discord_channel_id ~ '^[0-9]{5,25}$'),
  min_level          integer not null default 0 check (min_level between 0 and 50),
  sort_order         integer not null default 0,
  is_active          boolean not null default true
);
insert into public.common_room_kinds (key, label, channel_label, sort_order) values
  ('pets',    'Pets',          '#pet-buddies',         1),
  ('made',    'Made it',       '#arts-hobbies-crafts', 2),
  ('eats',    'Eats',          '#foodies',             3),
  ('thought', 'A thought',     '#life-wisdom',         4),
  ('meme',    'Meme',          '#meme-corner',         5),
  ('outside', 'Outside',       '#common-room',         6),
  ('win',     'Small win',     '#common-room',         7),
  ('other',   'Anything else', '#common-room',         8);

-- 3. Posts ---------------------------------------------------------------------------
create table public.common_room_posts (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references public.profiles (id) on delete cascade,
  kind               text not null references public.common_room_kinds (key),
  body               text not null check (char_length(body) between 1 and 500),
  request_id         uuid not null,                         -- one composer open = one post (double click / retry safe)
  status             text not null default 'visible' check (status in ('visible', 'hidden')),
  hidden_by          uuid references public.profiles (id) on delete set null,
  hidden_at          timestamptz,
  hidden_reason      text check (hidden_reason is null or char_length(hidden_reason) <= 200),
  -- Discord delivery. 'pending' = not sent yet (switch off, or no channel set). 'sending' = claimed.
  discord_status     text not null default 'pending' check (discord_status in ('pending', 'sending', 'sent', 'failed')),
  discord_channel_id text,                                  -- snapshot of where it went
  discord_message_id text,
  discord_thread_id  text,
  discord_error      text check (discord_error is null or char_length(discord_error) <= 60),  -- short code, never a token or response body
  discord_attempt_at timestamptz,
  created_at         timestamptz not null default now(),
  unique (user_id, request_id)
);
create index common_room_posts_feed on public.common_room_posts (created_at desc) where status = 'visible';
create index common_room_posts_user_day on public.common_room_posts (user_id, created_at desc);

-- 4. Reactions (earn nothing) ------------------------------------------------------------
create table public.common_room_reactions (
  post_id    uuid not null references public.common_room_posts (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  reaction   text not null check (reaction in ('cheer', 'metoo', 'cozy', 'proud')),
  created_at timestamptz not null default now(),
  primary key (post_id, user_id, reaction)
);

alter table public.common_room_settings  enable row level security;
alter table public.common_room_kinds     enable row level security;
alter table public.common_room_posts     enable row level security;
alter table public.common_room_reactions enable row level security;
revoke all on public.common_room_settings, public.common_room_kinds,
              public.common_room_posts, public.common_room_reactions from anon, authenticated;
-- No policies: service role only (the common-room Edge Function).

-- Posts this member has made today (community day, same timezone setting the rewards use).
create function public.common_room_posts_today(p_user uuid) returns integer
language sql stable security definer set search_path = public as $$
  select count(*)::integer from public.common_room_posts p, public.earning_settings s
   where p.user_id = p_user and s.id
     and (p.created_at at time zone s.community_timezone)::date = (now() at time zone s.community_timezone)::date;
$$;

-- 5. Create a post (all the rules in one place) --------------------------------------------
-- Returns { status, post_id? }.
--   created | duplicate (same request_id: returns the first post) | bad_kind | locked | limit | bad_text | not_member
create function public.common_room_create_post(p_user uuid, p_kind text, p_body text, p_request uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_kind   public.common_room_kinds;
  v_set    public.common_room_settings;
  v_body   text := btrim(coalesce(p_body, ''));
  v_today  integer;
  v_id     uuid;
begin
  if (select is_member from public.profiles where id = p_user) is distinct from true then
    return jsonb_build_object('status', 'not_member');
  end if;
  if p_request is null then return jsonb_build_object('status', 'bad_text'); end if;

  -- Same composer submit twice: hand back the first post, create nothing.
  select id into v_id from public.common_room_posts where user_id = p_user and request_id = p_request;
  if found then return jsonb_build_object('status', 'duplicate', 'post_id', v_id); end if;

  if char_length(v_body) < 1 or char_length(v_body) > 500 then return jsonb_build_object('status', 'bad_text'); end if;

  select * into v_kind from public.common_room_kinds where key = p_kind and is_active;
  if not found then return jsonb_build_object('status', 'bad_kind'); end if;
  if public.member_level(p_user) < v_kind.min_level then return jsonb_build_object('status', 'locked'); end if;

  -- Serialize this member's posts so the daily limit holds under parallel requests.
  perform pg_advisory_xact_lock(hashtextextended('common_room_post:' || p_user::text, 0));

  select * into v_set from public.common_room_settings where id;
  v_today := public.common_room_posts_today(p_user);
  if v_today >= v_set.daily_post_limit then return jsonb_build_object('status', 'limit'); end if;

  insert into public.common_room_posts (user_id, kind, body, request_id)
  values (p_user, p_kind, v_body, p_request)
  returning id into v_id;
  return jsonb_build_object('status', 'created', 'post_id', v_id);
end;
$$;

-- 6. Claim a delivery so two requests never send the same post twice ----------------------------
create function public.common_room_claim_delivery(p_post uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  update public.common_room_posts
     set discord_status = 'sending', discord_attempt_at = now(), discord_error = null
   where id = p_post and status = 'visible'
     and (discord_status in ('pending', 'failed')
          or (discord_status = 'sending' and discord_attempt_at < now() - interval '5 minutes'));
  get diagnostics n = row_count;
  return n = 1;
end;
$$;

-- 7. Staff: hide or restore a post on the site, logged with the staff member's name ----------------
-- Never touches the Discord message. The log keeps the post id and the reason, never the post text.
create function public.common_room_moderate(p_actor uuid, p_post uuid, p_action text, p_reason text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  p public.common_room_posts;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if p_action not in ('hide', 'unhide') then return jsonb_build_object('status', 'bad_action'); end if;
  if char_length(v_reason) < 3 or char_length(v_reason) > 200 then return jsonb_build_object('status', 'bad_reason'); end if;

  select * into p from public.common_room_posts where id = p_post for update;
  if not found then return jsonb_build_object('status', 'missing'); end if;
  if (p_action = 'hide' and p.status = 'hidden') or (p_action = 'unhide' and p.status = 'visible') then
    return jsonb_build_object('status', 'same');
  end if;

  if p_action = 'hide' then
    update public.common_room_posts
       set status = 'hidden', hidden_by = p_actor, hidden_at = now(), hidden_reason = v_reason
     where id = p_post;
  else
    update public.common_room_posts
       set status = 'visible', hidden_by = null, hidden_at = null, hidden_reason = null
     where id = p_post;
  end if;

  insert into public.staff_actions (actor, action, target, reason, details)
  values (p_actor, 'common_room_' || p_action, p.user_id, v_reason,
          jsonb_build_object('post_id', p_post, 'kind', p.kind, 'on_discord', p.discord_status = 'sent'));
  return jsonb_build_object('status', 'ok');
end;
$$;

revoke all on function public.common_room_create_post(uuid, text, text, uuid),
                       public.common_room_claim_delivery(uuid), public.common_room_posts_today(uuid),
                       public.common_room_moderate(uuid, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.common_room_create_post(uuid, text, text, uuid),
                          public.common_room_claim_delivery(uuid), public.common_room_posts_today(uuid),
                          public.common_room_moderate(uuid, uuid, text, text)
  to service_role;

-- 0149_news_discord: also post a What's new post to a Discord news channel.
--
-- An Admin chooses, per post, "Also post to Discord". The Debbie bot then posts it as an embed when the post goes live
-- (a scheduled post goes out when its start time arrives). An edit updates the same Discord message. Ending or withdrawing
-- a post leaves the Discord message where it is. The bot never pings anyone (no mentions).
--
--   * news_discord_settings   one locked row: on/off switch, channel id, public app address, schedule secret.
--   * news_discord_posts      per post: whether to post, the Discord message id, which version was last sent, a short claim
--                             so two runs can never post the same thing twice, and the last error code.
-- Neither table is reachable from the browser (RLS on, no policies, privileges revoked). Members still read news_posts only.
--
-- Not applied by this file's author: run it with `supabase db push` after review. Needs 0148 first.

create table public.news_discord_settings (
  id             boolean primary key default true check (id),
  is_enabled     boolean not null default false,
  channel_id     text check (channel_id is null or channel_id ~ '^[0-9]{5,25}$'),
  app_base_url   text check (app_base_url is null or app_base_url ~ '^https://[^ /]+$'),   -- no trailing slash, e.g. https://debbie.example
  cron_secret    text check (cron_secret is null or char_length(cron_secret) >= 24),
  updated_at     timestamptz not null default now()
);
insert into public.news_discord_settings (id) values (true);

create table public.news_discord_posts (
  post_id          uuid primary key references public.news_posts (id) on delete cascade,
  wanted           boolean not null default false,
  message_id       text,
  posted_at        timestamptz,
  synced_version   integer,
  claim_until      timestamptz,
  error_code       text,
  updated_at       timestamptz not null default now()
);

alter table public.news_discord_settings enable row level security;
alter table public.news_discord_posts enable row level security;
revoke all on public.news_discord_settings, public.news_discord_posts from anon, authenticated;

-- Admin list rows now say whether a post goes to Discord and whether it has been sent.
create or replace function public.staff_news_row(p public.news_posts) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object('id', p.id, 'title', p.title, 'message', p.message, 'opens', p.opens, 'icon', p.icon,
    'starts_at', p.starts_at, 'ends_at', p.ends_at, 'status', p.status, 'version', p.version, 'published_at', p.published_at,
    'updated_at', p.updated_at, 'state', public.news_state(p.status, p.published_at, p.starts_at, p.ends_at),
    'post_to_discord', coalesce((select d.wanted from public.news_discord_posts d where d.post_id = p.id), false),
    'discord_posted_at', (select d.posted_at from public.news_discord_posts d where d.post_id = p.id),
    'discord_error', (select d.error_code from public.news_discord_posts d where d.post_id = p.id));
$$;

-- Posts the bot has work for: wanted, published, live now (not ended), and either never sent or edited since the last send.
create or replace function public.news_discord_due(p_only uuid default null) returns table (post_id uuid, message_id text)
language sql stable security definer set search_path = public as $$
  select d.post_id, d.message_id
    from public.news_discord_posts d join public.news_posts n on n.id = d.post_id
   where d.wanted and n.status = 'published'
     and coalesce(n.starts_at, n.published_at) <= now() and (n.ends_at is null or n.ends_at > now())
     and (d.message_id is null or d.synced_version is distinct from n.version)
     and (d.claim_until is null or d.claim_until < now())
     and (p_only is null or d.post_id = p_only)
   order by coalesce(n.starts_at, n.published_at) limit 10;
$$;

-- Takes a 3-minute claim on one post. True = this run may send it; false = another run has it.
create or replace function public.news_discord_claim(p_id uuid) returns boolean
language sql security definer set search_path = public as $$
  with c as (
    update public.news_discord_posts set claim_until = now() + interval '3 minutes'
     where post_id = p_id and (claim_until is null or claim_until < now()) returning 1)
  select exists (select 1 from c);
$$;

revoke all on function public.news_discord_due(uuid), public.news_discord_claim(uuid) from public, anon, authenticated;
grant execute on function public.news_discord_due(uuid), public.news_discord_claim(uuid) to service_role;

-- staff_news_save, now with the optional post_to_discord flag in the post object (default false).
create or replace function public.staff_news_save(p_actor uuid, p_id uuid, p_new jsonb, p_expected_version integer, p_publish boolean, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  f text;
  v_title text; v_msg text; v_opens text; v_icon text; v_starts timestamptz; v_ends timestamptz;
  cur public.news_posts;
  v_before jsonb := '{}'::jsonb; v_after jsonb := '{}'::jsonb;
  v_status text; v_pub timestamptz;
  v_action text;
  v_discord boolean;
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 200 then return jsonb_build_object('status', 'bad_reason'); end if;
  if p_new is null or jsonb_typeof(p_new) <> 'object' then return jsonb_build_object('status', 'bad_input'); end if;
  foreach f in array array['title', 'message', 'opens', 'icon'] loop
    if not (p_new ? f) or jsonb_typeof(p_new->f) <> 'string' then return jsonb_build_object('status', 'bad_input'); end if;
  end loop;
  v_title := btrim(p_new->>'title'); v_msg := btrim(p_new->>'message'); v_opens := p_new->>'opens'; v_icon := p_new->>'icon';
  begin
    v_starts := nullif(btrim(coalesce(p_new->>'starts_at', '')), '')::timestamptz;
    v_ends := nullif(btrim(coalesce(p_new->>'ends_at', '')), '')::timestamptz;
  exception when others then return jsonb_build_object('status', 'bad_input');
  end;
  if p_new ? 'post_to_discord' and jsonb_typeof(p_new->'post_to_discord') not in ('boolean', 'null') then return jsonb_build_object('status', 'bad_input'); end if;
  v_discord := coalesce((p_new->>'post_to_discord')::boolean, false);
  if char_length(v_title) not between 1 and 60 or char_length(v_msg) not between 1 and 1000
     or v_opens not in ('buddy_calendar', 'games', 'boards', 'desk_finds', 'common_room', 'keep_the_desk_lit', 'thank_you_board', 'buddybook', 'my_desk', 'notifications')
     or v_icon !~ '^[a-z0-9-]{1,40}$' then
    return jsonb_build_object('status', 'bad_input');
  end if;
  if v_ends is not null and v_starts is not null and v_ends <= v_starts then return jsonb_build_object('status', 'bad_times'); end if;
  if v_ends is not null and v_ends <= now() then return jsonb_build_object('status', 'bad_times'); end if;

  if p_id is null then
    v_status := case when p_publish then 'published' else 'draft' end;
    insert into public.news_posts (title, message, opens, icon, starts_at, ends_at, status, published_at, created_by)
    values (v_title, v_msg, v_opens, v_icon, v_starts, v_ends, v_status, case when p_publish then now() end, p_actor)
    returning * into cur;
    insert into public.news_discord_posts (post_id, wanted) values (cur.id, v_discord);
    insert into public.staff_actions (actor, action, reason, details)
    values (p_actor, case when p_publish then 'news_publish' else 'news_create' end, v_reason,
            jsonb_build_object('id', cur.id, 'title', v_title, 'after', jsonb_build_object('title', v_title, 'message', v_msg, 'opens', v_opens, 'icon', v_icon,
                               'starts_at', v_starts, 'ends_at', v_ends, 'status', v_status, 'post_to_discord', v_discord)));
    return jsonb_build_object('status', 'ok', 'id', cur.id);
  end if;

  select * into cur from public.news_posts where id = p_id for update;
  if not found then return jsonb_build_object('status', 'gone'); end if;
  if p_expected_version is null or cur.version <> p_expected_version then
    return jsonb_build_object('status', 'conflict', 'current', public.staff_news_row(cur), 'last', public.staff_news_last(p_id));
  end if;
  if public.news_state(cur.status, cur.published_at, cur.starts_at, cur.ends_at) = 'ended' then return jsonb_build_object('status', 'ended'); end if;

  if cur.title is distinct from v_title then v_before := v_before || jsonb_build_object('title', cur.title); v_after := v_after || jsonb_build_object('title', v_title); end if;
  if cur.message is distinct from v_msg then v_before := v_before || jsonb_build_object('message', cur.message); v_after := v_after || jsonb_build_object('message', v_msg); end if;
  if cur.opens is distinct from v_opens then v_before := v_before || jsonb_build_object('opens', cur.opens); v_after := v_after || jsonb_build_object('opens', v_opens); end if;
  if cur.icon is distinct from v_icon then v_before := v_before || jsonb_build_object('icon', cur.icon); v_after := v_after || jsonb_build_object('icon', v_icon); end if;
  if cur.starts_at is distinct from v_starts then v_before := v_before || jsonb_build_object('starts_at', cur.starts_at); v_after := v_after || jsonb_build_object('starts_at', v_starts); end if;
  if cur.ends_at is distinct from v_ends then v_before := v_before || jsonb_build_object('ends_at', cur.ends_at); v_after := v_after || jsonb_build_object('ends_at', v_ends); end if;

  if p_new ? 'post_to_discord' then
    declare v_was boolean := coalesce((select wanted from public.news_discord_posts where post_id = p_id), false);
    begin
      if v_was is distinct from v_discord then
        v_before := v_before || jsonb_build_object('post_to_discord', v_was); v_after := v_after || jsonb_build_object('post_to_discord', v_discord);
      end if;
    end;
  end if;

  v_status := cur.status; v_pub := cur.published_at; v_action := 'news_edit';
  if p_publish and cur.status = 'draft' then
    v_status := 'published'; v_pub := now(); v_action := 'news_publish';
    v_before := v_before || jsonb_build_object('status', 'draft'); v_after := v_after || jsonb_build_object('status', 'published');
  end if;
  if v_after = '{}'::jsonb then return jsonb_build_object('status', 'same'); end if;

  update public.news_posts
     set title = v_title, message = v_msg, opens = v_opens, icon = v_icon, starts_at = v_starts, ends_at = v_ends,
         status = v_status, published_at = v_pub, version = version + 1, updated_at = now()
   where id = p_id;
  if p_new ? 'post_to_discord' then
    insert into public.news_discord_posts (post_id, wanted) values (p_id, v_discord)
    on conflict (post_id) do update set wanted = excluded.wanted;
  end if;
  insert into public.staff_actions (actor, action, reason, details)
  values (p_actor, v_action, v_reason, jsonb_build_object('id', p_id, 'title', v_title, 'before', v_before, 'after', v_after));
  return jsonb_build_object('status', 'ok', 'id', p_id);
end;
$$;


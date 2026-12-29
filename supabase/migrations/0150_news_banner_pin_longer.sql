-- 0150_news_banner_pin_longer: What's new gets a picture, a "pin to top" and room for longer updates.
--
--   * message limit 1 to 5000 characters (was 1000). Discord embeds hold 4096, so a longer post is cut short there with a
--     "Read the rest in Debbie" link (that part lives in _shared/newsDiscord.ts, not here).
--   * banner: optional picture, picked from a fixed list of six (files in frontend/public/news-banners/). No uploads.
--   * pinned: a pinned post is listed before the others on the What's new page and in the pop-up.
--   * opens: "home" joins the list (the Home page, "/").
--
-- Not applied by this file's author: run it with `supabase db push` after review. Needs 0148 and 0149 first.
-- Existing posts are untouched (banner empty, not pinned).

alter table public.news_posts add column banner text;
alter table public.news_posts add column pinned boolean not null default false;
alter table public.news_posts add constraint news_posts_banner_check check (banner is null or banner in ('welcome', 'games', 'today', 'weekly', 'levels', 'updates'));

alter table public.news_posts drop constraint if exists news_posts_message_check;
alter table public.news_posts add constraint news_posts_message_check check (char_length(message) between 1 and 5000);

alter table public.news_posts drop constraint if exists news_posts_opens_check;
alter table public.news_posts add constraint news_posts_opens_check check (opens in ('buddy_calendar', 'games', 'boards', 'desk_finds', 'common_room', 'keep_the_desk_lit',
  'thank_you_board', 'buddybook', 'my_desk', 'notifications', 'home'));

-- Admin list rows now carry the picture and the pin.
create or replace function public.staff_news_row(p public.news_posts) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object('id', p.id, 'title', p.title, 'message', p.message, 'opens', p.opens, 'icon', p.icon,
    'banner', p.banner, 'pinned', p.pinned,
    'starts_at', p.starts_at, 'ends_at', p.ends_at, 'status', p.status, 'version', p.version, 'published_at', p.published_at,
    'updated_at', p.updated_at, 'state', public.news_state(p.status, p.published_at, p.starts_at, p.ends_at),
    'post_to_discord', coalesce((select d.wanted from public.news_discord_posts d where d.post_id = p.id), false),
    'discord_posted_at', (select d.posted_at from public.news_discord_posts d where d.post_id = p.id),
    'discord_error', (select d.error_code from public.news_discord_posts d where d.post_id = p.id));
$$;

-- staff_news_save: 5000 characters, the picture, the pin and "home". Everything else is as in 0149.
create or replace function public.staff_news_save(p_actor uuid, p_id uuid, p_new jsonb, p_expected_version integer, p_publish boolean, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  f text;
  v_title text; v_msg text; v_opens text; v_icon text; v_starts timestamptz; v_ends timestamptz;
  v_banner text; v_pinned boolean;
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
  if p_new ? 'pinned' and jsonb_typeof(p_new->'pinned') not in ('boolean', 'null') then return jsonb_build_object('status', 'bad_input'); end if;
  if p_new ? 'banner' and jsonb_typeof(p_new->'banner') not in ('string', 'null') then return jsonb_build_object('status', 'bad_input'); end if;
  if char_length(v_title) not between 1 and 60 or char_length(v_msg) not between 1 and 5000
     or v_opens not in ('buddy_calendar', 'games', 'boards', 'desk_finds', 'common_room', 'keep_the_desk_lit', 'thank_you_board', 'buddybook', 'my_desk', 'notifications', 'home')
     or v_icon !~ '^[a-z0-9-]{1,40}$' then
    return jsonb_build_object('status', 'bad_input');
  end if;
  if v_ends is not null and v_starts is not null and v_ends <= v_starts then return jsonb_build_object('status', 'bad_times'); end if;
  if v_ends is not null and v_ends <= now() then return jsonb_build_object('status', 'bad_times'); end if;

  -- banner and pinned are optional in the object. Left out on an edit = keep what the post has now.
  if p_id is not null then select * into cur from public.news_posts where id = p_id; end if;
  v_banner := case when p_new ? 'banner' then nullif(btrim(coalesce(p_new->>'banner', '')), '') else cur.banner end;
  v_pinned := case when p_new ? 'pinned' then coalesce((p_new->>'pinned')::boolean, false) else coalesce(cur.pinned, false) end;
  if v_banner is not null and v_banner not in ('welcome', 'games', 'today', 'weekly', 'levels', 'updates') then return jsonb_build_object('status', 'bad_input'); end if;

  if p_id is null then
    v_status := case when p_publish then 'published' else 'draft' end;
    insert into public.news_posts (title, message, opens, icon, banner, pinned, starts_at, ends_at, status, published_at, created_by)
    values (v_title, v_msg, v_opens, v_icon, v_banner, v_pinned, v_starts, v_ends, v_status, case when p_publish then now() end, p_actor)
    returning * into cur;
    insert into public.news_discord_posts (post_id, wanted) values (cur.id, v_discord);
    insert into public.staff_actions (actor, action, reason, details)
    values (p_actor, case when p_publish then 'news_publish' else 'news_create' end, v_reason,
            jsonb_build_object('id', cur.id, 'title', v_title, 'after', jsonb_build_object('title', v_title, 'message', v_msg, 'opens', v_opens, 'icon', v_icon, 'banner', v_banner, 'pinned', v_pinned,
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
  if cur.banner is distinct from v_banner then v_before := v_before || jsonb_build_object('banner', cur.banner); v_after := v_after || jsonb_build_object('banner', v_banner); end if;
  if cur.pinned is distinct from v_pinned then v_before := v_before || jsonb_build_object('pinned', cur.pinned); v_after := v_after || jsonb_build_object('pinned', v_pinned); end if;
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
     set title = v_title, message = v_msg, opens = v_opens, icon = v_icon, banner = v_banner, pinned = v_pinned, starts_at = v_starts, ends_at = v_ends,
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


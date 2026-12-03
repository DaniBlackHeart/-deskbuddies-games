-- 0101: Common Room photos (one photo per post).
--
-- How it works:
--   * The browser shrinks the picture (long side 1600 px, re-saved as JPEG, which also drops location data) and
--     sends it to the common-room Edge Function. The function checks it really is a JPEG under the size cap,
--     saves it in a PRIVATE bucket, and only then makes the post. Nobody can read the bucket directly.
--   * The feed hands out short-lived signed links (2 hours) for the posts it shows.
--   * Discord gets the picture as an attachment on the embed, so the Discord copy keeps its own copy for good
--     (the site copy is deleted with the post at the purge, the Discord one stays).
--   * The nightly purge from 0099 queues a post's photo for removal. Files are removed through the storage API
--     (deleting storage rows from SQL would leave the file behind), by the common-room function, which sweeps
--     the queue whenever the feed is opened.
-- Rules: 1 photo per post, JPEG only, 3 MB max after shrinking, alt text optional (up to 120 characters).

-- 1. Private bucket (no policies: only the service role can touch it) --------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('common-room-photos', 'common-room-photos', false, 3145728, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = 3145728, allowed_mime_types = array['image/jpeg'];

-- 2. Post columns ------------------------------------------------------------------------------------------
alter table public.common_room_posts
  add column photo_path text check (photo_path is null or photo_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$'),
  add column photo_alt  text check (photo_alt is null or char_length(photo_alt) between 1 and 120);

-- 3. Photos waiting to be removed from storage -------------------------------------------------------------------
create table public.common_room_photo_trash (
  path      text primary key,
  queued_at timestamptz not null default now()
);
alter table public.common_room_photo_trash enable row level security;
revoke all on public.common_room_photo_trash from anon, authenticated;

-- 4. Create a post (now with an optional photo) --------------------------------------------------------------------
drop function public.common_room_create_post(uuid, text, text, uuid);
create function public.common_room_create_post(
  p_user uuid, p_kind text, p_body text, p_request uuid, p_photo_path text default null, p_photo_alt text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_kind   public.common_room_kinds;
  v_set    public.common_room_settings;
  v_body   text := btrim(coalesce(p_body, ''));
  v_alt    text := nullif(btrim(coalesce(p_photo_alt, '')), '');
  v_id     uuid;
begin
  if (select is_member from public.profiles where id = p_user) is distinct from true then
    return jsonb_build_object('status', 'not_member');
  end if;
  if p_request is null then return jsonb_build_object('status', 'bad_text'); end if;

  select id into v_id from public.common_room_posts where user_id = p_user and request_id = p_request;
  if found then return jsonb_build_object('status', 'duplicate', 'post_id', v_id); end if;

  if char_length(v_body) < 1 or char_length(v_body) > 500 then return jsonb_build_object('status', 'bad_text'); end if;
  if v_alt is not null and char_length(v_alt) > 120 then return jsonb_build_object('status', 'bad_text'); end if;
  -- A photo must sit in this member's own folder, named after this request.
  if p_photo_path is not null and p_photo_path <> p_user::text || '/' || p_request::text || '.jpg' then
    return jsonb_build_object('status', 'bad_photo');
  end if;

  select * into v_kind from public.common_room_kinds where key = p_kind and is_active;
  if not found then return jsonb_build_object('status', 'bad_kind'); end if;
  if public.member_level(p_user) < v_kind.min_level then return jsonb_build_object('status', 'locked'); end if;

  perform pg_advisory_xact_lock(hashtextextended('common_room_post:' || p_user::text, 0));

  select * into v_set from public.common_room_settings where id;
  if v_set.daily_post_limit is not null
     and public.common_room_posts_today(p_user) >= v_set.daily_post_limit then
    return jsonb_build_object('status', 'limit');
  end if;

  insert into public.common_room_posts (user_id, kind, body, request_id, photo_path, photo_alt)
  values (p_user, p_kind, v_body, p_request, p_photo_path, case when p_photo_path is null then null else v_alt end)
  returning id into v_id;
  return jsonb_build_object('status', 'created', 'post_id', v_id);
end;
$$;
revoke all on function public.common_room_create_post(uuid, text, text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.common_room_create_post(uuid, text, text, uuid, text, text) to service_role;

-- 5. The purge also queues the photos of the posts it deletes -----------------------------------------------------------
create or replace function public.common_room_purge() returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_days integer;
  n      integer;
begin
  select purge_days into v_days from public.common_room_settings where id;
  perform set_config('common_room.purging', 'on', true);
  insert into public.common_room_photo_trash (path)
    select photo_path from public.common_room_posts
     where photo_path is not null and created_at < now() - make_interval(days => v_days)
    on conflict do nothing;
  delete from public.common_room_posts where created_at < now() - make_interval(days => v_days);
  get diagnostics n = row_count;
  return n;
end;
$$;

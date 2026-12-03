-- What's new posts (design: Debbie | Admin and back-end views, "What's new posts").
-- Short announcements the team writes for everyone (no targeting, no member names, nothing private).
--   * news_posts: title (1 to 60), message (1 to 140), where it opens (a fixed list of app pages), an existing icon,
--     an optional start and end time, and a version that goes up on every change.
--     status is 'draft' or 'published'. Live / Scheduled / Ended are worked out from the times, never stored.
--   * Members can only READ posts that are live right now (row-level security). Only the server writes.
--   * staff_news_list(), staff_news_history(id), staff_news_save(...), staff_news_withdraw(...): Admin-only, called by the
--     admin-news-posts Edge Function with the service role. Every change needs a reason (3 to 200), is version-checked
--     (a stale save writes nothing and returns the current values), and is recorded in staff_actions with only the changed fields.
--   * Nothing is deleted: "withdraw" ends a live post now, or turns a scheduled post back into a draft.
-- Not part of this migration: showing live posts inside the member Notifications page (a separate change), and adding the table to
-- the Realtime publication.

create table public.news_posts (
  id           uuid primary key default gen_random_uuid(),
  title        text not null check (char_length(title) between 1 and 60),
  message      text not null check (char_length(message) between 1 and 140),
  opens        text not null check (opens in ('buddy_calendar', 'games', 'boards', 'desk_finds', 'common_room', 'keep_the_desk_lit',
                                              'thank_you_board', 'buddybook', 'my_desk', 'notifications')),
  icon         text not null check (icon ~ '^[a-z0-9-]{1,40}$'),
  starts_at    timestamptz,
  ends_at      timestamptz,
  status       text not null default 'draft' check (status in ('draft', 'published')),
  version      integer not null default 1,
  published_at timestamptz,
  created_by   uuid references public.profiles (id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  check (ends_at is null or starts_at is null or ends_at > starts_at)
);
create index news_posts_recent on public.news_posts (created_at desc);

alter table public.news_posts enable row level security;
revoke all on public.news_posts from anon, authenticated;
grant select on public.news_posts to authenticated;
create policy news_posts_read_live on public.news_posts for select to authenticated
  using (public.is_verified_member() and status = 'published'
         and coalesce(starts_at, published_at) <= now() and (ends_at is null or ends_at > now()));

create or replace function public.news_state(p_status text, p_published timestamptz, p_starts timestamptz, p_ends timestamptz) returns text
language sql stable set search_path = public as $$
  select case
    when p_status <> 'published' then 'draft'
    when p_ends is not null and p_ends <= now() then 'ended'
    when coalesce(p_starts, p_published) > now() then 'scheduled'
    else 'live' end;
$$;

create or replace function public.staff_news_row(p public.news_posts) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object('id', p.id, 'title', p.title, 'message', p.message, 'opens', p.opens, 'icon', p.icon,
    'starts_at', p.starts_at, 'ends_at', p.ends_at, 'status', p.status, 'version', p.version, 'published_at', p.published_at,
    'updated_at', p.updated_at, 'state', public.news_state(p.status, p.published_at, p.starts_at, p.ends_at));
$$;

create or replace function public.staff_news_list() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('posts', coalesce((select jsonb_agg(public.staff_news_row(p) order by p.created_at desc)
    from (select * from public.news_posts order by created_at desc limit 200) p), '[]'::jsonb));
$$;

create or replace function public.staff_news_history(p_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('history', coalesce((select jsonb_agg(jsonb_build_object(
      'at', a.created_at, 'actor', ap.username, 'action', a.action, 'reason', a.reason, 'details', a.details) order by a.created_at desc)
    from (select * from public.staff_actions where action like 'news\_%' and details->>'id' = p_id::text order by created_at desc limit 40) a
    left join public.profiles ap on ap.id = a.actor), '[]'::jsonb));
$$;

create or replace function public.staff_news_last(p_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('actor', ap.username, 'at', a.created_at, 'reason', a.reason)
    from public.staff_actions a left join public.profiles ap on ap.id = a.actor
   where a.action like 'news\_%' and a.details->>'id' = p_id::text order by a.created_at desc limit 1;
$$;

-- Create (p_id null) or edit a post. p_publish true also publishes it (a draft becomes published; an already published post stays so).
-- p_expected_version is required when editing.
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
  if char_length(v_title) not between 1 and 60 or char_length(v_msg) not between 1 and 140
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
    insert into public.staff_actions (actor, action, reason, details)
    values (p_actor, case when p_publish then 'news_publish' else 'news_create' end, v_reason,
            jsonb_build_object('id', cur.id, 'title', v_title, 'after', jsonb_build_object('title', v_title, 'message', v_msg, 'opens', v_opens, 'icon', v_icon,
                               'starts_at', v_starts, 'ends_at', v_ends, 'status', v_status)));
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
  insert into public.staff_actions (actor, action, reason, details)
  values (p_actor, v_action, v_reason, jsonb_build_object('id', p_id, 'title', v_title, 'before', v_before, 'after', v_after));
  return jsonb_build_object('status', 'ok', 'id', p_id);
end;
$$;

-- Live: ends now. Scheduled: goes back to a draft. Drafts and ended posts can't be withdrawn.
create or replace function public.staff_news_withdraw(p_actor uuid, p_id uuid, p_expected_version integer, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  cur public.news_posts;
  v_state text;
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 200 then return jsonb_build_object('status', 'bad_reason'); end if;
  select * into cur from public.news_posts where id = p_id for update;
  if not found then return jsonb_build_object('status', 'gone'); end if;
  if p_expected_version is null or cur.version <> p_expected_version then
    return jsonb_build_object('status', 'conflict', 'current', public.staff_news_row(cur), 'last', public.staff_news_last(p_id));
  end if;
  v_state := public.news_state(cur.status, cur.published_at, cur.starts_at, cur.ends_at);
  if v_state = 'live' then
    update public.news_posts set ends_at = now(), version = version + 1, updated_at = now() where id = p_id;
    insert into public.staff_actions (actor, action, reason, details)
    values (p_actor, 'news_end', v_reason, jsonb_build_object('id', p_id, 'title', cur.title, 'before', jsonb_build_object('state', 'live'), 'after', jsonb_build_object('state', 'ended')));
  elsif v_state = 'scheduled' then
    update public.news_posts set status = 'draft', published_at = null, version = version + 1, updated_at = now() where id = p_id;
    insert into public.staff_actions (actor, action, reason, details)
    values (p_actor, 'news_unschedule', v_reason, jsonb_build_object('id', p_id, 'title', cur.title, 'before', jsonb_build_object('state', 'scheduled'), 'after', jsonb_build_object('state', 'draft')));
  else
    return jsonb_build_object('status', 'not_live');
  end if;
  return jsonb_build_object('status', 'ok');
end;
$$;

revoke all on function public.news_state(text, timestamptz, timestamptz, timestamptz), public.staff_news_row(public.news_posts), public.staff_news_list(),
  public.staff_news_history(uuid), public.staff_news_last(uuid), public.staff_news_save(uuid, uuid, jsonb, integer, boolean, text),
  public.staff_news_withdraw(uuid, uuid, integer, text) from public, anon, authenticated;
grant execute on function public.news_state(text, timestamptz, timestamptz, timestamptz), public.staff_news_row(public.news_posts), public.staff_news_list(),
  public.staff_news_history(uuid), public.staff_news_last(uuid), public.staff_news_save(uuid, uuid, jsonb, integer, boolean, text),
  public.staff_news_withdraw(uuid, uuid, integer, text) to service_role;

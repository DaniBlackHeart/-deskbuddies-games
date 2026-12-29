-- What's new: longer messages. The composer allowed 140 characters, too short for a real update.
-- New limit: 1 to 1000 characters (title stays 1 to 60). Line breaks are kept and shown as paragraphs.
-- Only the length rule changes: the table check and staff_news_save. Existing posts are untouched.

alter table public.news_posts drop constraint if exists news_posts_message_check;
alter table public.news_posts add constraint news_posts_message_check check (char_length(message) between 1 and 1000);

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


-- 0075_admin_side_quest_pool: Admin-only editing of the Side Quest pool. Design: "Debbie | Admin and back-end views", Side Quests notes.
-- Dani, 2 Dec: config is Admin-only. Reward values (side_quest_spin, side_quest_done) are already edited in Economy settings.
--
--  * staff_quests_list(): every quest with COUNTS ONLY (how many members were dealt it, how many finished it). Never who.
--  * staff_quest_update(actor, key, new, expected, reason): edit the wording, theme, who it suits, the awkward-to-photograph flag,
--    or retire / restore it. "expected" is the set of values the person saw; if any differ, nothing is written and the reply carries the
--    current values (the same check as 0073). Retiring stops it being dealt; nobody loses a stamp, a past quest or an archive entry.
--    The last active quest cannot be retired (the wheel would have nothing to deal).
--  * staff_quest_add(actor, new, reason): a new quest (a "year two" addition). The key is made from the name. No delete exists.
-- Limits: name 1 to 60, what to do 1 to 400, easier version 1 to 200, theme 1 to 30 characters. Every change needs a reason (3 to 200).
-- Every change is recorded in staff_actions with before and after (only the fields that changed). Quest wording is staff-written,
-- never member text, so it is safe to keep. A quest already locked this week keeps being that member's quest.

create or replace function public.staff_quests_list() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'quests', coalesce((select jsonb_agg(jsonb_build_object(
        'key', q.key, 'name', q.name, 'what_to_do', q.what_to_do, 'theme', q.theme, 'easier', q.easier, 'social', q.social,
        'photo_awkward', q.photo_awkward, 'sort', q.sort, 'is_active', (q.is_active and q.retired_at is null),
        'year_added', q.year_added, 'retired_at', q.retired_at,
        'dealt', (select count(*) from public.side_quest_weeks w where w.quest_key = q.key),
        'done',  (select count(*) from public.side_quest_done d where d.quest_key = q.key)
      ) order by q.sort, q.key) from public.side_quests q), '[]'::jsonb),
    'themes', coalesce((select jsonb_agg(t order by t) from (select distinct theme t from public.side_quests) x), '[]'::jsonb));
$$;

create or replace function public.staff_quest_update(p_actor uuid, p_key text, p_new jsonb, p_expected jsonb, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  q public.side_quests;
  f text;
  v_cur jsonb;
  v_before jsonb := '{}'::jsonb;
  v_after jsonb := '{}'::jsonb;
  v_name text; v_what text; v_theme text; v_easier text; v_social text; v_awk boolean; v_act boolean;
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 200 then return jsonb_build_object('status', 'bad_reason'); end if;
  if p_new is null or p_expected is null or jsonb_typeof(p_new) <> 'object' or jsonb_typeof(p_expected) <> 'object' then
    return jsonb_build_object('status', 'bad_input');
  end if;
  foreach f in array array['name', 'what_to_do', 'theme', 'easier', 'social', 'photo_awkward', 'is_active'] loop
    if not (p_new ? f and p_expected ? f) then return jsonb_build_object('status', 'bad_input'); end if;
  end loop;

  if jsonb_typeof(p_new->'name') <> 'string' or jsonb_typeof(p_new->'what_to_do') <> 'string' or jsonb_typeof(p_new->'theme') <> 'string'
     or jsonb_typeof(p_new->'easier') <> 'string' or jsonb_typeof(p_new->'social') <> 'string'
     or jsonb_typeof(p_new->'photo_awkward') <> 'boolean' or jsonb_typeof(p_new->'is_active') <> 'boolean' then
    return jsonb_build_object('status', 'bad_input');
  end if;
  v_name := btrim(p_new->>'name'); v_what := btrim(p_new->>'what_to_do'); v_theme := btrim(p_new->>'theme');
  v_easier := btrim(p_new->>'easier'); v_social := p_new->>'social';
  v_awk := (p_new->>'photo_awkward')::boolean; v_act := (p_new->>'is_active')::boolean;
  if char_length(v_name) not between 1 and 60 or char_length(v_what) not between 1 and 400 or char_length(v_theme) not between 1 and 30
     or char_length(v_easier) not between 1 and 200 or v_social not in ('solo', 'either', 'people') then
    return jsonb_build_object('status', 'bad_input');
  end if;

  select * into q from public.side_quests where key = p_key for update;
  if not found then return jsonb_build_object('status', 'gone'); end if;

  v_cur := jsonb_build_object('name', q.name, 'what_to_do', q.what_to_do, 'theme', q.theme, 'easier', q.easier, 'social', q.social,
                              'photo_awkward', q.photo_awkward, 'is_active', (q.is_active and q.retired_at is null));
  if v_cur is distinct from jsonb_build_object('name', p_expected->'name', 'what_to_do', p_expected->'what_to_do', 'theme', p_expected->'theme',
        'easier', p_expected->'easier', 'social', p_expected->'social', 'photo_awkward', p_expected->'photo_awkward', 'is_active', p_expected->'is_active') then
    return jsonb_build_object('status', 'conflict', 'current', v_cur, 'last', public.staff_economy_last('quest_edit', 'key', p_key));
  end if;

  -- only the fields that change go in the record
  foreach f in array array['name', 'what_to_do', 'theme', 'easier', 'social', 'photo_awkward', 'is_active'] loop
    if v_cur->f is distinct from (case f when 'name' then to_jsonb(v_name) when 'what_to_do' then to_jsonb(v_what) when 'theme' then to_jsonb(v_theme)
         when 'easier' then to_jsonb(v_easier) when 'social' then to_jsonb(v_social) when 'photo_awkward' then to_jsonb(v_awk) else to_jsonb(v_act) end) then
      v_before := v_before || jsonb_build_object(f, v_cur->f);
      v_after := v_after || jsonb_build_object(f, case f when 'name' then to_jsonb(v_name) when 'what_to_do' then to_jsonb(v_what) when 'theme' then to_jsonb(v_theme)
         when 'easier' then to_jsonb(v_easier) when 'social' then to_jsonb(v_social) when 'photo_awkward' then to_jsonb(v_awk) else to_jsonb(v_act) end);
    end if;
  end loop;
  if v_after = '{}'::jsonb then return jsonb_build_object('status', 'same'); end if;

  if (v_cur->>'is_active')::boolean and not v_act
     and not exists (select 1 from public.side_quests where key <> p_key and is_active and retired_at is null) then
    return jsonb_build_object('status', 'last_active');
  end if;

  update public.side_quests
     set name = v_name, what_to_do = v_what, theme = v_theme, easier = v_easier, social = v_social, photo_awkward = v_awk,
         is_active = v_act, retired_at = case when v_act then null else coalesce(retired_at, now()) end
   where key = p_key;

  insert into public.staff_actions (actor, action, reason, details)
  values (p_actor, 'quest_edit', v_reason, jsonb_build_object('key', p_key, 'name', v_name, 'before', v_before, 'after', v_after));
  return jsonb_build_object('status', 'ok');
end;
$$;

create or replace function public.staff_quest_add(p_actor uuid, p_new jsonb, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  f text;
  v_name text; v_what text; v_theme text; v_easier text; v_social text; v_awk boolean; v_year integer;
  v_key text;
  v_sort integer;
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 200 then return jsonb_build_object('status', 'bad_reason'); end if;
  if p_new is null or jsonb_typeof(p_new) <> 'object' then return jsonb_build_object('status', 'bad_input'); end if;
  foreach f in array array['name', 'what_to_do', 'theme', 'easier', 'social', 'photo_awkward'] loop
    if not (p_new ? f) then return jsonb_build_object('status', 'bad_input'); end if;
  end loop;
  if jsonb_typeof(p_new->'name') <> 'string' or jsonb_typeof(p_new->'what_to_do') <> 'string' or jsonb_typeof(p_new->'theme') <> 'string'
     or jsonb_typeof(p_new->'easier') <> 'string' or jsonb_typeof(p_new->'social') <> 'string' or jsonb_typeof(p_new->'photo_awkward') <> 'boolean' then
    return jsonb_build_object('status', 'bad_input');
  end if;
  v_name := btrim(p_new->>'name'); v_what := btrim(p_new->>'what_to_do'); v_theme := btrim(p_new->>'theme');
  v_easier := btrim(p_new->>'easier'); v_social := p_new->>'social'; v_awk := (p_new->>'photo_awkward')::boolean;
  v_year := coalesce(nullif(p_new->>'year_added', '')::integer, extract(year from public.community_today())::integer);
  if char_length(v_name) not between 1 and 60 or char_length(v_what) not between 1 and 400 or char_length(v_theme) not between 1 and 30
     or char_length(v_easier) not between 1 and 200 or v_social not in ('solo', 'either', 'people') or v_year not between 2026 and 2100 then
    return jsonb_build_object('status', 'bad_input');
  end if;

  v_key := 'sq_' || left(trim(both '_' from regexp_replace(lower(v_name), '[^a-z0-9]+', '_', 'g')), 50);
  if v_key = 'sq_' then return jsonb_build_object('status', 'bad_input'); end if;
  perform pg_advisory_xact_lock(hashtext('side_quests:add'));
  if exists (select 1 from public.side_quests where key = v_key) then return jsonb_build_object('status', 'exists'); end if;

  select coalesce(max(sort), 0) + 1 into v_sort from public.side_quests;
  insert into public.side_quests (key, name, what_to_do, theme, easier, social, photo_awkward, sort, year_added)
  values (v_key, v_name, v_what, v_theme, v_easier, v_social, v_awk, v_sort, v_year);

  insert into public.staff_actions (actor, action, reason, details)
  values (p_actor, 'quest_add', v_reason, jsonb_build_object('key', v_key, 'name', v_name, 'theme', v_theme, 'year', v_year));
  return jsonb_build_object('status', 'ok', 'key', v_key);
end;
$$;

revoke all on function public.staff_quests_list(), public.staff_quest_update(uuid, text, jsonb, jsonb, text), public.staff_quest_add(uuid, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.staff_quests_list(), public.staff_quest_update(uuid, text, jsonb, jsonb, text), public.staff_quest_add(uuid, jsonb, text)
  to service_role;

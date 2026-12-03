-- Admin "Trophies" page (design: Debbie | Admin and back-end views, Trophies, starting with Beta Tester). Admins only.
-- Builds on 0107 (trophy_defs, member_trophies, grant_trophy, revoke_trophy). New here:
--   * pending_trophies: a grant for a Discord ID that has not signed in to Debbie yet. It waits against the ID and is attached
--     automatically the moment that person's profile is created (trigger below). One per ID, trophy and round.
--   * staff_trophy_overview(key): counts for the page (granted, waiting for sign-in, rounds).
--   * staff_trophy_resolve(key, round, entries): what WOULD happen to each pasted line (nothing is written). The Edge Function then asks Discord
--     whether an ID with no account is in the server.
--   * staff_trophy_apply(actor, key, round, reason, items): the batch grant. One record per member and round (the database refuses a repeat).
--   * staff_trophy_member_grants / staff_trophy_revoke: look up one person's grants and take a wrong one back. Revoking keeps the history:
--     the grant entry and the take-back entry both stay in the Admin log.
-- Founding Member is NOT grantable here (it comes from a Foundie claim). The round label and the reason are admin-only and never reach members.
-- Every grant and take-back needs a reason (3 to 200) and is recorded in staff_actions.

create table public.pending_trophies (
  id          uuid primary key default gen_random_uuid(),
  discord_id  text not null check (discord_id ~ '^[0-9]{15,25}$'),
  trophy_key  text not null references public.trophy_defs (key),
  instance    text not null check (char_length(instance) between 1 and 60),
  granted_by  uuid references public.profiles (id) on delete set null,
  granted_at  timestamptz not null default now(),
  unique (discord_id, trophy_key, instance)
);
alter table public.pending_trophies enable row level security;
revoke all on public.pending_trophies from anon, authenticated;

-- When a profile is created for a Discord ID that has waiting grants, attach them (and clear the waiting rows).
create or replace function public.attach_pending_trophies() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.member_trophies (user_id, trophy_key, instance, granted_by)
  select new.id, p.trophy_key, p.instance, p.granted_by from public.pending_trophies p where p.discord_id = new.discord_id
  on conflict (user_id, trophy_key, instance) do nothing;
  delete from public.pending_trophies where discord_id = new.discord_id;
  return new;
end;
$$;
drop trigger if exists profiles_attach_pending_trophies on public.profiles;
create trigger profiles_attach_pending_trophies after insert on public.profiles
  for each row execute function public.attach_pending_trophies();

create or replace function public.staff_trophy_overview(p_key text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'trophies', coalesce((select jsonb_agg(jsonb_build_object('key', d.key, 'name', d.name, 'label_fmt', d.label_fmt) order by d.sort)
                            from public.trophy_defs d where d.is_live and d.key <> 'founding_member'), '[]'::jsonb),
    'granted', (select count(*) from public.member_trophies where trophy_key = p_key),
    'waiting', (select count(*) from public.pending_trophies where trophy_key = p_key),
    'rounds', (select count(distinct instance) from (select instance from public.member_trophies where trophy_key = p_key
                                                     union all select instance from public.pending_trophies where trophy_key = p_key) x));
$$;

create or replace function public.staff_trophy_resolve(p_key text, p_instance text, p_entries text[]) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  e text; i integer := 0;
  v_out jsonb := '[]'::jsonb;
  v_n integer; u public.profiles; v_status text;
begin
  foreach e in array coalesce(p_entries, '{}') loop
    i := i + 1;
    u := null;
    if e ~ '^[0-9]{15,25}$' then
      select * into u from public.profiles where discord_id = e;
      if not found then
        v_status := case when exists (select 1 from public.pending_trophies where discord_id = e and trophy_key = p_key and instance = p_instance)
                         then 'already_held' else 'no_account' end;
        v_out := v_out || jsonb_build_object('entry', e, 'kind', 'discord', 'status', v_status, 'discord_id', e);
        continue;
      end if;
    else
      select count(*) into v_n from public.profiles where lower(username) = lower(e);
      if v_n = 0 then v_out := v_out || jsonb_build_object('entry', e, 'kind', 'name', 'status', 'not_found'); continue; end if;
      if v_n > 1 then v_out := v_out || jsonb_build_object('entry', e, 'kind', 'name', 'status', 'ambiguous'); continue; end if;
      select * into u from public.profiles where lower(username) = lower(e);
    end if;
    v_status := case when exists (select 1 from public.member_trophies where user_id = u.id and trophy_key = p_key and instance = p_instance)
                     then 'already' else 'will_grant' end;
    v_out := v_out || jsonb_build_object('entry', e, 'kind', case when e ~ '^[0-9]{15,25}$' then 'discord' else 'name' end,
                                         'status', v_status, 'user_id', u.id, 'name', u.username);
  end loop;
  return v_out;
end;
$$;

create or replace function public.staff_trophy_apply(p_actor uuid, p_key text, p_instance text, p_reason text, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_inst text := btrim(coalesce(p_instance, ''));
  it jsonb; r text;
  v_granted integer := 0; v_held integer := 0; v_skipped integer := 0;
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 200 then return jsonb_build_object('status', 'bad_reason'); end if;
  if char_length(v_inst) not between 1 and 60 then return jsonb_build_object('status', 'bad_round'); end if;
  if p_key = 'founding_member' or not exists (select 1 from public.trophy_defs where key = p_key and is_live) then return jsonb_build_object('status', 'bad_trophy'); end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 50 then return jsonb_build_object('status', 'bad_input'); end if;

  for it in select * from jsonb_array_elements(p_items) loop
    if it ? 'user_id' then
      r := public.grant_trophy((it->>'user_id')::uuid, p_key, v_inst, p_actor);
      if r = 'ok' then v_granted := v_granted + 1; else v_skipped := v_skipped + 1; end if;
    elsif it ? 'discord_id' and (it->>'discord_id') ~ '^[0-9]{15,25}$' then
      if exists (select 1 from public.profiles where discord_id = it->>'discord_id') then v_skipped := v_skipped + 1; continue; end if;
      insert into public.pending_trophies (discord_id, trophy_key, instance, granted_by) values (it->>'discord_id', p_key, v_inst, p_actor)
      on conflict (discord_id, trophy_key, instance) do nothing;
      if found then v_held := v_held + 1; else v_skipped := v_skipped + 1; end if;
    else
      v_skipped := v_skipped + 1;
    end if;
  end loop;

  insert into public.staff_actions (actor, action, reason, details)
  values (p_actor, 'trophy_grant', v_reason, jsonb_build_object('trophy', p_key, 'round', v_inst, 'granted', v_granted, 'held', v_held, 'skipped', v_skipped));
  return jsonb_build_object('status', 'ok', 'granted', v_granted, 'held', v_held, 'skipped', v_skipped);
end;
$$;

create or replace function public.staff_trophy_member_grants(p_user uuid, p_discord text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  u public.profiles;
  v_disc text := nullif(btrim(coalesce(p_discord, '')), '');
begin
  if p_user is not null then select * into u from public.profiles where id = p_user; end if;
  if u.id is null and v_disc is not null then select * into u from public.profiles where discord_id = v_disc; end if;
  if u.id is not null then
    return jsonb_build_object('name', u.username, 'user_id', u.id, 'discord_id', null,
      'grants', coalesce((select jsonb_agg(jsonb_build_object('key', m.trophy_key, 'trophy', d.name, 'round', m.instance, 'at', m.granted_at, 'waiting', false)
                                           order by m.granted_at desc)
                            from public.member_trophies m join public.trophy_defs d on d.key = m.trophy_key where m.user_id = u.id), '[]'::jsonb));
  end if;
  if v_disc is null or v_disc !~ '^[0-9]{15,25}$' then return jsonb_build_object('status', 'none'); end if;
  return jsonb_build_object('name', null, 'user_id', null, 'discord_id', v_disc,
    'grants', coalesce((select jsonb_agg(jsonb_build_object('key', pt.trophy_key, 'trophy', d.name, 'round', pt.instance, 'at', pt.granted_at, 'waiting', true)
                                         order by pt.granted_at desc)
                          from public.pending_trophies pt join public.trophy_defs d on d.key = pt.trophy_key where pt.discord_id = v_disc), '[]'::jsonb));
end;
$$;

create or replace function public.staff_trophy_revoke(p_actor uuid, p_user uuid, p_discord text, p_key text, p_instance text, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  r text;
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 200 then return jsonb_build_object('status', 'bad_reason'); end if;
  if p_user is not null then
    r := public.revoke_trophy(p_user, p_key, p_instance);
    if r <> 'ok' then return jsonb_build_object('status', 'missing'); end if;
  elsif p_discord is not null and p_discord ~ '^[0-9]{15,25}$' then
    delete from public.pending_trophies where discord_id = p_discord and trophy_key = p_key and instance = p_instance;
    if not found then return jsonb_build_object('status', 'missing'); end if;
  else
    return jsonb_build_object('status', 'missing');
  end if;
  insert into public.staff_actions (actor, action, target, reason, details)
  values (p_actor, 'trophy_revoke', p_user, v_reason, jsonb_build_object('trophy', p_key, 'round', p_instance, 'waiting', p_user is null));
  return jsonb_build_object('status', 'ok');
end;
$$;

revoke all on function public.attach_pending_trophies(), public.staff_trophy_overview(text), public.staff_trophy_resolve(text, text, text[]),
  public.staff_trophy_apply(uuid, text, text, text, jsonb), public.staff_trophy_member_grants(uuid, text),
  public.staff_trophy_revoke(uuid, uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.staff_trophy_overview(text), public.staff_trophy_resolve(text, text, text[]),
  public.staff_trophy_apply(uuid, text, text, text, jsonb), public.staff_trophy_member_grants(uuid, text),
  public.staff_trophy_revoke(uuid, uuid, text, text, text, text) to service_role;

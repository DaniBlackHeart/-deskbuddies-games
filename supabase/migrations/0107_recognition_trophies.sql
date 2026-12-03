-- 0107: Recognition trophies on the Brag Shelf (design canvas "Brag Shelf trophies", placeholder art v0).
-- A new kind of shelf item, 'trophy', beside Keepsakes and Desk Buddies. Per the trophy catalogue draft (PROPOSAL, not reviewed by Rika):
--   * One trophy per role and one shelf slot, however often it was earned. Each time (a term, a session, an event) is its own
--     grant record with an instance label; the count is the number of records, worked out here, never sent by the browser.
--   * Count steps (provisional 1 / 3 / 10, config per trophy) add spark marks above the cup. The count is always written as text too.
--   * Granted by an admin only (Chaos and Kai). There is no member-facing way to grant: grant_trophy / revoke_trophy are service_role
--     only, for now run from the SQL editor. An admin screen is a later job. A member cannot write their own rows.
--   * A correction (revoke) lowers the count; if the last record goes, the trophy is no longer owned and its shelf spot stops showing
--     (the placement row is kept, as for any item no longer owned).
--   * Lines are generic and contain no member content. Instance labels are admin-only and never returned to anyone.
--   * Placing a trophy earns and costs nothing. Founding Member's rules (first 100, invites, check-in claim) are NOT built here:
--     it is a plain one-off trophy an admin grants.
-- Needs 0105 and 0106 first.

create table public.trophy_defs (
  key        text primary key check (key ~ '^[a-z0-9_]{1,40}$'),
  name       text not null,
  line       text not null,                 -- one plain generic line shown under the name
  label_fmt  text,                          -- count label; {n} becomes the count. null = no label
  steps      integer[] not null default '{1,3,10}',  -- counts where a spark is added; '{}' = no steps
  sort       integer not null default 0,
  is_live    boolean not null default true
);
alter table public.trophy_defs enable row level security;
revoke all on public.trophy_defs from anon, authenticated;

insert into public.trophy_defs (key, name, line, label_fmt, steps, sort) values
  ('career_guest_speaker', 'Career Series Guest Speaker', 'Spoke at a Career Series session', '{n} times', '{1,3,10}', 1),
  ('career_host', 'Career Series Host', 'Hosted a Career Series session', '{n} times', '{1,3,10}', 2),
  ('career_facilitator', 'Career Series Facilitator', 'Facilitated a Career Series session', '{n} times', '{1,3,10}', 3),
  ('mod_term', 'Mod Term', 'Served as a mod', 'Term {n}', '{1,3,10}', 4),
  ('event_organizer', 'Event Organizer', 'Organized a community event', '{n} events', '{1,3,10}', 5),
  ('club_president', 'Club President', 'Served as a club president', 'Term {n}', '{1,3,10}', 6),
  ('beta_tester', 'Beta Tester', 'Took part in Debbie’s beta', '{n} rounds', '{1,3,10}', 7),
  ('debbie_builder', 'Debbie Builder', 'Helped build Debbie', '{n} contributions', '{1,3,10}', 8),
  ('good_catch', 'Good Catch', 'Reported a bug that got fixed', '{n} catches', '{1,3,10}', 9),
  ('welcome_committee', 'Welcome Committee', 'Helped new members feel welcome', '{n} times', '{1,3,10}', 10),
  ('contest_winner', 'Contest and Collab Winner', 'Won a community contest', null, '{}', 11),
  ('tournament_champion', 'Tournament Champion', 'Won a tournament', '{n} times', '{1,3,10}', 12),
  ('tournament_runner_up', 'Tournament Runner-up', 'Placed second in a tournament', '{n} times', '{1,3,10}', 13),
  ('tournament_third', 'Tournament Third', 'Placed third in a tournament', '{n} times', '{1,3,10}', 14),
  ('server_anniversary', 'Server Anniversary', 'Here on a DeskBuddies anniversary', 'Year {n}', '{1,3,10}', 15),
  ('flagship_event', 'Flagship Event', 'Took part in a flagship event', null, '{}', 16),
  ('founding_member', 'Founding Member', 'Limited edition', 'Limited edition', '{}', 17);

create table public.member_trophies (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  trophy_key  text not null references public.trophy_defs (key),
  instance    text not null check (char_length(instance) between 1 and 60),  -- admin-only: "Nov 2026", "Term 3", a contest name
  granted_by  uuid references public.profiles (id) on delete set null,
  granted_at  timestamptz not null default now(),
  unique (user_id, trophy_key, instance)
);
create index member_trophies_user_idx on public.member_trophies (user_id);
alter table public.member_trophies enable row level security;
revoke all on public.member_trophies from anon, authenticated;

-- Admin grant: one record per instance. A repeat of the same instance is refused, so a double submit never counts twice.
create function public.grant_trophy(p_user uuid, p_key text, p_instance text, p_by uuid default null)
returns text
language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtext('shelf:' || p_user::text));
  if not exists (select 1 from public.trophy_defs where key = p_key and is_live) then return 'unknown'; end if;
  insert into public.member_trophies (user_id, trophy_key, instance, granted_by)
  values (p_user, p_key, p_instance, p_by)
  on conflict (user_id, trophy_key, instance) do nothing;
  if not found then return 'duplicate'; end if;
  return 'ok';
end;
$$;

-- Correction of a wrong grant. The count and step drop with it; nothing else is touched.
create function public.revoke_trophy(p_user uuid, p_key text, p_instance text)
returns text
language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtext('shelf:' || p_user::text));
  delete from public.member_trophies where user_id = p_user and trophy_key = p_key and instance = p_instance;
  if not found then return 'missing'; end if;
  return 'ok';
end;
$$;

-- shelf_owned gains count/step/label/line (trophies only). Recreated because the return columns change.
drop function public.shelf_owned(uuid);
create function public.shelf_owned(p_user uuid)
returns table (kind text, key text, name text, tier text, earned_at timestamptz, count integer, step integer, label text, line text)
language sql stable security definer set search_path = public as $$
  select 'keepsake'::text, c.key, c.name, top.tier, top.earned_at, null::integer, null::integer, null::text, null::text
    from public.keepsake_cards c
    cross join lateral (
      select s.tier, e.earned_at
        from public.keepsake_earned e
        join public.keepsake_steps s on s.step_key = e.step_key
       where e.user_id = p_user and s.card_key = c.key
       order by s.threshold desc limit 1
    ) top
   where c.is_live
  union all
  select 'buddy'::text, b.key, b.name, null::text, i.granted_at, null::integer, null::integer, null::text, null::text
    from public.buddy_defs b
    join public.member_items i on i.user_id = p_user and i.item_key = 'companion:' || b.key
  union all
  select 'trophy'::text, d.key, d.name, null::text, g.first_at, g.n,
         (select count(*)::int from unnest(d.steps) st where st <= g.n),
         case when d.label_fmt is null then null else replace(d.label_fmt, '{n}', g.n::text) end,
         d.line
    from public.trophy_defs d
    cross join lateral (
      select count(*)::int as n, min(m.granted_at) as first_at
        from public.member_trophies m where m.user_id = p_user and m.trophy_key = d.key
    ) g
   where d.is_live and g.n > 0;
$$;

alter table public.shelf_placements drop constraint shelf_placements_item_kind_check;
alter table public.shelf_placements add constraint shelf_placements_item_kind_check check (item_kind in ('keepsake', 'buddy', 'trophy'));

create or replace function public.shelf_place(p_user uuid, p_kind text, p_key text, p_slot integer)
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_hidden boolean := false;
begin
  perform pg_advisory_xact_lock(hashtext('shelf:' || p_user::text));
  if p_kind not in ('keepsake', 'buddy', 'trophy') then return 'bad_kind'; end if;
  if p_slot is null or p_slot < 1 or p_slot > public.shelf_slot_count(p_user) then return 'bad_slot'; end if;
  if not exists (select 1 from public.shelf_owned(p_user) o where o.kind = p_kind and o.key = p_key) then return 'not_owned'; end if;

  select hidden into v_hidden from public.shelf_placements where user_id = p_user and item_kind = p_kind and item_key = p_key;
  delete from public.shelf_placements where user_id = p_user and item_kind = p_kind and item_key = p_key;
  delete from public.shelf_placements where user_id = p_user and slot = p_slot;
  insert into public.shelf_placements (user_id, slot, item_kind, item_key, hidden)
  values (p_user, p_slot, p_kind, p_key, coalesce(v_hidden, false));
  return 'ok';
end;
$$;

-- Trophy fields (step, label, line) go to visitors too, because the shelf tile shows them. The count itself and the
-- instance labels are owner-only; instance labels are never returned at all.
create or replace function public.shelf_state(p_user uuid, p_owner boolean)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_slots integer := public.shelf_slot_count(p_user);
  v_items jsonb;
  v_owned jsonb;
begin
  select coalesce(jsonb_agg(
           jsonb_strip_nulls(jsonb_build_object('slot', p.slot, 'kind', p.item_kind, 'key', p.item_key, 'name', o.name, 'tier', o.tier,
             'step', o.step, 'label', o.label, 'line', o.line))
           || case when p_owner
                   then jsonb_strip_nulls(jsonb_build_object('hidden', p.hidden, 'count', o.count,
                          'threshold', (select s.threshold from public.keepsake_steps s where s.card_key = o.key and s.tier = o.tier)))
                   else '{}'::jsonb end
           order by p.slot), '[]'::jsonb)
    into v_items
    from public.shelf_placements p
    join public.shelf_owned(p_user) o on o.kind = p.item_kind and o.key = p.item_key
   where p.user_id = p_user and p.slot <= v_slots and (p_owner or not p.hidden);

  if p_owner then
    select coalesce(jsonb_agg(
             jsonb_strip_nulls(jsonb_build_object('kind', o.kind, 'key', o.key, 'name', o.name, 'tier', o.tier, 'earned_at', o.earned_at,
               'step', o.step, 'label', o.label, 'line', o.line, 'count', o.count,
               'threshold', (select s.threshold from public.keepsake_steps s where s.card_key = o.key and s.tier = o.tier)))
             order by o.kind desc, o.earned_at), '[]'::jsonb)
      into v_owned from public.shelf_owned(p_user) o;
    return jsonb_build_object('slots', v_slots, 'items', v_items, 'owned', v_owned);
  end if;
  return jsonb_build_object('slots', v_slots, 'items', v_items);
end;
$$;

revoke all on function public.shelf_owned(uuid), public.grant_trophy(uuid, text, text, uuid), public.revoke_trophy(uuid, text, text),
  public.shelf_place(uuid, text, text, integer), public.shelf_state(uuid, boolean) from public, anon, authenticated;
grant execute on function public.shelf_owned(uuid), public.grant_trophy(uuid, text, text, uuid), public.revoke_trophy(uuid, text, text),
  public.shelf_place(uuid, text, text, integer), public.shelf_state(uuid, boolean) to service_role;

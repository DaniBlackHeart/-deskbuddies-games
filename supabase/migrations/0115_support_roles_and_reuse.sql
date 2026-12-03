-- Keep the Desk Lit supporters admin page (design: Debbie | Admin and back-end views, Supporters). Builds on 0108.
--   * support_roles: when each member's 30-day supporter role ends. Each confirmed support adds 30 days: if the role is still active the days are
--     added to its end date, otherwise they start from the check. The role itself is still given and removed BY HAND in Discord (role sync is not
--     built); this table only tracks the dates so nothing is forgotten. An Admin records "role removed" once they have removed it.
--   * support_ref_fingerprints: one one-way fingerprint per CHECKED reference ID (HMAC-SHA256 with a secret held only by the Edge Function, so it can't
--     be turned back into the ID). A reference ID already used is refused, and the claim is marked not matched with the reason "Reference ID already used".
--     It only covers claims confirmed after this migration. How long fingerprints are kept is OPEN (Rika and Dani): for now they are kept.
--   * support_claim_set gains an optional fingerprint argument (the old 4-argument version is replaced).
--   * support_overview(): counts for the page (waiting, role active, ending within 3 days) and the roles list. Names only for the Admin page.
-- Nothing here touches XP, deskbits, rank or access, and the role gives no advantage inside Debbie. Every change is logged in staff_actions
-- (never the reference, fingerprint, amount or screenshot).

create table public.support_roles (
  user_id    uuid primary key references public.profiles (id) on delete cascade,
  ends_at    timestamptz not null,
  removed_at timestamptz,
  removed_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.support_roles enable row level security;
revoke all on public.support_roles from anon, authenticated;

create table public.support_ref_fingerprints (
  fingerprint text primary key check (char_length(fingerprint) = 64),
  claim_id    uuid references public.support_claims (id) on delete set null,
  created_at  timestamptz not null default now()
);
alter table public.support_ref_fingerprints enable row level security;
revoke all on public.support_ref_fingerprints from anon, authenticated;

drop function if exists public.support_claim_set(uuid, uuid, text, text);
create function public.support_claim_set(p_id uuid, p_actor uuid, p_outcome text, p_reason text, p_fp text default null)
returns text
language plpgsql security definer set search_path = public as $$
declare
  c public.support_claims;
  r public.support_roles;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_new_end timestamptz;
begin
  if p_outcome not in ('confirm', 'unmatched') then return 'bad_outcome'; end if;
  if p_outcome = 'unmatched' and (v_reason is null or char_length(v_reason) < 3 or char_length(v_reason) > 200) then return 'bad_reason'; end if;
  if p_outcome = 'confirm' and (v_reason is null or char_length(v_reason) < 3) then return 'bad_reason'; end if;
  if v_reason is not null and char_length(v_reason) > 200 then return 'bad_reason'; end if;
  if p_fp is not null and p_fp !~ '^[0-9a-f]{64}$' then return 'bad_outcome'; end if;
  perform pg_advisory_xact_lock(hashtext('support:fingerprints'));
  select * into c from public.support_claims where id = p_id for update;
  if not found then return 'gone'; end if;
  if c.status <> 'waiting' then return 'already'; end if;

  if p_outcome = 'confirm' and p_fp is not null and exists (select 1 from public.support_ref_fingerprints where fingerprint = p_fp) then
    update public.support_claims set status = 'unmatched', checked_by = p_actor, checked_at = now(), check_reason = 'Reference ID already used' where id = p_id;
    insert into public.staff_actions (actor, action, target, reason, details)
    values (p_actor, 'support_unmatched', c.user_id, 'Reference ID already used', jsonb_build_object('claim', p_id, 'reused', true));
    return 'reused';
  end if;

  update public.support_claims
     set status = case when p_outcome = 'confirm' then 'confirmed' else 'unmatched' end,
         checked_by = p_actor, checked_at = now(), check_reason = v_reason
   where id = p_id;

  if p_outcome = 'confirm' then
    insert into public.support_thanks (user_id, on_board) values (c.user_id, c.board_choice = 'named')
    on conflict (user_id) do nothing;
    if p_fp is not null then
      insert into public.support_ref_fingerprints (fingerprint, claim_id) values (p_fp, p_id) on conflict do nothing;
    end if;
    select * into r from public.support_roles where user_id = c.user_id for update;
    v_new_end := (case when found and r.ends_at > now() and r.removed_at is null then r.ends_at else now() end) + interval '30 days';
    insert into public.support_roles (user_id, ends_at) values (c.user_id, v_new_end)
    on conflict (user_id) do update set ends_at = excluded.ends_at, removed_at = null, removed_by = null, updated_at = now();
  end if;

  insert into public.staff_actions (actor, action, target, reason, details)
  values (p_actor, case when p_outcome = 'confirm' then 'support_confirmed' else 'support_unmatched' end, c.user_id, v_reason,
          case when p_outcome = 'confirm' then jsonb_build_object('claim', p_id, 'role_ends', v_new_end) else jsonb_build_object('claim', p_id) end);
  return 'ok';
end;
$$;

create or replace function public.support_overview() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'waiting', (select count(*) from public.support_claims where status = 'waiting'),
    'active', (select count(*) from public.support_roles where ends_at > now() and removed_at is null),
    'ending_soon', (select count(*) from public.support_roles where ends_at > now() and ends_at <= now() + interval '3 days' and removed_at is null),
    'roles', coalesce((select jsonb_agg(jsonb_build_object('user_id', x.user_id, 'member', x.username, 'ends_at', x.ends_at, 'removed_at', x.removed_at)
                                         order by (x.removed_at is not null), x.ends_at)
                         from (select r.*, p.username from public.support_roles r join public.profiles p on p.id = r.user_id
                                order by (r.removed_at is not null), r.ends_at limit 50) x), '[]'::jsonb));
$$;

create or replace function public.support_role_removed(p_actor uuid, p_user uuid, p_reason text) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  r public.support_roles;
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 200 then return 'bad_reason'; end if;
  select * into r from public.support_roles where user_id = p_user for update;
  if not found then return 'gone'; end if;
  if r.removed_at is not null then return 'already'; end if;
  if r.ends_at > now() then return 'not_due'; end if;
  update public.support_roles set removed_at = now(), removed_by = p_actor, updated_at = now() where user_id = p_user;
  insert into public.staff_actions (actor, action, target, reason, details) values (p_actor, 'support_role_removed', p_user, v_reason, '{}'::jsonb);
  return 'ok';
end;
$$;

revoke all on function public.support_claim_set(uuid, uuid, text, text, text), public.support_overview(), public.support_role_removed(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.support_claim_set(uuid, uuid, text, text, text), public.support_overview(), public.support_role_removed(uuid, uuid, text) to service_role;

-- 0108: Keep the Desk Lit, the "I sent my support" flow (design canvas, updates of 24 Nov and 3 Dec 2026).
-- Payment happens OUTSIDE Debbie (GCash QR). Debbie only records that a member says they sent it, so a person on the team can check.
--
-- DEFAULTS CHOSEN BY CLAUDE FOR DANI (all UNAPPROVED, change them before relying on them; Rika has not decided):
--   * Who checks: Admins only (Chaos and Kai), in Admin -> Support checks. Mods cannot see payment details.
--   * Retention: the receipt reference and the screenshot are deleted proof_keep_days (30) days after the check (support_settings).
--   * The page stays CLOSED ("Support isn't open yet") until you run:  update support_settings set claims_open = true;
--   * The 30-day Lamplighter role is NOT automatic: the admin gives it by hand in Discord (role sync is not built or approved).
--   * The optional shoutout note is saved but NOT posted anywhere (the Discord thank-you channel is not decided).
--   * At most 3 claims waiting per member, so the queue cannot be flooded.
-- Rules it follows: the browser never marks anything verified; nothing here touches XP, deskbits, rank or access; the reference,
-- screenshot and note are never in a member-visible log; the screenshot is in a PRIVATE bucket only the service role can read.
-- Confirming a claim is the only thing that adds the member to support_thanks (0096), with their own board choice.

alter table public.support_settings
  add column claims_open     boolean not null default false,
  add column carry_amount    integer check (carry_amount is null or carry_amount >= 0),   -- extra carried into next month's running costs; shown if set
  add column proof_keep_days integer not null default 30 check (proof_keep_days between 1 and 365);
alter table public.support_settings drop constraint support_settings_status_state_check;
alter table public.support_settings add constraint support_settings_status_state_check
  check (status_state in ('empty', 'early', 'growing', 'funded', 'carried', 'shortfall'));

-- Events: "Coming soon", nothing planned, so no goal and no bar (24 Nov / 3 Dec design).
alter table public.support_costs add column coming_soon boolean not null default false;
update public.support_costs set label = 'Community Events/Initiatives', pays_for = 'Coming soon. Nothing is planned yet.', coming_soon = true where key = 'events';

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('support-proofs', 'support-proofs', false, 3145728, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = 3145728, allowed_mime_types = array['image/jpeg'];

create table public.support_claims (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles (id) on delete cascade,
  request_id   uuid not null,
  amount       integer not null check (amount between 1 and 1000000),
  receipt_ref  text check (receipt_ref is null or char_length(receipt_ref) between 3 and 60),   -- cleared after retention
  proof_path   text check (proof_path is null or proof_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$'),   -- cleared after retention
  note         text check (note is null or char_length(note) <= 200),
  board_choice text not null check (board_choice in ('named', 'unnamed')),
  status       text not null default 'waiting' check (status in ('waiting', 'confirmed', 'unmatched')),
  created_at   timestamptz not null default now(),
  checked_by   uuid references public.profiles (id) on delete set null,
  checked_at   timestamptz,
  check_reason text check (check_reason is null or char_length(check_reason) <= 200),
  unique (user_id, request_id)
);
create index support_claims_waiting on public.support_claims (created_at) where status = 'waiting';
create index support_claims_user on public.support_claims (user_id, created_at desc);
alter table public.support_claims enable row level security;
revoke all on public.support_claims from anon, authenticated;

create table public.support_proof_trash (
  path      text primary key,
  queued_at timestamptz not null default now()
);
alter table public.support_proof_trash enable row level security;
revoke all on public.support_proof_trash from anon, authenticated;

-- A member says they sent support. Returns { status } : created | duplicate | not_member | closed | bad_amount | bad_ref | bad_note | bad_board | bad_photo | too_many
create function public.support_claim_create(
  p_user uuid, p_amount integer, p_ref text, p_proof_path text, p_note text, p_board text, p_request uuid
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_ref  text := btrim(coalesce(p_ref, ''));
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform pg_advisory_xact_lock(hashtext('support:' || p_user::text));
  if (select is_member from public.profiles where id = p_user) is distinct from true then return jsonb_build_object('status', 'not_member'); end if;
  if p_request is null then return jsonb_build_object('status', 'bad_amount'); end if;
  if exists (select 1 from public.support_claims where user_id = p_user and request_id = p_request) then
    return jsonb_build_object('status', 'duplicate');
  end if;
  if not coalesce((select claims_open from public.support_settings where id), false) then return jsonb_build_object('status', 'closed'); end if;
  if p_amount is null or p_amount < 1 or p_amount > 1000000 then return jsonb_build_object('status', 'bad_amount'); end if;
  if char_length(v_ref) < 3 or char_length(v_ref) > 60 then return jsonb_build_object('status', 'bad_ref'); end if;
  if v_note is not null and char_length(v_note) > 200 then return jsonb_build_object('status', 'bad_note'); end if;
  if p_board not in ('named', 'unnamed') then return jsonb_build_object('status', 'bad_board'); end if;
  if p_proof_path is null or p_proof_path <> p_user::text || '/' || p_request::text || '.jpg' then return jsonb_build_object('status', 'bad_photo'); end if;
  if (select count(*) from public.support_claims where user_id = p_user and status = 'waiting') >= 3 then return jsonb_build_object('status', 'too_many'); end if;
  insert into public.support_claims (user_id, request_id, amount, receipt_ref, proof_path, note, board_choice)
  values (p_user, p_request, p_amount, v_ref, p_proof_path, v_note, p_board);
  return jsonb_build_object('status', 'created');
end;
$$;

-- The member's own list: amount, date, board choice and status only. Never the reference, screenshot or note.
create function public.support_claims_mine(p_user uuid)
returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'amount', c.amount, 'at', c.created_at, 'board', c.board_choice, 'status', c.status)
           order by (c.status = 'waiting') desc, c.created_at desc), '[]'::jsonb)
    from (select * from public.support_claims where user_id = p_user order by (status = 'waiting') desc, created_at desc limit 200) c;
$$;

-- Admin queue. p_status 'waiting' or 'checked'. Returns everything the checker needs (admin only, enforced by the function).
create function public.support_claims_queue(p_status text)
returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id, 'member', p.username, 'amount', c.amount, 'reference', c.receipt_ref, 'proof_path', c.proof_path, 'note', c.note,
           'board', c.board_choice, 'status', c.status, 'at', c.created_at, 'checked_at', c.checked_at, 'checked_by', cb.username, 'reason', c.check_reason)
           order by case when p_status = 'waiting' then c.created_at end asc, case when p_status <> 'waiting' then c.checked_at end desc), '[]'::jsonb)
    from (select * from public.support_claims
           where case when p_status = 'waiting' then status = 'waiting' else status <> 'waiting' end
           order by case when p_status = 'waiting' then created_at end asc, case when p_status <> 'waiting' then checked_at end desc
           limit 100) c
    join public.profiles p on p.id = c.user_id
    left join public.profiles cb on cb.id = c.checked_by;
$$;

-- Confirm or mark unmatched. Confirming adds the member to support_thanks (their own board choice; an existing choice is left alone).
create function public.support_claim_set(p_id uuid, p_actor uuid, p_outcome text, p_reason text)
returns text
language plpgsql security definer set search_path = public as $$
declare
  c public.support_claims;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if p_outcome not in ('confirm', 'unmatched') then return 'bad_outcome'; end if;
  if p_outcome = 'unmatched' and (v_reason is null or char_length(v_reason) < 3 or char_length(v_reason) > 200) then return 'bad_reason'; end if;
  if v_reason is not null and char_length(v_reason) > 200 then return 'bad_reason'; end if;
  select * into c from public.support_claims where id = p_id for update;
  if not found then return 'gone'; end if;
  if c.status <> 'waiting' then return 'already'; end if;
  update public.support_claims
     set status = case when p_outcome = 'confirm' then 'confirmed' else 'unmatched' end,
         checked_by = p_actor, checked_at = now(), check_reason = v_reason
   where id = p_id;
  if p_outcome = 'confirm' then
    insert into public.support_thanks (user_id, on_board) values (c.user_id, c.board_choice = 'named')
    on conflict (user_id) do nothing;
  end if;
  insert into public.staff_actions (actor, action, target, reason, details)
  values (p_actor, case when p_outcome = 'confirm' then 'support_confirmed' else 'support_unmatched' end, c.user_id, v_reason, jsonb_build_object('claim', p_id));
  return 'ok';
end;
$$;

-- Retention: proof_keep_days after the check, the reference is cleared and the screenshot queued for removal from storage.
create function public.support_claims_purge() returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_days integer;
  n integer;
begin
  select proof_keep_days into v_days from public.support_settings where id;
  insert into public.support_proof_trash (path)
    select proof_path from public.support_claims
     where status <> 'waiting' and proof_path is not null and checked_at < now() - make_interval(days => v_days)
  on conflict do nothing;
  update public.support_claims set proof_path = null, receipt_ref = null
   where status <> 'waiting' and (proof_path is not null or receipt_ref is not null) and checked_at < now() - make_interval(days => v_days);
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function public.support_claim_create(uuid, integer, text, text, text, text, uuid), public.support_claims_mine(uuid),
  public.support_claims_queue(text), public.support_claim_set(uuid, uuid, text, text), public.support_claims_purge()
  from public, anon, authenticated;
grant execute on function public.support_claim_create(uuid, integer, text, text, text, text, uuid), public.support_claims_mine(uuid),
  public.support_claims_queue(text), public.support_claim_set(uuid, uuid, text, text), public.support_claims_purge() to service_role;

create extension if not exists pg_cron;
select cron.unschedule('support-claims-purge') where exists (select 1 from cron.job where jobname = 'support-claims-purge');
select cron.schedule('support-claims-purge', '40 19 * * *', $$select public.support_claims_purge()$$);   -- 03:40 Manila

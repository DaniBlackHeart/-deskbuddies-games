-- 0155: Debbie bot foundation + the staff log mirror (January release, Stages 1 and 2).
--
--   * bot_settings              one locked row. bot_enabled is the global kill switch for the NEW Debbie Discord senders
--                               (starts OFF). alerts_channel_id is where failure alerts go (the debbie-logs channel).
--   * staff_log_mirror_settings one locked row: on/off, the mod and admin log channels, the schedule secret, and mirror_from.
--                               mirror_from is set by the database the moment the mirror is switched on, so history is never
--                               copied: only actions from that moment on.
--   * staff_log_mirror          the outbox. One row per (staff action, channel): posted or not, a 3-minute claim so two runs
--                               never send the same line twice, a try count, and a short error code. Never message text.
--   * staff_actions lock        the log becomes append-only: no delete, no truncate, no edits. The one thing still allowed is the
--                               existing "member removed" clean-up that blanks actor / target (the foreign keys do that).
--
-- What goes where: the admin channel gets every action except the two "viewing" events (they stay in the in-app log).
-- The mod channel gets only the Desk Sticky actions (sticky_*), the same split as staff_log_list / staff_log_page.
--
-- Nothing here is reachable from the browser (RLS on, no policies, privileges revoked).
-- Not applied by this file's author: run it with `supabase db push` after review.

create table public.bot_settings (
  id                boolean primary key default true check (id),
  bot_enabled       boolean not null default false,
  alerts_channel_id text check (alerts_channel_id is null or alerts_channel_id ~ '^[0-9]{5,25}$'),
  updated_at        timestamptz not null default now()
);
insert into public.bot_settings (id) values (true);

create table public.staff_log_mirror_settings (
  id               boolean primary key default true check (id),
  is_enabled       boolean not null default false,
  mod_channel_id   text check (mod_channel_id is null or mod_channel_id ~ '^[0-9]{5,25}$'),
  admin_channel_id text check (admin_channel_id is null or admin_channel_id ~ '^[0-9]{5,25}$'),
  mirror_from      timestamptz,
  cron_secret      text check (cron_secret is null or char_length(cron_secret) >= 24),
  updated_at       timestamptz not null default now()
);
insert into public.staff_log_mirror_settings (id) values (true);

-- Switching the mirror on stamps "from now". Switching it off and on again stamps a new "from now": the gap is not back-filled.
create or replace function public.staff_log_mirror_stamp() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.is_enabled and (tg_op = 'INSERT' or not old.is_enabled) then
    new.mirror_from := now();
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger staff_log_mirror_stamp before insert or update on public.staff_log_mirror_settings
  for each row execute function public.staff_log_mirror_stamp();

create table public.staff_log_mirror (
  action_id   uuid not null references public.staff_actions (id),
  channel_kind text not null check (channel_kind in ('mod', 'admin')),
  message_id  text,
  posted_at   timestamptz,
  claim_until timestamptz,
  attempts    integer not null default 0,
  error_code  text,
  alerted_at  timestamptz,
  created_at  timestamptz not null default now(),
  primary key (action_id, channel_kind)
);
create index staff_log_mirror_unsent on public.staff_log_mirror (created_at) where posted_at is null;

alter table public.bot_settings enable row level security;
alter table public.staff_log_mirror_settings enable row level security;
alter table public.staff_log_mirror enable row level security;
revoke all on public.bot_settings, public.staff_log_mirror_settings, public.staff_log_mirror from anon, authenticated;

-- Queues what is new, then hands out up to p_limit unsent lines (oldest first) and claims them for 3 minutes.
-- Only returns rows while the mirror is on. Only looks at actions from mirror_from on, and never older than a day, so a long
-- pause (kill switch off) cannot flood a channel when it is turned back on.
-- Hidden on purpose: member_record_open and note_read (viewing events, they stay in the in-app log).
create or replace function public.staff_log_mirror_due(p_limit integer default 20)
returns table (m_action_id uuid, m_kind text, m_action text, m_actor text, m_member text, m_details jsonb, m_at timestamptz)
language plpgsql security definer set search_path = public as $$
declare
  v_from timestamptz;
begin
  select s.mirror_from into v_from from public.staff_log_mirror_settings s where s.id and s.is_enabled;
  if v_from is null then return; end if;

  insert into public.staff_log_mirror (action_id, channel_kind)
  select a.id, k.kind
    from public.staff_actions a
    cross join (values ('admin'), ('mod')) as k(kind)
   where a.created_at >= v_from
     and a.created_at > now() - interval '1 day'
     and a.action not in ('member_record_open', 'note_read')
     and (k.kind = 'admin' or a.action like 'sticky\_%')
  on conflict do nothing;

  return query
  with picked as (
    select m.action_id as pid, m.channel_kind as pkind
      from public.staff_log_mirror m join public.staff_actions a on a.id = m.action_id
     where m.posted_at is null and m.attempts < 5
       and (m.claim_until is null or m.claim_until < now())
     order by a.created_at, m.channel_kind
     limit least(greatest(coalesce(p_limit, 20), 1), 50)
       for update of m skip locked
  ), claimed as (
    update public.staff_log_mirror m set claim_until = now() + interval '3 minutes'
      from picked p where m.action_id = p.pid and m.channel_kind = p.pkind
    returning m.action_id as cid, m.channel_kind as ckind
  )
  select a.id, c.ckind, a.action, ap.username, tp.username, a.details, a.created_at
    from claimed c
    join public.staff_actions a on a.id = c.cid
    left join public.profiles ap on ap.id = a.actor
    left join public.profiles tp on tp.id = a.target
   order by a.created_at, c.ckind;
end $$;

revoke all on function public.staff_log_mirror_due(integer) from public, anon, authenticated;
grant execute on function public.staff_log_mirror_due(integer) to service_role;

-- The log can only grow. Updates are refused except the foreign keys clearing actor / target when a member row goes away.
create or replace function public.staff_actions_append_only() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE'
     and new.id = old.id and new.action = old.action and new.reason is not distinct from old.reason
     and new.details = old.details and new.created_at = old.created_at
     and (new.actor is not distinct from old.actor or new.actor is null)
     and (new.target is not distinct from old.target or new.target is null) then
    return new;
  end if;
  raise exception 'staff_actions is append-only';
end $$;
create trigger staff_actions_no_change before update or delete on public.staff_actions
  for each row execute function public.staff_actions_append_only();
create trigger staff_actions_no_truncate before truncate on public.staff_actions
  for each statement execute function public.staff_actions_append_only();

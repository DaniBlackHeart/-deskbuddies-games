-- 0153: receiving a trophy rings the bell and opens a pop-up; a Foundie place gives the Foundie buddy;
-- the Founding Member trophy is retired.
-- Ship the website first: the older pop-up does not know the 'trophy' reveal.

-- 1. Allow the new reveal kind ------------------------------------------------
alter table public.notifications drop constraint if exists notifications_reveal_check;
alter table public.notifications add constraint notifications_reveal_check
  check (reveal is null or reveal in ('stamp', 'buddy', 'level_up', 'trophy'));

-- 2. One notification per trophy received -------------------------------------
-- source_key uses the row id, not the instance: members can read it, and round labels are admin-only.
create or replace function public.notify_trophy_received() returns trigger
language plpgsql security definer set search_path = public as $$
declare d record;
begin
  select name, line into d from trophy_defs where key = new.trophy_key and is_live;
  if not found then return new; end if;
  insert into notifications (user_id, kind, title, body, href, source_key, reveal, meta)
  values (new.user_id, 'earned', 'You earned a trophy: ' || d.name, d.line,
          '/profile/shelf', 'trophy:' || new.id, 'trophy', jsonb_build_object('trophy_key', new.trophy_key))
  on conflict (user_id, source_key) do nothing;
  return new;
end;
$$;

-- A revoked trophy takes its unread notification with it.
create or replace function public.clear_trophy_notification() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from notifications
   where user_id = old.user_id and source_key = 'trophy:' || old.id and read_at is null;
  return old;
end;
$$;

revoke all on function public.notify_trophy_received(), public.clear_trophy_notification() from public, anon, authenticated;

drop trigger if exists member_trophies_notify on public.member_trophies;
create trigger member_trophies_notify
  after insert on public.member_trophies
  for each row execute function public.notify_trophy_received();

drop trigger if exists member_trophies_unnotify on public.member_trophies;
create trigger member_trophies_unnotify
  after delete on public.member_trophies
  for each row execute function public.clear_trophy_notification();

-- 3. Retire Founding Member (kept, only switched off) --------------------------
update public.trophy_defs set is_live = false where key = 'founding_member';

-- 4. Trophies granted before this migration ------------------------------------
insert into public.notifications (user_id, kind, title, body, href, source_key, reveal, meta)
select m.user_id, 'earned', 'You earned a trophy: ' || d.name, d.line,
       '/profile/shelf', 'trophy:' || m.id, 'trophy', jsonb_build_object('trophy_key', m.trophy_key)
  from public.member_trophies m
  join public.trophy_defs d on d.key = m.trophy_key and d.is_live
on conflict (user_id, source_key) do nothing;

-- 5. Giving a Foundie place also gives the Foundie buddy -----------------------
-- A trigger on the claim, so any later way of claiming gets it too. The existing buddy trigger notifies.
create or replace function public.grant_foundie_buddy() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into member_items (user_id, item_key) values (new.user_id, 'companion:foundie')
  on conflict (user_id, item_key) do nothing;
  return new;
end;
$$;

revoke all on function public.grant_foundie_buddy() from public, anon, authenticated;

drop trigger if exists foundie_claims_buddy on public.foundie_claims;
create trigger foundie_claims_buddy
  after insert on public.foundie_claims
  for each row execute function public.grant_foundie_buddy();

insert into public.member_items (user_id, item_key)
select user_id, 'companion:foundie' from public.foundie_claims
on conflict (user_id, item_key) do nothing;

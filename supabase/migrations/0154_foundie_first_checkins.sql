-- 0154: the first 100 members to check in from 30 December 2026 (Manila) get Foundie.
-- Replaces the four dated claim windows. daily_checkins.checkin_date is set by the server in Manila time,
-- so this can be applied any time before the start date and switches on by itself.
-- A place given by hand still counts against the same cap. The grant_foundie_buddy trigger (0153) gives the buddy.

create or replace function public.claim_foundie_on_checkin() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_cap integer; v_claimed integer;
begin
  if new.checkin_date < date '2026-12-30' then return new; end if;
  -- A problem here must never stop the check-in itself. The next day's check-in tries again.
  begin
    if exists (select 1 from foundie_claims where user_id = new.user_id) then return new; end if;
    perform pg_advisory_xact_lock(hashtext('foundie:places'));  -- same lock as giving by hand
    select cap into v_cap from foundie_settings where id;
    select count(*) into v_claimed from foundie_claims;
    if v_claimed < v_cap then
      insert into foundie_claims (user_id, window_n, via) values (new.user_id, null, 'claim')
      on conflict (user_id) do nothing;
    end if;
  exception when others then
    raise warning 'foundie claim failed: %', sqlerrm;
  end;
  return new;
end;
$$;

revoke all on function public.claim_foundie_on_checkin() from public, anon, authenticated;

drop trigger if exists daily_checkins_foundie on public.daily_checkins;
create trigger daily_checkins_foundie
  after insert on public.daily_checkins
  for each row execute function public.claim_foundie_on_checkin();

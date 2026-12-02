-- Buddy Calendar: look for new Discord events every 30 seconds instead of every 15 minutes.
-- The old setting counted whole minutes (never below 5), so a new column counts seconds.
-- The sync still runs once for everyone (one visitor at a time, shared lock) and only when
-- someone opens the app, so it adds at most one Discord check per 30 seconds however many
-- members are online. The old sync_minutes column stays but is no longer read.
-- The "Refresh now" button for Mods on the Buddy Calendar is unchanged.
alter table public.calendar_settings
  add column if not exists sync_seconds integer not null default 30 check (sync_seconds >= 10);

create or replace function public.calendar_try_lock(p_force boolean) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare got boolean := false;
begin
  update public.calendar_settings s
     set sync_started_at = now(), last_attempt_at = now()
   where s.id
     and (s.sync_started_at is null or s.sync_started_at < now() - interval '2 minutes')
     and (p_force or s.last_attempt_at is null
          or s.last_attempt_at < now() - make_interval(secs => s.sync_seconds))
  returning true into got;
  return coalesce(got, false);
end;
$$;

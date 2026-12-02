-- Buddy Calendar: look for new Discord events every minute instead of every 15.
-- The sync still runs once for everyone (one visitor at a time, shared lock) and only
-- when someone opens the app, so it adds at most one Discord check per minute, however
-- many members are online. The old floor of 5 minutes is lowered to 1.
-- The "Refresh now" button for Mods on the Buddy Calendar is unchanged.
alter table public.calendar_settings drop constraint if exists calendar_settings_sync_minutes_check;
alter table public.calendar_settings add constraint calendar_settings_sync_minutes_check check (sync_minutes >= 1);
update public.calendar_settings set sync_minutes = 1 where id;

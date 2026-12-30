-- 0157: Check-in button in Discord (January release, Stage 4). One locked settings row.
--   is_enabled   the button answers only while this is true (and bot_settings.bot_enabled is true). Off by default.
--   channel_id   where Debbie posts the button message.
--   message_id   the button message Debbie posted last (saved so staff can find it; the old one is never deleted automatically).
-- The button itself is handled by the discord-interactions function. Nothing here is reachable from the browser.
create table public.checkin_button_settings (
  id          boolean primary key default true check (id),
  is_enabled  boolean not null default false,
  channel_id  text check (channel_id is null or channel_id ~ '^[0-9]{5,25}$'),
  message_id  text check (message_id is null or message_id ~ '^[0-9]{5,25}$'),
  post_secret text check (post_secret is null or char_length(post_secret) >= 24),   -- lets staff post the button message with a curl command, no app screen needed
  updated_at  timestamptz not null default now()
);
insert into public.checkin_button_settings (id) values (true);
alter table public.checkin_button_settings enable row level security;
revoke all on public.checkin_button_settings from anon, authenticated;

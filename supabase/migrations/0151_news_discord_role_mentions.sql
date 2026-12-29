-- What's new on Discord: "@tester" in a post becomes a real role mention (shown highlighted in the embed).
-- news_discord_settings.mention_roles maps a lower-case name to a Discord role id, e.g. {"tester": "123456789012345678"}.
-- Only names listed here are turned into mentions; any other @word stays plain text. Nobody is pinged: the embed shows the mention, it does not notify.
-- Not applied by this file's author: run it with `supabase db push` after review. Needs 0149 first.

alter table public.news_discord_settings
  add column if not exists mention_roles jsonb not null default '{}'::jsonb;

alter table public.news_discord_settings
  drop constraint if exists news_discord_settings_mention_roles_check;
alter table public.news_discord_settings
  add constraint news_discord_settings_mention_roles_check check (jsonb_typeof(mention_roles) = 'object');

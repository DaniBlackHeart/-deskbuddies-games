-- 0140_qotd_cron_secret: the schedule's shared secret lives in the locked settings table.
--
-- The qotd-post function used to read it from a function secret, which had to be copied by hand into
-- the schedule. Now one value in qotd_settings is used by both the schedule and the function, so the
-- two can never disagree. The table has no browser access (RLS on, no policies, privileges revoked in
-- 0138): only the Edge Functions (service role) and the database owner can read it.
--
-- Not applied by this file's author: run it with `supabase db push` after review.

alter table public.qotd_settings
  add column cron_secret text check (cron_secret is null or char_length(cron_secret) >= 24);

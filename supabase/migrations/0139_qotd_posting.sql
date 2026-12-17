-- 0139_qotd_posting: what the daily QOTD posting job needs (builds on 0138).
--
--   * qotd_settings.banner_base_url   public https address the banner PNGs are served from, for example
--                                     https://<the site>/qotd . Discord fetches the image from there.
--   * qotd_days.posting_started_at    a short claim, so two runs at once cannot post twice.
--   * qotd_days.post_error            a short code of the last failure (no text, no secrets).
--   * qotd_days: thread_id may now be empty while message_id is set. If Discord accepts the post but
--     refuses the thread, the post is saved (so it never posts twice) and a later run adds the thread.
--   * qotd_claim_post(day)            the claim itself.
--
-- Not applied by this file's author: run it with `supabase db push` after review.

alter table public.qotd_settings
  add column banner_base_url text check (banner_base_url is null or banner_base_url ~ '^https://[^ ]+$');

alter table public.qotd_days drop constraint if exists qotd_days_check;
alter table public.qotd_days
  add column posting_started_at timestamptz,
  add column post_error text check (post_error is null or char_length(post_error) <= 60);

-- One caller at a time. Wins only if the day is not fully posted (no post, or a post with no thread yet)
-- and nobody has claimed it in the last 3 minutes.
create function public.qotd_claim_post(p_day date)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ok boolean;
begin
  update public.qotd_days d
     set posting_started_at = now()
   where d.community_day = p_day
     and (d.posted_at is null or d.thread_id is null)
     and (d.posting_started_at is null or d.posting_started_at < now() - interval '3 minutes')
  returning true into v_ok;
  return coalesce(v_ok, false);
end;
$$;

revoke all on function public.qotd_claim_post(date) from public, anon, authenticated;
grant execute on function public.qotd_claim_post(date) to service_role;

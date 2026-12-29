# Debbie bot: foundation + staff log mirror (Stages 1 and 2, 29 Dec 2026)

Copies staff actions to Discord log channels. Nothing here is applied, deployed or switched on. **Test project first, never the real one.**

## New files
- `supabase/migrations/0155_bot_foundation_and_staff_log_mirror.sql`
- `supabase/functions/_shared/discordBot.ts` (shared sender + the global kill switch check, for NEW features)
- `supabase/functions/_shared/staffLogText.ts` (plain-words line; same words as `frontend/src/lib/adminLog.ts`)
- `supabase/functions/staff-log-mirror/index.ts`
No existing file is edited. No frontend change.

## What it does
- **Admin channel:** every staff action except `member_record_open` and `note_read` (those two stay in the in-app log only).
- **Mod channel:** only `sticky_*` actions (same split as the app's Mod / Admin logs).
- Only actions made **after** the mirror is switched on. Switching it off and on again starts "from now" again. Never older than 1 day, so a long pause cannot flood a channel.
- Text: who + plain-words line. **No reason text, no message text.** Nobody is pinged.
- Failures: retried up to 5 times, then ONE alert in the alerts channel. Rate limits wait, they are not failures.
- Two switches, both start OFF: `bot_settings.bot_enabled` (global, for every new Debbie sender) and `staff_log_mirror_settings.is_enabled`.
- `staff_actions` becomes append-only (no edit, delete or truncate). Removing a member still works: the foreign keys can blank actor/target.

## Ship it (in your normal repo folder, on a branch, so nothing deploys to the live app)
```
git checkout -b bot-staff-log-mirror
git add supabase/migrations/0155_bot_foundation_and_staff_log_mirror.sql supabase/functions/_shared/discordBot.ts supabase/functions/_shared/staffLogText.ts supabase/functions/staff-log-mirror/index.ts MANIFEST_staff_log_mirror.md
git commit -m "Debbie bot: foundation (kill switch, shared sender) and staff log mirror"
git push -u origin bot-staff-log-mirror
```

## Test (in the separate TEST copy of the repo, linked to the TEST project)
```
git fetch origin
git checkout bot-staff-log-mirror
type supabase\.temp\project-ref
npx supabase db push --dry-run
npx supabase db push
npx supabase functions deploy staff-log-mirror --no-verify-jwt
```
The `type` line must show the TEST project reference. If it shows the real one, stop.

In the TEST project's SQL editor:
```sql
update public.bot_settings set alerts_channel_id = '1587427157083291778', bot_enabled = true where id;
update public.staff_log_mirror_settings
   set mod_channel_id = '1587427383378452480', admin_channel_id = '1587427422767292436',
       cron_secret = '<a random string of 32+ characters>', is_enabled = true
 where id;
```
Trigger a few lines, then run the function once by hand:
```sql
insert into public.staff_actions (action, details) values
  ('news_publish', '{"title":"Test line"}'), ('sticky_report_dismiss', '{}'), ('note_read', '{}');
```
```
curl.exe -X POST "https://<TEST ref>.supabase.co/functions/v1/staff-log-mirror" -H "x-mirror-secret: <the secret above>" -H "Content-Type: application/json" -d "{}"
```
Expected: `{"status":"ok","sent":3,...}`: the news line in the admin channel, the sticky line in BOTH, nothing for `note_read`.

Schedule it (test project only, every minute while testing):
```sql
select cron.schedule('staff-log-mirror', '* * * * *', $$
  select net.http_post(
    url := 'https://<TEST ref>.supabase.co/functions/v1/staff-log-mirror',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-mirror-secret', (select cron_secret from public.staff_log_mirror_settings where id)),
    body := '{}'::jsonb)
$$);
```

More tests to run:
1. **Kill switch:** `update public.bot_settings set bot_enabled = false where id;`, add a line, call the function: `{"status":"bot_off"}`, nothing posted. Switch back on: the line posts.
2. **Failure alert:** set `admin_channel_id` to `'11111'`, add a line, run the function 5 times (or let the schedule run): one alert in debbie-logs, not repeated. Put the real test channel id back; to retry the stuck line: `update public.staff_log_mirror set attempts = 0, alerted_at = null where posted_at is null;`
3. **No history:** the lines made before `is_enabled = true` never appear.
4. **Lock:** `delete from public.staff_actions;` must fail with "append-only".
5. **Browser:** a normal member signed in cannot read the new tables (they are not reachable from the app).

## Real server (only after the test passes AND Rika agrees)
Same steps against the real project, with the three real log channels and the same function secrets already set. Give Debbie View Channel + Send Messages + Embed Links in those channels first. Kill switch: `update public.bot_settings set bot_enabled = false where id;`

## Checked
- Migration 0155 applied to a scratch Postgres 16 with stand-in `profiles` and `staff_actions`: off means nothing; switching on stamps "from now"; older actions not queued; sticky goes to admin + mod, news to admin only, viewing events hidden; a second call returns nothing (claimed); expired claims return again; posted lines not returned; after 5 tries a line is dropped; edit / delete / truncate of `staff_actions` refused; removing a member still blanks the target and keeps the row; `authenticated` and `anon` cannot read the new tables; kill switch defaults off.
- The wording: 340 combinations compared with `describeLog` from the Admin log page, no differences.

## Not checked
No Edge Function run (Deno is not available here), no real Discord post, no schedule run, no browser. The Discord permission needed per channel is not verified until the test run. The function cannot tell you if the schedule itself stops, so check `cron.job_run_details` if the channel goes quiet.

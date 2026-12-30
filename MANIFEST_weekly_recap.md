# Weekly recap (Stage 3) — delta

New files only (no frontend change, so no Vercel deploy needed):
- `supabase/migrations/0156_weekly_recap.sql`
- `supabase/functions/weekly-recap/index.ts`
- `supabase/functions/_shared/recapText.ts`
- `MANIFEST_weekly_recap.md`

Tested here on a scratch Postgres 16 with stand-in tables (snapshot numbers, Manila-midnight edges, hidden/non-member handling, "built once, never changes", open-week and non-Monday refusals, post claim, privileges) and the message text with Node. NOT run: Deno type-check, the real Discord post, the schedule. Those are the test-project steps below.

## What it does
- Freezes one snapshot per closed week (Monday to Sunday, Asia/Manila) in `weekly_recaps`. Built once; a second call returns the same numbers.
- Posts one embed. Names have no @mentions. Zero items are left out. A quiet week gets a short warm post.
- `weekly_recap_settings.mode`: `off` (default), `dry` (posts to `dry_channel_id`, marked "dry run"), `public` (posts to `public_channel_id`). Also needs `bot_settings.bot_enabled = true`.
- One post per (week, kind): a retry or a double schedule never posts twice. After 5 failed tries, one alert goes to the alerts channel.

## 1. Test project first (ref avmgnaqhklaizvhjhmze)
```
cd C:\Users\danic\Downloads\-deskbuddies-games-test
git pull
npx supabase link --project-ref avmgnaqhklaizvhjhmze
npx supabase db push
npx supabase functions deploy weekly-recap --no-verify-jwt
```
(If the test folder is not a git clone of the same repo, copy the four files in by hand instead of `git pull`.)

In the TEST project SQL editor:
```sql
update public.bot_settings set bot_enabled = true where id;
update public.weekly_recap_settings
   set mode = 'dry', dry_channel_id = '<test channel id>', cron_secret = '<new random 32+ characters>'
 where id;
```
Make some test data (a focus block, a check-in, a Common Room post), then call it. `week` must be a closed Monday; use last Monday's date:
```
curl -X POST "https://avmgnaqhklaizvhjhmze.supabase.co/functions/v1/weekly-recap" -H "Content-Type: application/json" -H "x-recap-secret: <the secret>" -d "{\"week\":\"2026-12-28\"}"
```
Expect `{"status":"posted",...}` and one embed titled "Last week in DeskBuddies (dry run)". Run the same curl again: `{"status":"nothing_to_do"}` and no second post.

More checks: kill switch (`bot_enabled=false` gives `bot_off`); wrong channel id five times gives one alert in the alerts channel, and the alert says "The channel id may be wrong."

## 2. Real project (only after the test passes, and only for the 11 Jan dry run)
```
cd C:\Users\danic\Downloads\-deskbuddies-games
git add supabase/migrations/0156_weekly_recap.sql supabase/functions/weekly-recap supabase/functions/_shared/recapText.ts MANIFEST_weekly_recap.md
git commit -m "Weekly recap: snapshot table, settings, weekly-recap function"
git push
npx supabase link --project-ref fixlkzjyfpcgnieorlaw
npx supabase db push --dry-run
npx supabase db push
npx supabase functions deploy weekly-recap --no-verify-jwt
```
Then in the real SQL editor: set the mod/test channel as `dry_channel_id`, a new `cron_secret`, `mode = 'dry'`, and schedule (pg_cron is UTC; Manila is UTC+8, so Monday 5:30 am = Sunday 21:30 UTC):
```sql
select cron.schedule('weekly-recap-build', '30 21 * * 0', $$
  select net.http_post(
    url := 'https://fixlkzjyfpcgnieorlaw.supabase.co/functions/v1/weekly-recap',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-recap-secret', (select cron_secret from public.weekly_recap_settings where id)),
    body := '{"step":"build"}'::jsonb)
$$);
select cron.schedule('weekly-recap-post', '0,5,10 22 * * 0', $$
  select net.http_post(
    url := 'https://fixlkzjyfpcgnieorlaw.supabase.co/functions/v1/weekly-recap',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-recap-secret', (select cron_secret from public.weekly_recap_settings where id)),
    body := '{"step":"post"}'::jsonb)
$$);
```
The post runs at 6:00, 6:05 and 6:10 am Manila; only the first success posts, the others answer `nothing_to_do`.

## 3. Going public (25 Jan)
```sql
update public.weekly_recap_settings set mode = 'public', public_channel_id = '<community-bulletin id>' where id;
```
Rollback any time: `update public.weekly_recap_settings set mode = 'off' where id;` (or the global `bot_settings.bot_enabled = false`). Rollback of the schema: `drop table public.weekly_recap_posts, public.weekly_recaps, public.weekly_recap_settings; drop function public.weekly_recap_target(), public.weekly_recap_build(date), public.weekly_recap_claim(date, text);`

## Known limits
- Counts include members who hid themselves from boards; only NAMES (side quests) leave them out.
- "Full week" = claimed every open goal of that week. Goals a member met are recorded by the nightly settle job, so the 5:30 freeze sees them.
- No in-app recap page or bell yet (first thing on the cut list). Party-game winners and Brain Breaks top 3 are later, as agreed.
- This week's goals are only included when the recap is built on the Monday itself (a late manual build of an old week leaves them out).

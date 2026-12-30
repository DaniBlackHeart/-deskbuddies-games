# Check-in button in Discord (Stage 4) — delta

New files (no frontend change, no Vercel deploy):
- `supabase/migrations/0157_checkin_button.sql`
- `supabase/functions/discord-interactions/index.ts`
- `supabase/functions/_shared/discordSignature.ts`
- `supabase/functions/_shared/checkinReply.ts`
- `MANIFEST_checkin_button.md`

Tested here: the signature check (valid, tampered body, wrong/old timestamp, missing/junk signature, bad key) in Node; the reply texts; migration 0157 on a scratch Postgres 16 (default off, channel id check, no browser access). NOT run: Deno type-check, a real Discord press, the claim against the real tables. Those are the test-project steps.

## What it does
- One address for Discord: `https://<project>.supabase.co/functions/v1/discord-interactions`.
- Every request from Discord is checked against the app's Public Key (secret `DISCORD_PUBLIC_KEY`). A bad or missing signature gets 401.
- Pressing "Check in for today": replies privately (only the person sees it), checks them in with the same table, same reward key (`checkin:<date>`), and the same Paper Pal step as the site, so a day pays once whichever way they check in. The reply says their streak.
- The person must already have logged into the site once with Discord (their profile links by Discord user id) and be a member. Otherwise the private reply tells them to log in once.
- Works only while `bot_settings.bot_enabled` AND `checkin_button_settings.is_enabled` are true. Both default off.
- The Discord side of this logic duplicates the site's check-in steps (the site function is untouched on purpose). If the site's check-in changes, change this too.

## Test project (avmgnaqhklaizvhjhmze) first
1. Copy the 5 files into `C:\Users\danic\Downloads\-deskbuddies-games-test`, then:
```
cd C:\Users\danic\Downloads\-deskbuddies-games-test
npx supabase link --project-ref avmgnaqhklaizvhjhmze
npx supabase db push
npx supabase secrets set DISCORD_PUBLIC_KEY=75d8d4b37b098534f8a9f278344c7531d4d7a745479943d4f92639a8db598f56 --project-ref avmgnaqhklaizvhjhmze
npx supabase functions deploy discord-interactions --no-verify-jwt
```
(If `db push` times out again, paste 0157 into the test SQL editor.)

2. Test SQL editor: link yourself and switch it on. `<your Discord user id>` = Discord, Settings, Advanced, Developer Mode on; then right-click your name, Copy User ID.
```sql
insert into auth.users (id, instance_id, aud, role, email) values
  ('33333333-3333-3333-3333-333333333333','00000000-0000-0000-0000-000000000000','authenticated','authenticated','test-dani@example.invalid')
on conflict do nothing;
insert into public.profiles (id, discord_id, username, is_member) values
  ('33333333-3333-3333-3333-333333333333','<your Discord user id>','Dani (test)',true)
on conflict do nothing;

update public.bot_settings set bot_enabled = true where id;
update public.checkin_button_settings
   set is_enabled = true, channel_id = '<test channel id>', post_secret = '<new random 32+ characters>'
 where id;
```
3. Discord Developer Portal, Debbie Test app, General Information: paste `https://avmgnaqhklaizvhjhmze.supabase.co/functions/v1/discord-interactions` into **Interactions Endpoint URL** and Save. Discord sends a ping; it saves only if the function answers correctly. (If it says it could not verify, the Public Key secret or the deploy is wrong.)
4. Post the button:
```
curl -X POST "https://avmgnaqhklaizvhjhmze.supabase.co/functions/v1/discord-interactions" -H "Content-Type: application/json" -H "x-checkin-secret: <the post secret>" -d "{\"action\":\"post_panel\"}"
```
Expect `{"status":"posted",...}` and a "Pull up a chair" message with a green button.
5. Press it. Expect a private reply: "You're checked in for today. ... Your streak is 1 day." Press again: "You already checked in today...". Check: `select * from public.daily_checkins where user_id = '33333333-3333-3333-3333-333333333333';` has one row, and `select * from public.reward_ledger where source_key like 'checkin:%' and user_id = '33333333-3333-3333-3333-333333333333';` has at most one.
6. More checks: `update public.checkin_button_settings set is_enabled=false where id;` then press: "resting". Turn back on. Switch `bot_enabled` off: also "resting". An account that is not linked (another test user, or change your profile's discord_id temporarily): "I can't find your DeskBuddies account yet".

Clean-up on the test project when done: delete the test rows (`daily_checkins`, `reward_ledger` if any, `profiles`, `auth.users` for 3333...).

## Real project (not before the test passes)
```
cd C:\Users\danic\Downloads\-deskbuddies-games
git add supabase/migrations/0157_checkin_button.sql supabase/functions/discord-interactions supabase/functions/_shared/discordSignature.ts supabase/functions/_shared/checkinReply.ts MANIFEST_checkin_button.md
git commit -m "Discord check-in button: interactions endpoint, signature check, settings"
git push
npx supabase link --project-ref fixlkzjyfpcgnieorlaw
npx supabase db push --dry-run
npx supabase db push
npx supabase secrets set DISCORD_PUBLIC_KEY=<the REAL Debbie app's Public Key> --project-ref fixlkzjyfpcgnieorlaw
npx supabase functions deploy discord-interactions --no-verify-jwt
```
Then real SQL editor: set `channel_id` (one real channel, per plan, from Week 4 / 18 Jan) and a new `post_secret`, leave `is_enabled = false` until you are ready, set the Interactions Endpoint URL on the REAL Debbie app, post the button, then `is_enabled = true`.

Rollback: `update public.checkin_button_settings set is_enabled = false where id;` (button answers "resting"), or remove the Interactions Endpoint URL in the Developer Portal. Schema: `drop table public.checkin_button_settings;`.

## Known limits
- Membership: the person must already be a member in the site's records; pressing a button in the server proves they are in the server, but a person who left and is still marked member keeps working until the site's own membership check runs.
- One button message per post call; an older one is not deleted automatically (delete it in Discord).
- The music bot, if revived, needs its own Discord app (this endpoint belongs to Debbie's app).

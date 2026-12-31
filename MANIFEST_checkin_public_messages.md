# Public check-in messages (Rika's request, 31 Dec 2026)

Files: `supabase/migrations/0158_checkin_button_public_messages.sql`, `supabase/functions/discord-interactions/index.ts` (changed), `supabase/functions/_shared/checkinReply.ts` (changed), this manifest.
Tested here: the public line text (plain name, no ping, rewards omitted when zero) in Node; migration 0158 on scratch Postgres (default false). NOT run: Deno type-check, a real Discord press.

## Behaviour (Dani's answers, 31 Dec)
- Switch: `checkin_button_settings.public_replies` (default false). When true, a FIRST check-in of the day through the button posts one public line in the channel the button is in: `☀️ **Name** checked in. +10 XP, +125 deskbits. Streak: 22 days.` Name is plain text (server nickname, else display name), never an @ping. The private "thinking" reply is deleted afterwards (if it cannot be deleted it becomes "You're checked in. ✅").
- A repeat press the same day stays a private note ("You already checked in today..."); nothing new is posted.
- Errors, "not linked" and "resting" stay private.
- If the public line cannot be posted (permission), the person still gets their private reply and the error is logged.
- Needs Debbie to have Send Messages in the button's channel (it does in #debbie).

## Test project first
```
cd C:\Users\danic\Downloads\-deskbuddies-games-test
npx supabase link --project-ref avmgnaqhklaizvhjhmze
npx supabase db push
npx supabase functions deploy discord-interactions --no-verify-jwt
```
(If db push times out: paste 0158 into the test SQL editor, then `npx supabase migration repair --status applied 0158 --linked`.)
Test SQL (test project; it still needs a linked test profile, as before, with your real Discord id and a day you have not checked in):
```sql
update public.checkin_button_settings set public_replies = true where id;
```
Press the button: expect one public line in the channel and no private "thinking" reply left over. Press again: private "already checked in". Then `set public_replies = false` and check that a new day's press is private again.

## Real project
```
cd C:\Users\danic\Downloads\-deskbuddies-games
git add supabase/migrations/0158_checkin_button_public_messages.sql supabase/functions/discord-interactions/index.ts supabase/functions/_shared/checkinReply.ts MANIFEST_checkin_public_messages.md
git commit -m "Check-in button: optional public check-in line in the channel"
git push
npx supabase link --project-ref fixlkzjyfpcgnieorlaw
npx supabase db push --dry-run
npx supabase db push
npx supabase functions deploy discord-interactions --no-verify-jwt
```
The dry run should list only 0158. Then, when ready for the public lines:
```sql
update public.checkin_button_settings set public_replies = true where id;
```
Rollback: `update public.checkin_button_settings set public_replies = false where id;` (back to private replies at once). Schema: `alter table public.checkin_button_settings drop column public_replies;`

## The button message text
The panel says "Only you will see my reply" when public messages are off, and "I will post your check-in here" when `public_replies` is on (read when the panel is posted). So after switching public messages on, post the panel again (the same post_panel curl) and delete the old button message.

## Known limits
- Everyone in the channel sees each person's name, streak and rewards for every check-in. In a busy channel that is one line per member per day.
- The public line is posted by Debbie as an ordinary channel message; the CHECK that it came from a real press is the signed interaction, as before.

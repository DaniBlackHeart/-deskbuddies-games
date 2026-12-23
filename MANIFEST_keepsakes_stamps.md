# Keepsake cards, new stamps, Buddybook preview (delivery 2)

Apply after delivery 1 (Weekly Wins rework, migration 0141). Unzip over the repo root.

## Changes
- `supabase/migrations/0142_keepsakes_and_stamps.sql` (new)
  - 25 Keepsake cards. Coming soon: Voice Days, Connecting Weeks, Gatherings Attended, Well-Rounded Weeks
    (the "4 kinds of activity" are not defined yet).
  - Deep Desk retired: shown only to members who already earned a step; no new steps.
  - Many Detours steps 10/20/30 -> 25/75/150. Earned steps stay.
  - Brain Break Habit deskbits 20/50/80 -> 500/1250/2000 (18 Dec addendum, section 4).
  - Stamps: First Common Room Post, First Party Game Night, First QOTD, First Full Week.
  - All new reward rules are inactive and outside the daily XP ceiling.
- `supabase/functions/beyond-the-desk/index.ts`: coming-soon and retired cards.
- `frontend`: Coming soon / retired card states, Buddybook preview card, placeholder stamp art.

## Apply
    cd frontend && npx tsc -b && npx oxlint && npm run build && cd ..
    npx supabase db push
    npx supabase functions deploy beyond-the-desk
    git add -A && git commit -m "Keepsake cards, new stamps, Buddybook preview" && git push

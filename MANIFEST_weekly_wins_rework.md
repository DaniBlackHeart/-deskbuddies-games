# Weekly Wins rework with QOTDs (delivery 1 of 2)

Unzip over the repo root. Nothing is deleted.

New: supabase/migrations/0141_weekly_wins_rework.sql
Edited: supabase/functions/beyond-the-desk/index.ts, frontend/src/pages/BeyondTheDeskPage.tsx,
frontend/src/lib/useBeyondTheDesk.ts, frontend/src/styles/global.css

Order: push the migration before 28 Dec, then deploy the function, then push the frontend.
If the week of 28 Dec has already been opened when the migration runs, the new goals start the Monday after.
No reward rule is changed or switched on.

Checked: 0001-0141 applied on a local Postgres 16 with Supabase stubbed; frontend build and oxlint;
deno check shows the same 3 type errors before and after the change.
Not checked: the live database, the function running, the page seen in a browser.

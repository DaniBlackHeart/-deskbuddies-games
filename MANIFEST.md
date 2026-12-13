# In Between: delta (13 Dec 2026)

Unzip over the repo root (same folder layout as the repo). Only changed or new files are in this zip.

## New
- supabase/migrations/0128_in_between.sql  (tables, RLS, realtime, idle/live/chat/pot/report registrations)
- supabase/functions/_shared/inBetween.ts  (pure rules: deck, deal, judge, round resolution, ranks; provisional settings)
- supabase/functions/_shared/inBetween.test.mts  (16 rule tests, run with Node)
- supabase/functions/in-between-play/index.ts  (every player action + server-run clock)
- supabase/functions/get-in-between-state/index.ts  (hydrate: own cards only, never the draw pile)
- frontend/src/pages/in-between/{InBetweenLobbyPage.tsx, InBetweenPlayPage.tsx, in-between.bundle.ts}
- frontend/src/components/{InBetweenCardView.tsx, InBetweenRulesModal.tsx, inBetweenCardArt.ts}
- frontend/src/lib/useInBetweenPacer.ts

## Changed
- supabase/functions/_shared/utils.ts (GameKey, labels, session table)
- supabase/functions/_shared/gameRewards.ts (in_between rewards)
- supabase/functions/room-chat/index.ts (in_between; chat closed while deciding)
- supabase/functions/report-player/index.ts (in_between)
- frontend/src/App.tsx, lib/gameCatalog.ts, lib/gameRoutes.ts, lib/pageTitles.ts
- frontend/src/pages/{DashboardPage.tsx, HomePage.tsx, mod/ModDashboardPage.tsx}
- frontend/src/components/{GameHallOfFame.tsx, RoomChat.tsx, ReportPlayerButton.tsx, MemberHostPage.tsx}
- frontend/src/types/index.ts, frontend/src/styles/global.css (appended In Between block)

## Not changed on purpose
- vite.config.ts (no manualChunks/codeSplitting), the six existing games, Buddy Boards.

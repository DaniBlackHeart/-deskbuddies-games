# Common Room: 7-day lifecycle (migration 0099)
New: supabase/migrations/0099_common_room_lifecycle.sql
Changed: supabase/functions/common-room/index.ts, frontend/src/lib/commonRoom.ts, frontend/src/pages/CommonRoomPage.tsx
Feed shows 7 days, nightly purge deletes at 14 (both are settings). Discord copy is never touched.
Lifetime post count and received-reaction totals kept in common_room_member_stats.
Daily post limit removed (null). Turns on pg_cron.

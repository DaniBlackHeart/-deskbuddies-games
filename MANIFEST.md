# The Common Room, first real slice (3 Dec 2026)
New:     supabase/migrations/0098_common_room.sql       (settings, kinds, posts, reactions; create/claim/moderate functions)
New:     supabase/functions/common-room/index.ts         (feed, post, react, hide/unhide, retry_delivery; Discord delivery)
Changed: frontend/src/pages/CommonRoomPage.tsx           (real feed, composer, reactions, staff hide)
Changed: frontend/src/lib/commonRoom.ts                  (sample data removed, server feed types)
Changed: frontend/src/styles/global.css                  (link-styled button, avatar image; also carries the .dbm-list rule from the pop-ups zip)
Discord delivery is OFF until: update public.common_room_settings set delivery_enabled = true;  AND a kind has discord_channel_id set.
Deploy order: migration (db push) -> function deploy -> git push. No new secrets (uses DISCORD_BOT_TOKEN, DISCORD_GUILD_ID).

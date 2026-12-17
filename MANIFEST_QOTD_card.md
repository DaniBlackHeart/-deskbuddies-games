# QOTD card delta (first slice: data + read side + Common Room card)

Unzip over the repo root. Nothing is deleted.

New: migration 0138_qotd.sql, supabase/functions/qotd/, supabase/seed/qotd/ (approved Batch 1 + pinned dates),
frontend/src/lib/useQotd.ts, frontend/src/components/QotdCard.tsx, frontend/public/qotd/*.png (PLACEHOLDER banners).
Edited: frontend/src/pages/CommonRoomPage.tsx (card added), frontend/src/styles/global.css (appended .qotd block).

Feature is OFF until qotd_settings.is_enabled = true. Nothing posts to Discord, reads a thread, counts an answer
or pays anything yet. Not run by me: the SQL, the function deploy, a browser check with real data.

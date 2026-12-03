# Pop-ups slice 2 (3 Dec 2026): earned, level-up and bell reveals
New:     supabase/migrations/0097_reveal_notifications.sql   (reveal + meta columns, level-up trigger, notifications on Realtime)
New:     frontend/src/components/RevealPopup.tsx             (stamp / buddy / Buddy Level pop-up view)
New:     frontend/src/components/RewardPopups.tsx            (opens one by itself, respecting the interruption rules)
Changed: frontend/src/lib/useNotifications.ts                (reveal/meta fields, live updates, badge refresh)
Changed: frontend/src/pages/NotificationsPage.tsx            (tap a reveal -> pop-up on top, "Already collected" on reopen)
Changed: frontend/src/App.tsx, frontend/src/styles/global.css
No Edge Function changes, so no function deploy.
Deploy order: migration (db push) -> git push (Vercel builds the frontend).

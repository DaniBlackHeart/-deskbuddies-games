# Focus Block timer update (2 Dec 2026): Desk Time canvas, 26 Nov decisions 10-25
New:     supabase/migrations/0082_focus_block_confirm.sql
New:     frontend/src/components/FocusTimerLayer.tsx   (floating timer + welcome-back pop-up)
New:     frontend/src/contexts/FocusBlockProvider.tsx, frontend/src/lib/useIsPhone.ts
Changed: supabase/functions/focus-block/index.ts, supabase/functions/_shared/focusBlock.ts
Changed: frontend/src/lib/useFocusBlock.ts, frontend/src/lib/focusBlock.ts, frontend/src/App.tsx
Changed: frontend/src/pages/DeskTimePage.tsx, frontend/src/components/HomeTodayPanel.tsx,
         frontend/src/components/MyDeskAroundCards.tsx, frontend/src/styles/global.css
Deploy order: migration (db push) -> function deploy -> git push. See the chat for the exact commands.

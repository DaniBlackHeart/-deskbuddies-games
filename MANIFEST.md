# Diagnosis fixes (zero deskbits, slow loads, blank app)
New: frontend/src/lib/chunkReload.ts, frontend/src/components/AppErrorBoundary.tsx
Changed: frontend/src/main.tsx, App.tsx, contexts/AuthContext.tsx, lib/useMemberProgress.ts,
components/MemberStats.tsx, lib/supabaseClient.ts, frontend/index.html,
supabase/functions/_shared/utils.ts, supabase/functions/calendar/index.ts
No migration. Region pin is OFF until VITE_FUNCTIONS_REGION is set.

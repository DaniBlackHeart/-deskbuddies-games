# Staff log alert wording (small fix)
Changed: `supabase/functions/staff-log-mirror/index.ts` (alert text now depends on the error code), new `supabase/functions/_shared/alertHint.ts`.
Only the alert text changes. No migration, no schema, no Vercel deploy. Tested here: the hint function in Node. NOT run: Deno type-check, a live alert.
Wording: http_404 = "The channel id may be wrong, or the channel was deleted." / http_403 = "Check that Debbie can View Channel, Send Messages and Embed Links there." / no_channel = no channel set / network = Discord could not be reached / anything else = generic.
Deploy (real project) :
  npx supabase functions deploy staff-log-mirror --no-verify-jwt
Rollback: redeploy the previous commit of the function.

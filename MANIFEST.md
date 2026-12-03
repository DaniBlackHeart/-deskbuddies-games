# Keep the Desk Lit: updated design (24 Nov + 3 Dec canvas), with the "I sent my support" flow
Needs 0105-0107 not at all; independent. Next migration: 0108.
NEW  supabase/migrations/0108_support_claims.sql
NEW  supabase/functions/support-claim/index.ts, supabase/functions/admin-support/index.ts
NEW  frontend/src/components/SupportForm.tsx, lib/useSupportClaims.ts, pages/mod/AdminSupportPage.tsx, public/support-qr.png (QR from the canvas)
EDIT frontend/src/pages/KeepTheDeskLitPage.tsx, lib/useSupport.ts, App.tsx, pages/mod/AdminShell.tsx, styles/global.css
The support form stays CLOSED until:  update support_settings set claims_open = true;

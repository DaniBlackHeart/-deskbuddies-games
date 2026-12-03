# The Brag Shelf, first version (Keepsakes + Desk Buddies)
- supabase/migrations/0105_brag_shelf.sql (new: shelf_settings, shelf_placements, shelf_* functions)
- supabase/functions/brag-shelf/index.ts (new)
- supabase/functions/member-profile/index.ts (returns the visitor view of the shelf)
- frontend/src/lib/useBragShelf.ts (new)
- frontend/src/components/BragShelf.tsx (new)
- frontend/src/pages/ProfilePage.tsx
- frontend/src/pages/MemberProfilePage.tsx
- frontend/src/styles/global.css
Deploy: npx supabase db push, then npx supabase functions deploy brag-shelf member-profile

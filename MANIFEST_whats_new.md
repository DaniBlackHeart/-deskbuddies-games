# What's new, member side

Unzip over the repo root. Nothing is deleted. No migration and no function deploy: it reads the existing `news_posts` table (migration 0111) under its existing row-level security.

## What members get
- **Check-in pop-up:** after a member has checked in today, live posts they haven't seen open as a carousel (max 5, Back / Next / Got it, "See all updates"). Once per post, once per visit. Never during a Focus Block, while typing, or over another pop-up.
- **What's new page** (`/whats-new`, two tabs): *Highlights* = live Admin posts with a "New" tag; *Full notes* = release notes per build.
- **Bell count** includes live posts not opened yet. Opening the page clears it.
- **Notifications page** gets a "What's new" link row.

"Seen" and "already shown in the pop-up" are remembered in this browser only (localStorage, per member). Another device shows the posts as new again. Nothing is written to the server, and there is no Discord push.

## New files
- `frontend/src/lib/useWhatsNew.ts`
- `frontend/src/components/WhatsNewPopup.tsx`
- `frontend/src/pages/WhatsNewPage.tsx`
- `frontend/src/content/patchNotes.ts` (hand-edited release notes)

## Edited files
- `frontend/src/lib/useNotifications.ts` (bell count adds unseen posts)
- `frontend/src/pages/HomePage.tsx` (mounts the pop-up; reuses the existing check-in status, no extra call)
- `frontend/src/pages/NotificationsPage.tsx` (link row)
- `frontend/src/App.tsx` (route `/whats-new`)
- `frontend/src/lib/pageTitles.ts`
- `frontend/src/styles/global.css` (`.wn-*` block appended)
- `frontend/src/pages/mod/AdminWhatsNewPage.tsx` (comment only)

## Before release
`patchNotes.ts` has one **draft** entry (v0.6, hidden from members, visible only in `npm run dev`). Rika/Dani: review the wording, set the real version and date, set `draft: false` in the release commit.

## Checked
`tsc -b` clean, `oxlint` no warnings in these files (existing warnings elsewhere unchanged), `npm run build` passes.

## Not checked
Not opened in a browser; not run against the live database. Try: publish a post in Admin, reload Home after checking in, confirm the pop-up, the bell count, and that opening `/whats-new` clears it. Check light/dark and phone width.

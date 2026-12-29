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

---

# Update: longer What's new messages (24 Dec)

The composer capped messages at 140 characters. New limit: **1000** (title stays 60). Line breaks are kept and show as paragraphs in the pop-up and on the page.

- New: `supabase/migrations/0148_news_posts_longer_message.sql` (table check and `staff_news_save` only; existing posts untouched)
- Edited: `frontend/src/pages/mod/AdminWhatsNewPage.tsx`, `frontend/src/styles/global.css`

Apply the migration **before** deploying the frontend, or saving a long post will be rejected as bad input.

---

# Update: formatting in What's new posts (24 Dec)

Posts can use **bold**, *italic*, bullet lists and links. The composer has Bold / Italic / List / Link buttons. No migration: the marks are stored inside the existing message text (still max 1000 characters, marks included).

- New: `frontend/src/components/RichText.tsx`, `frontend/src/lib/safeHref.ts`
- Edited: `WhatsNewPopup.tsx`, `WhatsNewPage.tsx`, `AdminWhatsNewPage.tsx`, `global.css`

Safety: no HTML is ever inserted (text is rendered as React elements, so tags show as plain text). Links must be `https://` or an app path like `/games`; anything else (javascript:, `//host`) shows as plain text, and the composer blocks saving a post with such a link.

Checked: `tsc -b`, `oxlint` (no warnings in these files), `npm run build`, and a server-render test of the formatter (bold, italic, list, app link, https link, javascript: link, `//` link, raw HTML tag). Not checked: in a browser.

---

# Update: post What's new to a Discord news channel (24 Dec)

An Admin can tick **"Also post to the Discord news channel"** on a post (off by default, chosen each time). The Debbie bot then posts it as an embed (title, message with its formatting, small icon, "Open <page>" link) when the post goes live. A scheduled post goes out at its start time. An edit updates the same Discord message. Ending a post leaves it in the channel. Nobody is pinged. The composer shows a Discord preview.

## New files
- `supabase/migrations/0149_news_discord.sql` (needs 0148 first)
- `supabase/functions/_shared/newsDiscord.ts`
- `supabase/functions/news-discord-sync/index.ts` (the schedule's safety net)
- `frontend/public/news-icons/*.png` (13 pictures of the existing icons, for the embed's small image)

## Edited files
- `supabase/functions/admin-news-posts/index.ts` (sends right after a save)
- `frontend/src/pages/mod/AdminWhatsNewPage.tsx`, `frontend/src/styles/global.css`

## Set-up (in this order; nothing posts until step 5)
1. Run migration 0149: `supabase db push`
2. Bot: in the news channel, give the Debbie bot **View Channel, Send Messages, Embed Links**. The channel can stay hidden for now. It only needs to be visible to the bot. When you make it public, nothing changes here.
3. Deploy: `supabase functions deploy admin-news-posts` and `supabase functions deploy news-discord-sync --no-verify-jwt` (the bot token `DISCORD_BOT_TOKEN` is already a function secret).
4. Deploy the frontend (the push does it on Vercel). The icon pictures must be live at `<app address>/news-icons/…`.
5. Fill the settings row once (SQL editor), then switch it on:
```sql
update public.news_discord_settings
   set channel_id   = '<the channel id>',
       app_base_url = 'https://<the live app address, no trailing slash>',
       cron_secret  = '<a random string of 32+ characters>',
       is_enabled   = true
 where id;
```
6. Schedule (every 5 minutes), same pattern as the QOTD schedule. If QOTD's schedule was set up differently, copy that one:
```sql
select cron.schedule('news-discord-sync', '*/5 * * * *', $$
  select net.http_post(
    url := 'https://<project ref>.supabase.co/functions/v1/news-discord-sync',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-news-secret', (select cron_secret from public.news_discord_settings where id)),
    body := '{}'::jsonb)
$$);
```

Kill switch: `update public.news_discord_settings set is_enabled = false where id;` stops all Discord posting. Posts in the app are unaffected.

## Checked
- `tsc -b`, `oxlint` (no warnings in these files), `npm run build`.
- Migrations 0111, 0148 and 0149 applied in order to a scratch Postgres 16 with stand-in tables for `profiles`, `staff_actions` and `is_verified_member`. Create, edit, turning the flag on and off, the 1000 and 1001 character limits, a bad flag value, the "due" list and the claim (a second claim is refused) all behaved as intended.
- The embed builder: bold, lists, app links turned into full links, `javascript:` and `//` links shown as plain text, unknown icon falls back to the note icon.

## Not checked
No real post to Discord, no Edge Function run, no schedule run, no browser. The first real post will be the test: tick the box on a draft, publish it, and look in the channel.

---

# Update: pictures, pin to top, 5000 characters, Highlights page (29 Dec)

Needs migrations **0148, 0149, 0150 in order** (0148 and 0149 are not live yet).

## What changed
- Message limit is now **5000** characters (was 1000). Discord shows up to 4096 of that; longer posts are cut at a paragraph and end with "Read the rest in Debbie" plus the Open line. The composer says so.
- **Picture** dropdown: None, Welcome, Games, Today, Weekly, Levels, Updates. Shows on the Highlights page, the pop-up, the preview, and as the Discord embed image. These are the approved placeholder pictures.
- **Pin to top**: pinned posts sort first, then newest.
- **Opens** gains Home.
- **Highlights page**: first post as a large card with a faded "Read more", the rest as rows with a small picture. `/whats-new?post=<id>` opens one post.
- **Pop-up** shows the picture and the first paragraph only, with "Read the whole post".
- **Full notes** cards get a version pill; version and date are in the body font.
- RichText fix: a block with a heading line followed by "- " bullets now renders as a paragraph and a list (before, the bullets showed literally).

## New files
- `supabase/migrations/0150_news_banner_pin_longer.sql`
- `frontend/src/components/NewsBanner.tsx`
- `frontend/public/news-banners/*.png` (6), `frontend/public/news-icons/*.png` (13)

## Edited files
- `supabase/functions/_shared/newsDiscord.ts`, `supabase/functions/admin-news-posts/index.ts`
- `frontend/src/lib/useWhatsNew.ts`, `components/RichText.tsx`, `components/WhatsNewPopup.tsx`
- `frontend/src/pages/WhatsNewPage.tsx`, `pages/mod/AdminWhatsNewPage.tsx`
- `frontend/src/styles/global.css` (new `wn-*` block, plain CSS, tokens only)

## Checked
- 0111, 0148, 0149, 0150 applied in order on a scratch Postgres 16 with stubs: create with banner/pinned/home; 5000 ok, 5001 rejected; bad banner, non-boolean pinned, unknown opens rejected; an edit that leaves banner/pinned out keeps them; unpin and clear bump the version; staff_actions diff logged.
- Discord embed built under node: banner becomes the image, links become absolute, a 16,000-character post comes out under 4096 with balanced bold and the Open line.
- `npx tsc -b` clean, `npx oxlint` no warnings in these files (7 older warnings elsewhere), `npm run build` passes.
- RichText render test: HTML escaped, `javascript:` link has no href, heading + bullets split correctly.

## Not checked
- Not applied to the live database. No live Discord post, no edge-function run.
- Not opened in a browser (layout, light/dark, phone, keyboard, reduced motion).
- Pop-up interruption rules with the new slide height.
- `patchNotes` still holds a hidden v0.6 draft; it needs a version and date decision and `draft: false` at release.

---

# Port onto the 29 Dec repo (read this first)

The 29 Dec repo did not contain any of the What's New work above (it still had the 140-character composer), and its migrations 0146 and 0147 are now other files (Wheel category pools, In Between call raise). So everything here is applied on top of that repo and the three news migrations are renumbered:

| Was | Is now |
|---|---|
| 0146 longer messages | **0148_news_posts_longer_message.sql** |
| 0147 Discord feed | **0149_news_discord.sql** |
| 0148 picture, pin, 5000 | **0150_news_banner_pin_longer.sql** |

Apply them in that order. Nothing else in this folder is touched except `frontend/src/styles/global.css`, where the new `wn-*` rules are added after the existing What's New block (the rest of your CSS is as you sent it).

## Added in the port
- Two more post icons, from the canvas comments: **Debbie (the smiling computer, with the blush)** and **Level**. Files: `public/news-icons/debbie-mark.png` (192 px, the 32-grid master) and `buddy-level.png`. New `components/NewsIcon.tsx` draws either, so the Highlights page, the pop-up and the Admin preview all use it. The Discord icon list in `_shared/newsDiscord.ts` has both.
- `lib/safeHref.ts` (links in posts: https and in-app paths only).

## Checked in this port
- `npx tsc -b` clean, `npx oxlint` no warnings in these files (only older ones elsewhere), `npm run build` passes, all on your 29 Dec repo.
- Migrations 0111, 0148, 0149, 0150 applied in order on a scratch Postgres 16 with stubs; the create/limit/pin/banner tests passed again.

## Not checked
- No browser check of the new Highlights page, pop-up or Admin composer; no check against your live database; no Discord post.

---

# Update: @tester (and other roles) as real Discord mentions (29 Dec)

A post can say `@tester` and Discord now shows it as the role mention. It is turned into a mention only for names listed in `news_discord_settings.mention_roles` (name in lower case -> Discord role id). Any other `@word` (including `@everyone`) stays plain text. The mention is shown highlighted inside the embed and does **not** notify anyone (the send still has `allowed_mentions: { parse: [] }`). In the app itself it is just text.

- New: `supabase/migrations/0151_news_discord_role_mentions.sql` (adds the `mention_roles` column; needs 0149)
- Edited: `supabase/functions/_shared/newsDiscord.ts` (used by both functions, so redeploy both)

Set-up: run 0151, set the role id (Discord: Server Settings > Roles > right-click the role > Copy Role ID, Developer Mode on):
```sql
update public.news_discord_settings set mention_roles = '{"tester": "<the tester role id>"}'::jsonb where id;
```
Redeploy `admin-news-posts` and `news-discord-sync`. A message that is already in the channel changes when its post is next saved (an edit bumps the version, and the schedule updates the same Discord message).

Checked: the replacement, in node: `@tester`, bold, caps and the start of a line become mentions; `a@tester.com`, `@everyone`, unknown names and `@` inside a link address are left alone. Not checked: a live send.

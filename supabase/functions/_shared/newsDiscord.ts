// Posts What's new posts to the Discord news channel (migration 0149). Shared by:
//   * admin-news-posts  (right after an Admin saves, so a post that is live now goes out at once)
//   * news-discord-sync (the schedule, every few minutes: scheduled posts that have gone live, and retries)
// One embed per post: the title, the message, a small icon, the picture if one was chosen, and a link to where it opens. No mentions: nobody is pinged.
// A post is sent once and remembered (message id). Later edits update that same message. Ending a post leaves it in the channel.

// deno-lint-ignore no-explicit-any
type Admin = any;

const DISCORD = "https://discord.com/api/v10";
const TERRACOTTA = 0xb5573a;

const OPENS: Record<string, { path: string; label: string }> = {
  home: { path: "/", label: "Home" },
  buddy_calendar: { path: "/events", label: "Buddy Calendar" },
  games: { path: "/games", label: "Games" },
  boards: { path: "/boards", label: "Buddy Boards" },
  desk_finds: { path: "/deskfinds", label: "Desk Finds" },
  common_room: { path: "/common-room", label: "The Common Room" },
  keep_the_desk_lit: { path: "/keep-the-desk-lit", label: "Keep the Desk Lit" },
  thank_you_board: { path: "/thank-you-board", label: "The Thank-You Board" },
  buddybook: { path: "/buddybook", label: "Buddybook" },
  my_desk: { path: "/my-desk", label: "My Desk" },
  notifications: { path: "/notifications", label: "Notifications" },
};
// Icons that have a picture file in frontend/public/news-icons/. Anything else falls back to the note icon.
const ICONS = new Set([
  "note-for-debbie", "buddy-calendar", "desk-finds", "buddybook", "buddy-streak", "deskbits", "keep-the-desk-lit", "common-room",
  "game-daily-puzzle", "buddy-clubs", "section-side-quests", "reality-break", "home", "buddy-level", "debbie-mark",
]);

// Pictures with a file in frontend/public/news-banners/ (migration 0150 holds the same list). Anything else sends no picture.
const BANNERS = new Set(["welcome", "games", "today", "weekly", "levels", "updates"]);
// A Discord embed description holds 4096 characters. A longer post is cut at a paragraph and points to the app for the rest.
const DESC_MAX = 4096;

export type NewsRow = { id: string; title: string; message: string; opens: string; icon: string; banner?: string | null; button_label?: string | null; version: number; starts_at: string | null; published_at: string | null };

/** App links become full links, https links stay, anything else shows as its plain label. */
/** Role ids named as @name in the message, in order, no repeats. These are the roles a new post pings. */
export function mentionedRoleIds(message: string, roles: Record<string, string> = {}): string[] {
  const ids: string[] = [];
  for (const m of message.matchAll(/(^|[^\w<@&/])@([A-Za-z0-9_-]{2,32})(?![\w-])/g)) {
    const id = roles[m[2].toLowerCase()];
    if (id && /^[0-9]{5,25}$/.test(id) && !ids.includes(id)) ids.push(id);
  }
  return ids.slice(0, 5);
}

export function toDiscordMarkdown(message: string, base: string, roles: Record<string, string> = {}): string {
  // "@tester" becomes a role mention, only for names set in news_discord_settings.mention_roles (a Discord role id).
  const withRoles = message.replace(/(^|[^\w<@&/])@([A-Za-z0-9_-]{2,32})(?![\w-])/g, (m, pre: string, name: string) => {
    const id = roles[name.toLowerCase()];
    return id && /^[0-9]{5,25}$/.test(id) ? `${pre}<@&${id}>` : m;
  });
  return withRoles.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (_m, label: string, href: string) => {
    if (/^\/(?![/\\])/.test(href)) return `[${label}](${base}${href})`;
    try {
      const u = new URL(href);
      return u.protocol === "https:" ? `[${label}](${u.href})` : label;
    } catch {
      return label;
    }
  });
}

export function buildEmbed(p: NewsRow, base: string, roles: Record<string, string> = {}): Record<string, unknown> {
  const dest = OPENS[p.opens];
  const openLine = ""; // the "Open ..." link is now a real button under the card (buildComponents)
  let body = toDiscordMarkdown(p.message, base, roles);
  if (body.length + openLine.length > DESC_MAX) {
    const tail = `\n\n…\n[Read the rest in Debbie](${base}/whats-new)`;
    const room = DESC_MAX - openLine.length - tail.length;
    let cut = body.slice(0, room);
    const para = cut.lastIndexOf("\n\n");
    if (para > room * 0.5) cut = cut.slice(0, para);
    // Never leave half of a **bold** or [link](...) behind.
    cut = cut.replace(/\[[^\]\n]*$/, "").replace(/\[[^\]\n]+\]\([^)\n]*$/, "");
    if ((cut.match(/\*\*/g) ?? []).length % 2 === 1) cut = cut.slice(0, cut.lastIndexOf("**"));
    body = cut.trimEnd() + tail;
  }
  const description = (body + openLine).slice(0, DESC_MAX);
  const icon = ICONS.has(p.icon) ? p.icon : "note-for-debbie";
  const embed: Record<string, unknown> = {
    title: p.title.slice(0, 256),
    description,
    color: TERRACOTTA,
    thumbnail: { url: `${base}/news-icons/${icon}.png` },
    footer: { text: "What’s new in Debbie" },
    timestamp: p.starts_at ?? p.published_at ?? undefined,
  };
  if (p.banner && BANNERS.has(p.banner)) embed.image = { url: `${base}/news-banners/${p.banner}.png` };
  return embed;
}

/** A link button under the card. Embeds cannot hold buttons, so it rides on the message. A label set on the post wins; otherwise it reads "Open <where it opens>". */
export function buildComponents(p: NewsRow, base: string): Record<string, unknown>[] {
  const dest = OPENS[p.opens];
  if (!dest) return [];
  const custom = (p.button_label ?? "").trim();
  const label = custom || `Open ${dest.label}`;
  return [{ type: 1, components: [{ type: 2, style: 5, label: label.slice(0, 80), url: `${base}${dest.path}` }] }];
}

async function discord(method: "POST" | "PATCH", path: string, token: string, body: unknown): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    return await fetch(`${DISCORD}${path}`, {
      method,
      headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

export type SyncResult = { status: "off" | "no_channel" | "no_base_url" | "no_bot_token" | "ok"; posted: number; edited: number; failed: number };

/** Sends what is due. `only` limits it to one post. Never throws for a Discord problem: it records a short code and returns. */
export async function syncNewsDiscord(admin: Admin, only?: string): Promise<SyncResult> {
  const out: SyncResult = { status: "ok", posted: 0, edited: 0, failed: 0 };
  const { data: s, error: sErr } = await admin.from("news_discord_settings").select("is_enabled,channel_id,app_base_url,mention_roles").eq("id", true).single();
  if (sErr) throw sErr;
  const roles = (s.mention_roles && typeof s.mention_roles === "object" ? s.mention_roles : {}) as Record<string, string>;
  const token = Deno.env.get("DISCORD_BOT_TOKEN");
  if (!s.is_enabled) return { ...out, status: "off" };
  if (!s.channel_id) return { ...out, status: "no_channel" };
  if (!s.app_base_url) return { ...out, status: "no_base_url" };
  if (!token) return { ...out, status: "no_bot_token" };
  const base = String(s.app_base_url).replace(/\/+$/, "");

  const { data: due, error: dErr } = await admin.rpc("news_discord_due", { p_only: only ?? null });
  if (dErr) throw dErr;

  for (const d of (due ?? []) as { post_id: string; message_id: string | null }[]) {
    const { data: claimed } = await admin.rpc("news_discord_claim", { p_id: d.post_id });
    if (!claimed) continue;
    const { data: post } = await admin.from("news_posts").select("id,title,message,opens,icon,banner,button_label,version,starts_at,published_at").eq("id", d.post_id).single();
    if (!post) continue;
    const fail = async (code: string) => {
      await admin.from("news_discord_posts").update({ error_code: code, claim_until: null, updated_at: new Date().toISOString() }).eq("post_id", d.post_id);
      console.error("news-discord failed:", code);
      out.failed += 1;
    };
    try {
      const embeds = [buildEmbed(post as NewsRow, base, roles)];
      const components = buildComponents(post as NewsRow, base);
      if (!d.message_id) {
        // First send only: the roles named in the post are pinged from the message text above the card.
        // Mentions inside a card never notify, and an edit never notifies, so later edits stay quiet.
        const ping = mentionedRoleIds(String(post.message ?? ""), roles);
        const payload = ping.length
          ? { content: ping.map((id) => `<@&${id}>`).join(" "), embeds, components, allowed_mentions: { parse: [], roles: ping } }
          : { embeds, components, allowed_mentions: { parse: [] } };
        const res = await discord("POST", `/channels/${s.channel_id}/messages`, token, payload);
        if (!res.ok) { await fail(res.status === 429 ? "rate_limited" : `http_${res.status}`); continue; }
        const msg = (await res.json().catch(() => null)) as { id?: string } | null;
        if (!msg?.id) { await fail("no_message_id"); continue; }
        // Saved straight away so a later run can never send it twice.
        await admin.from("news_discord_posts").update({
          message_id: msg.id, posted_at: new Date().toISOString(), synced_version: post.version, error_code: null, claim_until: null, updated_at: new Date().toISOString(),
        }).eq("post_id", d.post_id);
        out.posted += 1;
      } else {
        const res = await discord("PATCH", `/channels/${s.channel_id}/messages/${d.message_id}`, token, { embeds, components, allowed_mentions: { parse: [] } });
        if (res.status === 404) {
          // The message was deleted in Discord. Leave it be: do not post again, just stop trying.
          await admin.from("news_discord_posts").update({ synced_version: post.version, error_code: "message_gone", claim_until: null }).eq("post_id", d.post_id);
          continue;
        }
        if (!res.ok) { await fail(res.status === 429 ? "rate_limited" : `http_${res.status}`); continue; }
        await admin.from("news_discord_posts").update({ synced_version: post.version, error_code: null, claim_until: null, updated_at: new Date().toISOString() }).eq("post_id", d.post_id);
        out.edited += 1;
      }
    } catch {
      await fail("network");
    }
  }
  return out;
}

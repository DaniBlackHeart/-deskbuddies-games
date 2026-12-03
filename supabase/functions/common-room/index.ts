// common-room
// The Common Room feed (migration 0098; claude/Debbie_Common_Room_Decisions_2026-11-21.md).
// Members only (requireMember). The browser never reads or writes the common_room_* tables.
//   { action: "feed", kind?, before?, limit? }       -> { kinds (with allowed, discord_ready), posts, next_before, posts_today, daily_limit, is_staff }
//   { action: "post", kind, text, request_id, photo_b64?, photo_alt? } -> { status: "created" | "duplicate", post_id, discord: "sent" | "not_yet" }
//        photo_b64 = one JPEG (3 MB max), base64. Saved in the private common-room-photos bucket (migration 0101).
//   { action: "react", post_id, reaction, on }        -> { counts, mine }  (reactions earn nothing)
//   Staff only (a Mod or an Admin):
//   { action: "hide" | "unhide", post_id, reason }    -> { ok: true }  site only; the Discord message is not touched; logged
//   { action: "retry_delivery", post_id }             -> { discord: "sent" | "not_yet" }
//
// The server decides everything that matters: membership, the level a kind needs, the daily limit,
// duplicates (request_id), and which Discord channel a kind goes to. The browser only names a kind.
// Discord delivery is off until common_room_settings.delivery_enabled is turned on AND the kind has a channel
// ID. Until then a post is saved and shown here, and says so. Mentions are always suppressed, and the bot
// token and Discord's response bodies never leave this function.
// Posts pay nothing. Private data (journals, goals, balances) is never part of a post.

import { jsonResponse, handleOptions, getAdminClient, requireMember } from "../_shared/utils.ts";

type Admin = ReturnType<typeof getAdminClient>;

const DISCORD = "https://discord.com/api/v10";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REACTIONS = ["cheer", "metoo", "cozy", "proud"] as const;
const PAGE = 20;
const BUCKET = "common-room-photos";
const PHOTO_MAX_BYTES = 3 * 1024 * 1024;
const SIGNED_SECONDS = 2 * 60 * 60;

declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void } | undefined;

const MESSAGES: Record<string, string> = {
  bad_kind: "Pick a kind from the list.",
  bad_text: "Write a little something first (up to 500 characters).",
  locked: "That kind is not open to your level yet.",
  limit: "You have reached today's posting limit. Try again tomorrow.",
  not_member: "Membership required.",
  bad_reason: "Please add a short reason (3 to 200 characters).",
  missing: "That post is no longer here.",
  same: "Nothing changed: it was already in that state.",
  bad_action: "That action is not available.",
  bad_photo: "That photo could not be used. Try another one.",
  photo_big: "That photo is too big. Try a smaller one.",
};

async function must<T>(p: PromiseLike<{ data: unknown; error: unknown }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw error;
  return data as T;
}

/** Escapes Discord markdown in a display name so it cannot restyle the message. */
const plainName = (s: string) => s.replace(/[\\*_~`|>#\[\]()]/g, "\\$&").slice(0, 60);

type PostRow = {
  id: string; user_id: string; kind: string; body: string; created_at: string;
  discord_status: string; discord_channel_id: string | null; discord_message_id: string | null; discord_thread_id: string | null;
  photo_path?: string | null; photo_alt?: string | null;
};

/** Decodes base64 to bytes, or null when it is not valid base64. */
function fromBase64(b64: string): Uint8Array | null {
  try {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch { return null; }
}
/** A real JPEG starts FF D8 FF and ends FF D9. The type the browser claims is never trusted. */
const looksLikeJpeg = (b: Uint8Array) =>
  b.length > 1000 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff && b[b.length - 2] === 0xff && b[b.length - 1] === 0xd9;

/** Removes queued photos from storage (the purge queues them). Safe to run often: a few at a time. */
async function sweepPhotoTrash(admin: Admin): Promise<void> {
  try {
    const rows = await must<{ path: string }[]>(admin.from("common_room_photo_trash").select("path").order("queued_at").limit(25));
    if (rows.length === 0) return;
    const paths = rows.map((r) => r.path);
    const { error } = await admin.storage.from(BUCKET).remove(paths);
    if (error) { console.error("common-room photo sweep failed"); return; }
    await admin.from("common_room_photo_trash").delete().in("path", paths);
  } catch { console.error("common-room photo sweep failed"); }
}

/**
 * Sends one post to its Discord channel, once. Returns "sent" or "not_yet".
 * Not sent (and no claim taken) when the switch is off or the kind has no channel.
 * A failure is saved as a short code and the post stays on the site; staff can retry.
 */
async function deliver(admin: Admin, postId: string): Promise<"sent" | "not_yet"> {
  const settings = await must<{ delivery_enabled: boolean }>(
    admin.from("common_room_settings").select("delivery_enabled").eq("id", true).single(),
  );
  const post = await must<(PostRow & { status: string }) | null>(
    admin.from("common_room_posts").select("id,user_id,kind,body,status,created_at,discord_status,discord_channel_id,discord_message_id,discord_thread_id,photo_path,photo_alt").eq("id", postId).maybeSingle(),
  );
  if (!post || post.status !== "visible") return "not_yet";
  if (post.discord_status === "sent") return "sent";
  const kind = await must<{ label: string; discord_channel_id: string | null } | null>(
    admin.from("common_room_kinds").select("label,discord_channel_id").eq("key", post.kind).maybeSingle(),
  );
  const token = Deno.env.get("DISCORD_BOT_TOKEN");
  if (!settings.delivery_enabled || !kind?.discord_channel_id || !token) return "not_yet";

  const claimed = await must<boolean>(admin.rpc("common_room_claim_delivery", { p_post: postId }));
  if (!claimed) return "not_yet"; // someone else is sending it, or it just went

  const author = await must<{ username: string } | null>(
    admin.from("profiles").select("username").eq("id", post.user_id).maybeSingle(),
  );
  const name = plainName(author?.username ?? "A member");
  const channel = kind.discord_channel_id;
  const headers = { Authorization: `Bot ${token}`, "Content-Type": "application/json" };
  const fail = async (code: string) => {
    await admin.from("common_room_posts").update({ discord_status: "failed", discord_error: code }).eq("id", postId);
    console.error("common-room delivery failed:", code);
    return "not_yet" as const;
  };

  try {
    // The embed. With a photo, the picture rides along as an attachment so Discord keeps its own copy.
    const embed: Record<string, unknown> = {
      title: kind.label,
      description: post.body,
      color: 0xB5573A, // terracotta
      author: { name: `from ${name}` },
      footer: { text: "Posted in the Common Room from the site. Members only." },
      timestamp: post.created_at,
    };
    const payload: Record<string, unknown> = {
      embeds: [embed],
      allowed_mentions: { parse: [] }, // member text can never ping anyone
    };
    let photo: Blob | null = null;
    if (post.photo_path) {
      const dl = await admin.storage.from(BUCKET).download(post.photo_path);
      if (dl.error || !dl.data) return await fail("photo_missing");
      photo = dl.data;
      embed.image = { url: "attachment://photo.jpg" };
      payload.attachments = [{ id: 0, filename: "photo.jpg", ...(post.photo_alt ? { description: post.photo_alt } : {}) }];
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    let init: RequestInit;
    if (photo) {
      const form = new FormData();
      form.append("payload_json", JSON.stringify(payload));
      form.append("files[0]", photo, "photo.jpg");
      init = { method: "POST", headers: { Authorization: headers.Authorization }, signal: ctrl.signal, body: form };
    } else {
      init = { method: "POST", headers, signal: ctrl.signal, body: JSON.stringify(payload) };
    }
    const res = await fetch(`${DISCORD}/channels/${channel}/messages`, init).finally(() => clearTimeout(timer));
    if (!res.ok) return await fail(res.status === 429 ? "rate_limited" : `http_${res.status}`);
    const msg = await res.json().catch(() => null) as { id?: string } | null;
    if (!msg?.id) return await fail("no_message_id");

    // Replies live in a thread under the post. If the thread cannot be made, the post is still delivered.
    let threadId: string | null = null;
    try {
      const t = await fetch(`${DISCORD}/channels/${channel}/messages/${msg.id}/threads`, {
        method: "POST",
        headers,
        body: JSON.stringify({ name: `${kind.label}: ${name}`.replace(/\\/g, "").slice(0, 100), auto_archive_duration: 1440 }),
      });
      if (t.ok) threadId = ((await t.json().catch(() => null)) as { id?: string } | null)?.id ?? null;
    } catch { /* ignore */ }

    await admin.from("common_room_posts").update({
      discord_status: "sent", discord_channel_id: channel, discord_message_id: msg.id, discord_thread_id: threadId, discord_error: null,
    }).eq("id", postId);
    return "sent";
  } catch (e) {
    return await fail((e as Error)?.name === "AbortError" ? "timeout" : "network");
  }
}

Deno.serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  const auth = await requireMember(req);
  if ("error" in auth) return auth.error;
  const { user, profile } = auth;
  const isStaff = !!(profile.is_mod || profile.is_admin);

  try {
    const body = await req.json().catch(() => ({}));
    const admin = getAdminClient();
    const action = body?.action;

    // ---------------------------------------------------------------- feed
    if (action === "feed") {
      const limit = Math.min(Math.max(Number.isInteger(body.limit) ? body.limit : PAGE, 1), 30);
      const before = typeof body.before === "string" && !Number.isNaN(Date.parse(body.before)) ? body.before : null;
      const kindFilter = typeof body.kind === "string" && /^[a-z]{2,12}$/.test(body.kind) ? body.kind : null;

      const level = await must<number>(admin.rpc("member_level", { p_user: user.id }));
      const kindRows = await must<{ key: string; label: string; channel_label: string; min_level: number; discord_channel_id: string | null }[]>(
        admin.from("common_room_kinds").select("key,label,channel_label,min_level,discord_channel_id").eq("is_active", true).order("sort_order"),
      );
      const sendingOn = (await must<{ delivery_enabled: boolean }>(
        admin.from("common_room_settings").select("delivery_enabled").eq("id", true).single(),
      )).delivery_enabled;
      // discord_ready: a post of this kind will really be sent to Discord (switch on and a channel set).
      // The channel ID itself never leaves the server.
      const kinds = kindRows.map((k) => ({
        key: k.key, label: k.label, channel_label: k.channel_label,
        allowed: level >= k.min_level, discord_ready: sendingOn && !!k.discord_channel_id,
      }));
      const byKey = new Map(kindRows.map((k) => [k.key, k]));

      // Members only see the last feed_days. Older posts stay until the nightly purge so staff can still review reports.
      const cfg = await must<{ feed_days: number }>(
        admin.from("common_room_settings").select("feed_days").eq("id", true).single(),
      );
      const feedSince = new Date(Date.now() - cfg.feed_days * 86_400_000).toISOString();

      let q = admin
        .from("common_room_posts")
        .select("id,user_id,kind,body,created_at,discord_status,discord_channel_id,discord_message_id,discord_thread_id,photo_path,photo_alt")
        .eq("status", "visible")
        .gte("created_at", feedSince)
        .order("created_at", { ascending: false })
        .limit(limit + 1);
      if (before) q = q.lt("created_at", before);
      if (kindFilter) q = q.eq("kind", kindFilter);
      const rows = await must<PostRow[]>(q);
      const more = rows.length > limit;
      const page = rows.slice(0, limit);

      const ids = page.map((p) => p.id);
      const authorIds = [...new Set(page.map((p) => p.user_id))];
      const authors = authorIds.length
        ? await must<{ id: string; username: string; avatar_url: string | null }[]>(
            admin.from("profiles").select("id,username,avatar_url").in("id", authorIds),
          )
        : [];
      const authorBy = new Map(authors.map((a) => [a.id, a]));
      const rx = ids.length
        ? await must<{ post_id: string; user_id: string; reaction: string }[]>(
            admin.from("common_room_reactions").select("post_id,user_id,reaction").in("post_id", ids),
          )
        : [];
      const counts = new Map<string, Record<string, number>>();
      const mine = new Map<string, string[]>();
      for (const r of rx) {
        const c = counts.get(r.post_id) ?? { cheer: 0, metoo: 0, cozy: 0, proud: 0 };
        c[r.reaction] = (c[r.reaction] ?? 0) + 1;
        counts.set(r.post_id, c);
        if (r.user_id === user.id) mine.set(r.post_id, [...(mine.get(r.post_id) ?? []), r.reaction]);
      }

      // Short-lived signed links for the photos on this page (the bucket itself is private).
      const photoPaths = page.map((p) => p.photo_path).filter((x): x is string => !!x);
      const signed = new Map<string, string>();
      if (photoPaths.length) {
        const { data: urls } = await admin.storage.from(BUCKET).createSignedUrls(photoPaths, SIGNED_SECONDS);
        for (const u of urls ?? []) if (u.path && u.signedUrl) signed.set(u.path, u.signedUrl);
      }
      // Clear out photos of purged posts a few at a time, without making the feed wait.
      const sweep = sweepPhotoTrash(admin);
      if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(sweep); else await sweep;

      const guild = Deno.env.get("DISCORD_GUILD_ID");
      const posts = page.map((p) => {
        const a = authorBy.get(p.user_id);
        const sent = p.discord_status === "sent" && p.discord_channel_id && guild;
        const url = sent
          ? p.discord_thread_id
            ? `https://discord.com/channels/${guild}/${p.discord_thread_id}`
            : `https://discord.com/channels/${guild}/${p.discord_channel_id}/${p.discord_message_id}`
          : null;
        return {
          id: p.id,
          kind: p.kind,
          text: p.body,
          created_at: p.created_at,
          author: { name: a?.username ?? "A member", avatar_url: a?.avatar_url ?? null },
          is_mine: p.user_id === user.id,
          counts: counts.get(p.id) ?? { cheer: 0, metoo: 0, cozy: 0, proud: 0 },
          mine: mine.get(p.id) ?? [],
          discord: { on_discord: !!sent, channel_label: byKey.get(p.kind)?.channel_label ?? null, url },
          photo: p.photo_path && signed.get(p.photo_path) ? { url: signed.get(p.photo_path)!, alt: p.photo_alt ?? null } : null,
        };
      });

      const settings = await must<{ daily_post_limit: number | null }>(
        admin.from("common_room_settings").select("daily_post_limit").eq("id", true).single(),
      );
      const postsToday = await must<number>(admin.rpc("common_room_posts_today", { p_user: user.id }));

      return jsonResponse({
        kinds,
        posts,
        next_before: more ? page[page.length - 1].created_at : null,
        posts_today: postsToday,
        daily_limit: settings.daily_post_limit,   // null = no limit
        feed_days: cfg.feed_days,
        is_staff: isStaff,
      });
    }

    // ---------------------------------------------------------------- post
    if (action === "post") {
      if (typeof body.kind !== "string" || typeof body.text !== "string" || typeof body.request_id !== "string" || !UUID.test(body.request_id)) {
        return jsonResponse({ error: MESSAGES.bad_text }, 400);
      }
      // Optional photo: checked, then saved BEFORE the post, so a post never points at a missing file.
      let photoPath: string | null = null;
      let photoAlt: string | null = null;
      if (body.photo_b64 !== undefined && body.photo_b64 !== null) {
        if (typeof body.photo_b64 !== "string" || body.photo_b64.length > Math.ceil(PHOTO_MAX_BYTES * 1.4)) {
          return jsonResponse({ error: MESSAGES.photo_big, status: "photo_big" }, 400);
        }
        const bytes = fromBase64(body.photo_b64);
        if (!bytes || !looksLikeJpeg(bytes)) return jsonResponse({ error: MESSAGES.bad_photo, status: "bad_photo" }, 400);
        if (bytes.length > PHOTO_MAX_BYTES) return jsonResponse({ error: MESSAGES.photo_big, status: "photo_big" }, 400);
        if (typeof body.photo_alt === "string" && body.photo_alt.trim()) photoAlt = body.photo_alt.trim().slice(0, 120);
        photoPath = `${user.id}/${body.request_id.toLowerCase()}.jpg`;
        const up = await admin.storage.from(BUCKET).upload(photoPath, bytes, { contentType: "image/jpeg", upsert: true });
        if (up.error) {
          console.error("common-room photo upload failed");
          return jsonResponse({ error: MESSAGES.bad_photo, status: "bad_photo" }, 400);
        }
      }
      const r = await must<{ status: string; post_id?: string }>(
        admin.rpc("common_room_create_post", {
          p_user: user.id, p_kind: body.kind, p_body: body.text, p_request: body.request_id,
          p_photo_path: photoPath, p_photo_alt: photoAlt,
        }),
      );
      if (r.status !== "created" && r.status !== "duplicate") {
        if (photoPath) await admin.storage.from(BUCKET).remove([photoPath]); // no post, so no orphan file
        return jsonResponse({ error: MESSAGES[r.status] ?? "Something went wrong.", status: r.status }, r.status === "limit" ? 429 : 400);
      }
      const discord = await deliver(admin, r.post_id!);
      return jsonResponse({ status: r.status, post_id: r.post_id, discord });
    }

    // ---------------------------------------------------------------- react
    if (action === "react") {
      if (typeof body.post_id !== "string" || !UUID.test(body.post_id) || !REACTIONS.includes(body.reaction) || typeof body.on !== "boolean") {
        return jsonResponse({ error: "bad request" }, 400);
      }
      const reactDays = (await must<{ feed_days: number }>(
        admin.from("common_room_settings").select("feed_days").eq("id", true).single(),
      )).feed_days;
      const post = await must<{ id: string } | null>(
        admin.from("common_room_posts").select("id").eq("id", body.post_id).eq("status", "visible")
          .gte("created_at", new Date(Date.now() - reactDays * 86_400_000).toISOString()).maybeSingle(),
      );
      if (!post) return jsonResponse({ error: MESSAGES.missing }, 404);
      if (body.on) {
        const { error } = await admin
          .from("common_room_reactions")
          .upsert({ post_id: body.post_id, user_id: user.id, reaction: body.reaction }, { onConflict: "post_id,user_id,reaction", ignoreDuplicates: true });
        if (error) throw error;
      } else {
        const { error } = await admin
          .from("common_room_reactions").delete()
          .eq("post_id", body.post_id).eq("user_id", user.id).eq("reaction", body.reaction);
        if (error) throw error;
      }
      const rx = await must<{ user_id: string; reaction: string }[]>(
        admin.from("common_room_reactions").select("user_id,reaction").eq("post_id", body.post_id),
      );
      const counts: Record<string, number> = { cheer: 0, metoo: 0, cozy: 0, proud: 0 };
      for (const r of rx) counts[r.reaction] = (counts[r.reaction] ?? 0) + 1;
      return jsonResponse({ counts, mine: rx.filter((r) => r.user_id === user.id).map((r) => r.reaction) });
    }

    // ---------------------------------------------------------------- staff
    if (action === "hide" || action === "unhide") {
      if (!isStaff) return jsonResponse({ error: "Staff access required" }, 403);
      if (typeof body.post_id !== "string" || !UUID.test(body.post_id)) return jsonResponse({ error: "bad request" }, 400);
      const r = await must<{ status: string }>(
        admin.rpc("common_room_moderate", { p_actor: user.id, p_post: body.post_id, p_action: action, p_reason: String(body.reason ?? "") }),
      );
      if (r.status !== "ok") return jsonResponse({ error: MESSAGES[r.status] ?? "Something went wrong.", status: r.status }, 400);
      return jsonResponse({ ok: true });
    }

    if (action === "retry_delivery") {
      if (!isStaff) return jsonResponse({ error: "Staff access required" }, 403);
      if (typeof body.post_id !== "string" || !UUID.test(body.post_id)) return jsonResponse({ error: "bad request" }, 400);
      return jsonResponse({ discord: await deliver(admin, body.post_id) });
    }

    return jsonResponse({ error: "unknown action" }, 400);
  } catch (e) {
    console.error("common-room failed:", (e as Error)?.message ?? "error");
    return jsonResponse({ error: "Something went wrong." }, 500);
  }
});

// admin-news-posts
// Admin-only "What's new" posts (migration 0111). Checked on the server on every call. Plain text only; posts go to everyone.
//   { action: "list" }                                              -> { posts: [...] }  (state: draft | scheduled | live | ended)
//   { action: "history", id }                                       -> { history: [...] }
//   { action: "save", id?, post: {title, message, opens, icon, banner, pinned, button_label, starts_at, ends_at}, expected_version?, publish?, reason }
//                                                                   -> { ok: true, id, discord }  (post.post_to_discord true also sends it to the Discord channel once live)
//   { action: "withdraw", id, expected_version, reason }            -> { ok: true }  (live: ends now; scheduled: back to a draft)
// A save of an existing post sends expected_version. If another Admin changed it meanwhile, nothing is written and the reply is
// { ok: false, conflict: true, current, last } (HTTP 200). Nothing is ever deleted.

import { jsonResponse, handleOptions, getAdminClient, requireAdmin } from "../_shared/utils.ts";
import { syncNewsDiscord } from "../_shared/newsDiscord.ts";

const MESSAGES: Record<string, string> = {
  bad_reason: "Please add a short reason (3 to 200 characters).",
  bad_input: "Those values aren’t allowed. Check the limits shown next to each field.",
  bad_times: "The end time must be after the start time, and in the future.",
  gone: "That post wasn’t found.",
  same: "Nothing changed: those are already the current values.",
  ended: "That post has ended, so it can’t be edited. Start a new draft instead.",
  not_live: "Only a live or scheduled post can be withdrawn.",
  stale: "This page is out of date. Reload it and try again.",
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const obj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

Deno.serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  const auth = await requireAdmin(req);
  if ("error" in auth) return auth.error;
  const me = auth.user.id;

  try {
    const body = await req.json().catch(() => ({}));
    const admin = getAdminClient();
    const reason = String(body?.reason ?? "");
    const id = typeof body?.id === "string" && UUID.test(body.id) ? body.id : null;

    if (body?.action === "list") {
      const { data, error } = await admin.rpc("staff_news_list");
      if (error) throw error;
      return jsonResponse(data);
    }

    if (body?.action === "history") {
      if (!id) return jsonResponse({ error: MESSAGES.bad_input }, 400);
      const { data, error } = await admin.rpc("staff_news_history", { p_id: id });
      if (error) throw error;
      return jsonResponse(data);
    }

    if (body?.action === "save") {
      const post = obj(body.post);
      if (!post || (body.id !== undefined && body.id !== null && !id)) return jsonResponse({ error: MESSAGES.bad_input }, 400);
      const ver = Number.isInteger(body.expected_version) ? (body.expected_version as number) : null;
      if (id && ver === null) return jsonResponse({ error: MESSAGES.stale }, 400);
      const { data, error } = await admin.rpc("staff_news_save", {
        p_actor: me, p_id: id, p_new: post, p_expected_version: ver, p_publish: body.publish === true, p_reason: reason,
      });
      if (error) throw error;
      const status = String(data?.status ?? "");
      if (status === "ok") {
        // A post that is live now and set to go to Discord is sent straight away. A failure here never undoes the save:
        // the schedule retries, and the Admin list shows the last error code.
        const newId = String(data?.id ?? id ?? "");
        let discord: string | null = null;
        try { const r = await syncNewsDiscord(admin, newId); discord = r.status === "ok" ? (r.failed > 0 ? "failed" : r.posted + r.edited > 0 ? "sent" : "waiting") : r.status; } catch { discord = "failed"; }
        return jsonResponse({ ok: true, id: newId, discord });
      }
      if (status === "conflict") return jsonResponse({ ok: false, conflict: true, current: data?.current ?? null, last: data?.last ?? null });
      return jsonResponse({ error: MESSAGES[status] ?? "That didn’t work." }, status === "gone" ? 404 : status === "same" || status === "ended" ? 409 : 400);
    }

    if (body?.action === "withdraw") {
      const ver = Number.isInteger(body.expected_version) ? (body.expected_version as number) : null;
      if (!id || ver === null) return jsonResponse({ error: MESSAGES.stale }, 400);
      const { data, error } = await admin.rpc("staff_news_withdraw", { p_actor: me, p_id: id, p_expected_version: ver, p_reason: reason });
      if (error) throw error;
      const status = String(data?.status ?? "");
      if (status === "ok") return jsonResponse({ ok: true });
      if (status === "conflict") return jsonResponse({ ok: false, conflict: true, current: data?.current ?? null, last: data?.last ?? null });
      return jsonResponse({ error: MESSAGES[status] ?? "That didn’t work." }, status === "gone" ? 404 : status === "not_live" ? 409 : 400);
    }

    return jsonResponse({ error: "unknown action" }, 400);
  } catch {
    console.error("admin-news-posts failed");
    return jsonResponse({ error: "Something went wrong." }, 500);
  }
});

// admin-side-quests
// Admin-only editing of the Side Quest pool (the wording and who each quest suits). Checked on the server on every call.
// What a quest pays is NOT here: it is edited in Economy settings (side_quest_spin, side_quest_done). See migration 0075.
//   { action: "list" }                                         -> { quests: [...], themes: [...] }  (counts only: dealt, done; never who)
//   { action: "save", key, quest: {name, what_to_do, theme, easier, social, photo_awkward, is_active},
//     expected: { same fields as the person saw }, reason }    -> { ok: true }  (also used to retire or restore: is_active)
//   { action: "add", quest: {name, what_to_do, theme, easier, social, photo_awkward, year_added?}, reason } -> { ok: true, key }
// A save sends "expected" (what the person was looking at). If another Admin changed the quest meanwhile, nothing is written and the reply is
// { ok: false, conflict: true, current, last } (HTTP 200). Nothing is ever deleted: a retired quest stops being dealt, and anyone who finished
// it keeps their stamp. The last active quest can't be retired.

import { jsonResponse, handleOptions, getAdminClient, requireAdmin } from "../_shared/utils.ts";

const MESSAGES: Record<string, string> = {
  bad_reason: "Please add a short reason (3 to 200 characters).",
  bad_input: "Those values aren’t allowed. Check the limits shown next to each field.",
  gone: "That quest wasn’t found.",
  same: "Nothing changed: those are already the current values.",
  stale: "This page is out of date. Reload it and try again.",
  last_active: "That’s the last active quest, so it can’t be retired. The wheel needs at least one.",
  exists: "A quest with that name already exists.",
};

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

    if (body?.action === "list") {
      const { data, error } = await admin.rpc("staff_quests_list");
      if (error) throw error;
      return jsonResponse(data);
    }

    if (body?.action === "save") {
      const quest = obj(body.quest);
      const expected = obj(body.expected);
      if (typeof body.key !== "string" || !quest) return jsonResponse({ error: MESSAGES.bad_input }, 400);
      if (!expected) return jsonResponse({ error: MESSAGES.stale }, 400);
      const { data, error } = await admin.rpc("staff_quest_update", {
        p_actor: me, p_key: body.key, p_new: quest, p_expected: expected, p_reason: reason,
      });
      if (error) throw error;
      const status = String(data?.status ?? "");
      if (status === "ok") return jsonResponse({ ok: true });
      if (status === "conflict") return jsonResponse({ ok: false, conflict: true, current: data?.current ?? null, last: data?.last ?? null });
      return jsonResponse({ error: MESSAGES[status] ?? "That didn’t work." }, status === "gone" ? 404 : status === "same" || status === "last_active" ? 409 : 400);
    }

    if (body?.action === "add") {
      const quest = obj(body.quest);
      if (!quest) return jsonResponse({ error: MESSAGES.bad_input }, 400);
      const { data, error } = await admin.rpc("staff_quest_add", { p_actor: me, p_new: quest, p_reason: reason });
      if (error) throw error;
      const status = String(data?.status ?? "");
      if (status === "ok") return jsonResponse({ ok: true, key: data?.key ?? null });
      return jsonResponse({ error: MESSAGES[status] ?? "That didn’t work." }, status === "exists" ? 409 : 400);
    }

    return jsonResponse({ error: "unknown action" }, 400);
  } catch {
    console.error("admin-side-quests failed");
    return jsonResponse({ error: "Something went wrong." }, 500);
  }
});

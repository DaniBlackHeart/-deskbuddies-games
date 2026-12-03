// admin-foundie
// Admin-only Founding Member places counter (migration 0113). Checked on the server on every call. No member-facing response returns the count or the cap.
//   { action: "overview" }                                                   -> { cap, claimed, left, today, window_now, windows, by_hand, latest }
//   { action: "set_window", n, opens_on, closes_on, expected: {opens_on, closes_on}, reason } -> { ok: true }   (dates are YYYY-MM-DD, Manila)
//   { action: "give", user_id? | discord_id?, reason }                       -> { ok: true }   a place by hand; counts against the cap
// A stale set_window writes nothing and replies { ok: false, conflict: true, current } (HTTP 200). A second try for the same person is refused
// ("already") and counted as a flag on their claim, never shown to the member.

import { jsonResponse, handleOptions, getAdminClient, requireAdmin } from "../_shared/utils.ts";

const MESSAGES: Record<string, string> = {
  bad_reason: "Please add a short reason (3 to 200 characters).",
  bad_input: "Those dates aren’t allowed. A window can’t close before it opens.",
  gone: "That window wasn’t found.",
  same: "Nothing changed: those are already the dates.",
  no_member: "No member found for that. Pick a member from the list, or use a Discord ID that has signed in to Debbie.",
  already: "That member already holds a place. The repeat try was noted.",
  none_left: "No places are left, so none can be given.",
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DISCORD_ID = /^\d{15,25}$/;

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

    if (body?.action === "overview") {
      const { data, error } = await admin.rpc("staff_foundie_overview");
      if (error) throw error;
      return jsonResponse(data);
    }

    if (body?.action === "set_window") {
      const ex = body?.expected && typeof body.expected === "object" ? body.expected as Record<string, unknown> : null;
      const ok = Number.isInteger(body?.n) && DAY.test(String(body?.opens_on)) && DAY.test(String(body?.closes_on)) && ex && DAY.test(String(ex.opens_on)) && DAY.test(String(ex.closes_on));
      if (!ok) return jsonResponse({ error: MESSAGES.bad_input }, 400);
      const { data, error } = await admin.rpc("staff_foundie_set_window", {
        p_actor: me, p_n: body.n, p_opens: body.opens_on, p_closes: body.closes_on, p_exp_opens: ex!.opens_on, p_exp_closes: ex!.closes_on, p_reason: reason,
      });
      if (error) throw error;
      const status = String(data?.status ?? "");
      if (status === "ok") return jsonResponse({ ok: true });
      if (status === "conflict") return jsonResponse({ ok: false, conflict: true, current: data?.current ?? null });
      return jsonResponse({ error: MESSAGES[status] ?? "That didn’t work." }, status === "gone" ? 404 : status === "same" ? 409 : 400);
    }

    if (body?.action === "give") {
      const uid = typeof body?.user_id === "string" && UUID.test(body.user_id) ? body.user_id : null;
      const did = typeof body?.discord_id === "string" && DISCORD_ID.test(body.discord_id.trim()) ? body.discord_id.trim() : null;
      if (!uid && !did) return jsonResponse({ error: MESSAGES.no_member }, 404);
      const { data, error } = await admin.rpc("staff_foundie_give", { p_actor: me, p_user: uid, p_discord: did, p_reason: reason });
      if (error) throw error;
      const status = String(data?.status ?? "");
      if (status === "ok") return jsonResponse({ ok: true });
      return jsonResponse({ error: MESSAGES[status] ?? "That didn’t work." }, status === "no_member" ? 404 : status === "already" || status === "none_left" ? 409 : 400);
    }

    return jsonResponse({ error: "unknown action" }, 400);
  } catch {
    console.error("admin-foundie failed");
    return jsonResponse({ error: "Something went wrong." }, 500);
  }
});

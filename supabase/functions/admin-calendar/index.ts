// admin-calendar
// Staff (Mods and Admins) tools for the Buddy Calendar events page (migration 0112). Checked on the server on every call.
//   { action: "list" }                                        -> { sync, events: [...], series: [...] }  (a host code is only ever "set" or "not set")
//   { action: "history", series_id }                          -> { history: [...] }
//   { action: "set_state", series_id, state, expected, reason } -> { ok: true }  (show or hide; member-organized series can't be shown yet)
//   { action: "code_view", series_id, reason }                -> { ok: true, code }  (logged with the reason)
//   { action: "code_set", series_id, code, reason }           -> { ok: true }  (empty code clears it)
// "Refresh now" is not here: the page calls the existing calendar function's refresh action, which already checks Mod access.
// A code is never written to the log. A hide/show with a stale "expected" writes nothing and replies { ok: false, conflict: true, current }.

import { jsonResponse, handleOptions, getAdminClient, requireStaff } from "../_shared/utils.ts";

const MESSAGES: Record<string, string> = {
  bad_reason: "Please add a short reason (3 to 200 characters).",
  bad_input: "A code is 3 to 40 characters.",
  gone: "That event wasn’t found.",
  same: "Nothing changed: that is already how it is.",
  no_code: "No code is set for this series.",
  member_next_release: "Member-organized events come in the next release, so this one can’t be shown yet.",
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  const auth = await requireStaff(req);
  if ("error" in auth) return auth.error;
  const me = auth.user.id;

  try {
    const body = await req.json().catch(() => ({}));
    const admin = getAdminClient();
    const reason = String(body?.reason ?? "");
    const seriesId = typeof body?.series_id === "string" && UUID.test(body.series_id) ? body.series_id : null;

    if (body?.action === "list") {
      const { data, error } = await admin.rpc("staff_calendar_list");
      if (error) throw error;
      return jsonResponse(data);
    }
    if (!seriesId) return jsonResponse({ error: "series_id is required" }, 400);

    if (body?.action === "history") {
      const { data, error } = await admin.rpc("staff_calendar_history", { p_series: seriesId });
      if (error) throw error;
      return jsonResponse(data);
    }

    if (body?.action === "set_state") {
      const { data, error } = await admin.rpc("staff_calendar_set_state", {
        p_actor: me, p_series: seriesId, p_state: String(body?.state ?? ""), p_expected: String(body?.expected ?? ""), p_reason: reason,
      });
      if (error) throw error;
      const status = String(data?.status ?? "");
      if (status === "ok") return jsonResponse({ ok: true });
      if (status === "conflict") return jsonResponse({ ok: false, conflict: true, current: data?.current ?? null });
      return jsonResponse({ error: MESSAGES[status] ?? "That didn’t work." }, status === "gone" ? 404 : status === "same" || status === "member_next_release" ? 409 : 400);
    }

    if (body?.action === "code_view") {
      const { data, error } = await admin.rpc("staff_calendar_code_view", { p_actor: me, p_series: seriesId, p_reason: reason });
      if (error) throw error;
      const status = String(data?.status ?? "");
      if (status === "ok") return jsonResponse({ ok: true, code: data?.code ?? null });
      return jsonResponse({ error: MESSAGES[status] ?? "That didn’t work." }, status === "gone" ? 404 : status === "no_code" ? 409 : 400);
    }

    if (body?.action === "code_set") {
      const code = typeof body?.code === "string" ? body.code : "";
      const { data, error } = await admin.rpc("staff_calendar_code_set", { p_actor: me, p_series: seriesId, p_code: code, p_reason: reason });
      if (error) throw error;
      const status = String(data?.status ?? "");
      if (status === "ok") return jsonResponse({ ok: true });
      return jsonResponse({ error: MESSAGES[status] ?? "That didn’t work." }, status === "gone" ? 404 : status === "same" ? 409 : 400);
    }

    return jsonResponse({ error: "unknown action" }, 400);
  } catch {
    console.error("admin-calendar failed");
    return jsonResponse({ error: "Something went wrong." }, 500);
  }
});

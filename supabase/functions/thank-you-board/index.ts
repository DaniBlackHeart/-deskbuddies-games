// thank-you-board
// The Thank-You Board (migration 0096). Members only.
//   { action: "view" } -> { is_supporter, on_board, names: [{ name, is_you }] }
//   { action: "set", on: boolean } -> { saved: boolean } plus the fresh view; saved is false when the caller has no confirmed support.
// The board lists only members who chose to be named: a display name, nothing else. No amounts, dates, counts,
// receipt references or screenshots exist in this table or in this answer. The browser can only change its OWN choice;
// who counts as a supporter is set by the team in the database, never by the browser.

import { jsonResponse, handleOptions, getAdminClient, requireMember } from "../_shared/utils.ts";

Deno.serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  const auth = await requireMember(req);
  if ("error" in auth) return auth.error;
  const { user } = auth;

  try {
    const body = await req.json().catch(() => ({}));
    if (body?.action !== "view" && body?.action !== "set") return jsonResponse({ error: "unknown action" }, 400);
    const admin = getAdminClient();

    let saved: boolean | undefined;
    if (body.action === "set") {
      if (typeof body.on !== "boolean") return jsonResponse({ error: "on must be true or false" }, 400);
      const r = await admin.rpc("thank_you_set", { p_user_id: user.id, p_on: body.on });
      if (r.error) throw r.error;
      saved = r.data === true;
    }
    const { data, error } = await admin.rpc("thank_you_board", { p_user_id: user.id });
    if (error) throw error;
    return jsonResponse(saved === undefined ? data : { ...data, saved });
  } catch {
    console.error("thank-you-board failed");
    return jsonResponse({ error: "Something went wrong." }, 500);
  }
});

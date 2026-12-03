// brag-shelf
// The member's own Brag Shelf: what they have earned, what is on the shelf, and the edits.
//   { action: "mine" }                            -> { slots, items, owned }
//   { action: "place", kind, key, slot }          -> the shelf again
//   { action: "remove", slot }                    -> the shelf again
//   { action: "hide", slot, hidden }              -> the shelf again
//   { action: "swap", slot, other }               -> the shelf again (Move earlier / Move later)
// Members only. The browser never says what it owns or how many slots it has: both are worked out in the
// database (migration 0105). Placing or removing earns and costs nothing. Visitors read another member's shelf
// through member-profile, which returns only visible items.

import { jsonResponse, handleOptions, getAdminClient, requireMember } from "../_shared/utils.ts";

const KEY = /^[a-z0-9_-]{1,40}$/;
const REFUSALS: Record<string, [number, string]> = {
  bad_kind: [400, "That kind of item can't go on the shelf."],
  bad_slot: [400, "That shelf spot isn't open yet."],
  not_owned: [409, "You haven't earned that yet."],
  empty: [409, "That spot is empty."],
};

Deno.serve(async (req) => {
  const opt = handleOptions(req);
  if (opt) return opt;
  try {
    const auth = await requireMember(req);
    if ("error" in auth) return auth.error;
    const uid = auth.user.id;
    const admin = getAdminClient();

    const body = await req.json().catch(() => ({}));
    const action = typeof body?.action === "string" ? body.action : "mine";
    const slot = Number.isInteger(body?.slot) ? (body.slot as number) : NaN;

    let result: { data: unknown; error: unknown } | null = null;
    if (action === "place") {
      const kind = typeof body?.kind === "string" ? body.kind : "";
      const key = typeof body?.key === "string" ? body.key : "";
      if (!KEY.test(key) || !Number.isFinite(slot)) return jsonResponse({ error: "Bad request" }, 400);
      result = await admin.rpc("shelf_place", { p_user: uid, p_kind: kind, p_key: key, p_slot: slot });
    } else if (action === "remove") {
      if (!Number.isFinite(slot)) return jsonResponse({ error: "Bad request" }, 400);
      result = await admin.rpc("shelf_remove", { p_user: uid, p_slot: slot });
    } else if (action === "hide") {
      if (!Number.isFinite(slot) || typeof body?.hidden !== "boolean") return jsonResponse({ error: "Bad request" }, 400);
      result = await admin.rpc("shelf_hide", { p_user: uid, p_slot: slot, p_hidden: body.hidden });
    } else if (action === "swap") {
      const other = Number.isInteger(body?.other) ? (body.other as number) : NaN;
      if (!Number.isFinite(slot) || !Number.isFinite(other)) return jsonResponse({ error: "Bad request" }, 400);
      result = await admin.rpc("shelf_swap", { p_user: uid, p_a: slot, p_b: other });
    } else if (action !== "mine") {
      return jsonResponse({ error: "Unknown action" }, 400);
    }

    if (result) {
      if (result.error) throw result.error;
      const status = result.data as string;
      if (status !== "ok") {
        const [code, message] = REFUSALS[status] ?? [400, "That didn't work."];
        return jsonResponse({ error: message }, code);
      }
    }

    const { data, error } = await admin.rpc("shelf_state", { p_user: uid, p_owner: true });
    if (error) throw error;
    return jsonResponse(data);
  } catch (err) {
    console.error("brag-shelf failed:", err);
    return jsonResponse({ error: "Something went wrong" }, 500);
  }
});

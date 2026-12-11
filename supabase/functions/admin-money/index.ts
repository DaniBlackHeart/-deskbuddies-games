// admin-money
// Admin-only money actions. Admins only, checked on the server on every call (a Mod cannot use this).
// See migration 0069 and claude/Debbie_Admin_Decisions_2026-12-01.md.
//   { action: "search", q }                          -> { total, members: [{ id, name, avatar_url, state: "member" | "left" }] }   (migration 0109, at most 10 shown)
//   { action: "overview", user_id }                  -> the read-only Members record (fixed columns, migration 0109); opening it is LOGGED
//   { action: "record", user_id }                    -> the member record: totals, rows, plus avatar_url, member_since, is_mod, is_admin,
//                                                       items, sticky_restriction, stickies_removed, staff_history   (opening a record is LOGGED)
//   { action: "ledger", user_id }                    -> { name, xp_total, deskbits_balance, rows: [...] }   (a refresh after a change; not logged)
//   { action: "log", before?, limit? }               -> { rows: [{ at, actor, member, action, reason, details }], next_before }   the Admin log, newest first
//   { action: "give", user_id, amount, reason }      -> { ok: true }     deskbits only, 1 to 25,000, never to yourself
//   { action: "flags", days? }                       -> the read-only Duplicate-claim flags (migration 0116): counts, ceiling hitters, top earners, repeat pairs. Writes nothing.
//   { action: "undo", ledger_id, reason }            -> { ok: true }     refunds the row; a Desk Finds purchase also loses the item
// Every change needs a reason (3 to 200 characters) and is recorded with the Admin's name. Reasons are kept in the staff record only,
// never in the member's Desk Log. A balance may go below zero; that blocks spending but never removes owned items.

import { jsonResponse, handleOptions, getAdminClient, requireAdmin } from "../_shared/utils.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MESSAGES: Record<string, string> = {
  bad_reason: "Please add a short reason (3 to 200 characters).",
  bad_amount: "Enter a whole number of deskbits from 1 to 25,000.",
  self: "You can’t give deskbits to yourself.",
  not_member: "That member wasn’t found.",
  gone: "That entry wasn’t found.",
  is_undo: "A correction can’t be undone. Give deskbits by hand instead if needed.",
  already: "That entry was already undone.",
  nothing: "That entry has nothing to undo.",
  xp_short: "This would take XP below zero, so it can’t be undone.",
};

Deno.serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  const auth = await requireAdmin(req);
  if ("error" in auth) return auth.error;
  const me = auth.user.id;

  try {
    const body = await req.json().catch(() => ({}));
    const admin = getAdminClient();

    if (body?.action === "search") {
      const { data, error } = await admin.rpc("staff_member_search", { p_q: String(body.q ?? "").slice(0, 60) });
      if (error) throw error;
      return jsonResponse(data);
    }

    if (body?.action === "overview") {
      if (typeof body.user_id !== "string" || !UUID.test(body.user_id)) return jsonResponse({ error: MESSAGES.not_member }, 404);
      const { data, error } = await admin.rpc("staff_member_overview", { p_actor: me, p_user: body.user_id });
      if (error) throw error;
      if (data?.status !== "ok") return jsonResponse({ error: MESSAGES.not_member }, 404);
      return jsonResponse(data);
    }

    if (body?.action === "log") {
      const before = typeof body.before === "string" && !Number.isNaN(Date.parse(body.before)) ? new Date(body.before).toISOString() : null;
      const limit = Number.isInteger(body.limit) ? body.limit : 50;
      const { data, error } = await admin.rpc("staff_log_page", { p_before: before, p_limit: limit });
      if (error) throw error;
      return jsonResponse(data);
    }

    if (body?.action === "flags") {
      const days = Number.isInteger(body.days) ? Math.max(1, Math.min(90, body.days)) : 30;
      const { data, error } = await admin.rpc("staff_claim_flags", { p_days: days, p_pair_min: 5 });
      if (error) throw error;
      return jsonResponse(data);
    }

    if (body?.action === "record") {
      if (typeof body.user_id !== "string" || !UUID.test(body.user_id)) return jsonResponse({ error: MESSAGES.not_member }, 404);
      const { data, error } = await admin.rpc("staff_member_record", { p_actor: me, p_user: body.user_id });
      if (error) throw error;
      if (data?.status !== "ok") return jsonResponse({ error: MESSAGES.not_member }, 404);
      return jsonResponse(data);
    }

    if (body?.action === "ledger") {
      if (typeof body.user_id !== "string" || !UUID.test(body.user_id)) return jsonResponse({ error: MESSAGES.not_member }, 404);
      const { data, error } = await admin.rpc("staff_member_ledger", { p_actor: me, p_user: body.user_id });
      if (error) throw error;
      if (data?.status !== "ok") return jsonResponse({ error: MESSAGES.not_member }, 404);
      return jsonResponse(data);
    }

    if (body?.action === "give") {
      if (typeof body.user_id !== "string" || !UUID.test(body.user_id)) return jsonResponse({ error: MESSAGES.not_member }, 404);
      const amount = Number(body.amount);
      if (!Number.isInteger(amount)) return jsonResponse({ error: MESSAGES.bad_amount }, 400);
      const { data, error } = await admin.rpc("staff_give_deskbits", {
        p_actor: me,
        p_user: body.user_id,
        p_amount: amount,
        p_reason: String(body.reason ?? ""),
      });
      if (error) throw error;
      if (data !== "ok") return jsonResponse({ error: MESSAGES[data as string] ?? "That didn’t work." }, data === "not_member" ? 404 : 400);
      return jsonResponse({ ok: true });
    }

    if (body?.action === "undo") {
      if (typeof body.ledger_id !== "string" || !UUID.test(body.ledger_id)) return jsonResponse({ error: MESSAGES.gone }, 404);
      const { data, error } = await admin.rpc("staff_reverse_ledger", {
        p_actor: me,
        p_id: body.ledger_id,
        p_reason: String(body.reason ?? ""),
      });
      if (error) throw error;
      const status = data?.status as string;
      if (status !== "ok") return jsonResponse({ error: MESSAGES[status] ?? "That didn’t work." }, status === "gone" ? 404 : status === "already" ? 409 : 400);
      return jsonResponse({ ok: true });
    }

    return jsonResponse({ error: "unknown action" }, 400);
  } catch {
    console.error("admin-money failed");
    return jsonResponse({ error: "Something went wrong." }, 500);
  }
});

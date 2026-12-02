// admin-economy
// Admin-only economy settings. Admins only, checked on the server on every call (Mods have no access: decided 2 Dec).
// See migration 0070 and claude/Debbie_Admin_Decisions_2026-12-01.md.
//   { action: "get" }                                              -> { settings, rules, items, history }
//   { action: "switch", which: "earning" | "shop", value, reason } -> { ok: true }
//   { action: "ceiling", value, reason }                           -> { ok: true }   daily XP ceiling, 0 to 2000
//   { action: "rule", event_type, xp, deskbits, cap, active, reason } -> { ok: true }
//   { action: "price", key, price, active, reason }                -> { ok: true }
// Every change needs a reason (3 to 200 characters) and is recorded with the Admin's name, with before and after values.
// A change to what an activity pays or an item costs applies to FUTURE payouts and purchases only.

import { jsonResponse, handleOptions, getAdminClient, requireAdmin } from "../_shared/utils.ts";

const MESSAGES: Record<string, string> = {
  bad_reason: "Please add a short reason (3 to 200 characters).",
  bad_input: "Those values aren’t allowed. Check the limits shown next to each field.",
  gone: "That entry wasn’t found.",
  same: "Nothing changed: those are already the current values.",
};

function whole(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isInteger(n) ? n : NaN;
}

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

    // Map a SQL result string to a response.
    const done = (data: unknown) => {
      if (data === "ok") return jsonResponse({ ok: true });
      const key = String(data);
      return jsonResponse({ error: MESSAGES[key] ?? "That didn’t work." }, key === "gone" ? 404 : key === "same" ? 409 : 400);
    };

    if (body?.action === "get") {
      const { data, error } = await admin.rpc("staff_economy_get");
      if (error) throw error;
      return jsonResponse(data);
    }

    if (body?.action === "switch") {
      if (typeof body.value !== "boolean") return jsonResponse({ error: MESSAGES.bad_input }, 400);
      const { data, error } = await admin.rpc("staff_economy_set_switch", {
        p_actor: me, p_which: String(body.which ?? ""), p_value: body.value, p_reason: reason,
      });
      if (error) throw error;
      return done(data);
    }

    if (body?.action === "ceiling") {
      const value = whole(body.value);
      if (value === null || Number.isNaN(value)) return jsonResponse({ error: MESSAGES.bad_input }, 400);
      const { data, error } = await admin.rpc("staff_economy_set_ceiling", { p_actor: me, p_value: value, p_reason: reason });
      if (error) throw error;
      return done(data);
    }

    if (body?.action === "rule") {
      const xp = whole(body.xp), deskbits = whole(body.deskbits), cap = whole(body.cap);
      if (xp === null || deskbits === null || Number.isNaN(xp) || Number.isNaN(deskbits) || Number.isNaN(cap as number)
          || typeof body.active !== "boolean" || typeof body.event_type !== "string") {
        return jsonResponse({ error: MESSAGES.bad_input }, 400);
      }
      const { data, error } = await admin.rpc("staff_rule_update", {
        p_actor: me, p_event: body.event_type, p_xp: xp, p_deskbits: deskbits, p_cap: cap, p_active: body.active, p_reason: reason,
      });
      if (error) throw error;
      return done(data);
    }

    if (body?.action === "price") {
      const price = whole(body.price);
      if (price === null || Number.isNaN(price) || typeof body.active !== "boolean" || typeof body.key !== "string") {
        return jsonResponse({ error: MESSAGES.bad_input }, 400);
      }
      const { data, error } = await admin.rpc("staff_shop_update", {
        p_actor: me, p_key: body.key, p_price: price, p_active: body.active, p_reason: reason,
      });
      if (error) throw error;
      return done(data);
    }

    return jsonResponse({ error: "unknown action" }, 400);
  } catch {
    console.error("admin-economy failed");
    return jsonResponse({ error: "Something went wrong." }, 500);
  }
});

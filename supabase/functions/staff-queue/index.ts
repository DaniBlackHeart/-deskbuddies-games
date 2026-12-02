// staff-queue
// The Mod side of Desk Sticky reports and the A Note for Debbie inbox (migration 0074). Staff only (a Mod or an Admin; checked on the server on every call).
// See migration 0068 and claude/Debbie_Admin_Decisions_2026-12-01.md.
//   { action: "summary" }                                   -> { open_reports, new_notes }
//   { action: "notes", status: "new"|"read"|"done", before?, limit? } -> { rows, next_before, counts: { new, read, done } }
//   { action: "note_read", id }                             -> { ok: true }  opening a new note marks it read (logged, no reason needed)
//   { action: "note_set", id, status: "done"|"new", reason } -> { ok: true }  needs a reason; recorded with the staff member's name
// A note's sender is named only if they ticked "okay to reply on Discord". Note text is never logged here.
//   { action: "game_reports", status: "new"|"read"|"done", before?, limit? } -> { rows, next_before, counts }   player reports from the live games (migration 0092),
//                                                               one row per game + reported player; reporter names are never returned
//   { action: "game_report_read", session_id, reported_id }          -> { ok: true }  opening a new report marks it read (logged)
//   { action: "game_report_set", session_id, reported_id, status: "done"|"new", reason } -> { ok: true }  needs a reason, saved with the staff member's name
//   { action: "reports" }                                   -> { reports: [{ sticky_id, text, sender_name, owner_name, reports,
//                                                               first_reported_at, sender_removed_before, sender_restricted }],
//                                                               restrictions: [...], log: [...] }
//   { action: "resolve", sticky_id, outcome, days?, reason } -> outcome: "dismiss" | "remove" | "remove_restrict"; days: 7 | 30 | null
//   { action: "lift", id, reason }                          -> lift a restriction
// Every action needs a reason (3 to 200 characters) and is recorded with the staff member's name.
// Reporter names are never returned. The reported text is a snapshot taken when the report was made.
// Nothing here pays or removes a reward, and a removed sticky's sender is not told.

import { jsonResponse, handleOptions, getAdminClient, requireStaff } from "../_shared/utils.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MESSAGES: Record<string, string> = {
  bad_reason: "Please add a short reason (3 to 200 characters).",
  bad_outcome: "That action is not available.",
  bad_days: "Choose 7 days, 30 days or until lifted.",
  gone: "That report was already handled.",
  same: "Nothing changed: it was already in that state.",
  bad_input: "That action is not available.",
};

Deno.serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  const auth = await requireStaff(req);
  if ("error" in auth) return auth.error;
  const me = auth.user.id;

  try {
    const body = await req.json().catch(() => ({}));
    const admin = getAdminClient();

    if (body?.action === "summary") {
      const { count, error } = await admin
        .from("desk_sticky_reports")
        .select("sticky_id", { count: "exact", head: true })
        .eq("status", "open");
      if (error) throw error;
      const notes = await admin.from("debbie_notes").select("id", { count: "exact", head: true }).eq("status", "new");
      if (notes.error) throw notes.error;
      const gr = await admin.from("game_reports").select("session_id, reported").eq("status", "new");
      if (gr.error) throw gr.error;
      const newGameReports = new Set((gr.data ?? []).map((r: any) => `${r.session_id}:${r.reported}`)).size;
      return jsonResponse({ open_reports: count ?? 0, new_notes: notes.count ?? 0, new_game_reports: newGameReports });
    }

    if (body?.action === "notes") {
      const before = typeof body.before === "string" && !Number.isNaN(Date.parse(body.before)) ? new Date(body.before).toISOString() : null;
      const { data, error } = await admin.rpc("staff_notes_list", {
        p_status: String(body.status ?? "new"),
        p_before: before,
        p_limit: Number.isInteger(body.limit) ? body.limit : 25,
      });
      if (error) throw error;
      return jsonResponse(data);
    }

    if (body?.action === "note_read") {
      if (typeof body.id !== "string" || !UUID.test(body.id)) return jsonResponse({ error: "Note not found" }, 404);
      const { data, error } = await admin.rpc("staff_note_read", { p_actor: me, p_id: body.id });
      if (error) throw error;
      if (data === "gone") return jsonResponse({ error: "Note not found" }, 404);
      return jsonResponse({ ok: true });
    }

    if (body?.action === "note_set") {
      if (typeof body.id !== "string" || !UUID.test(body.id)) return jsonResponse({ error: "Note not found" }, 404);
      const { data, error } = await admin.rpc("staff_note_set", {
        p_actor: me, p_id: body.id, p_status: String(body.status ?? ""), p_reason: String(body.reason ?? ""),
      });
      if (error) throw error;
      if (data === "gone") return jsonResponse({ error: "Note not found" }, 404);
      if (data !== "ok") return jsonResponse({ error: MESSAGES[data as string] ?? "That didn’t work." }, data === "same" ? 409 : 400);
      return jsonResponse({ ok: true });
    }

    if (body?.action === "game_reports") {
      const before = typeof body.before === "string" && !Number.isNaN(Date.parse(body.before)) ? new Date(body.before).toISOString() : null;
      const { data, error } = await admin.rpc("staff_game_reports_list", {
        p_status: String(body.status ?? "new"),
        p_before: before,
        p_limit: Number.isInteger(body.limit) ? body.limit : 25,
      });
      if (error) throw error;
      return jsonResponse(data);
    }

    if (body?.action === "game_report_read") {
      if (typeof body.session_id !== "string" || !UUID.test(body.session_id) || typeof body.reported_id !== "string" || !UUID.test(body.reported_id)) {
        return jsonResponse({ error: "Report not found" }, 404);
      }
      const { data, error } = await admin.rpc("staff_game_report_read", { p_actor: me, p_session: body.session_id, p_reported: body.reported_id });
      if (error) throw error;
      if (data === "gone") return jsonResponse({ error: "Report not found" }, 404);
      return jsonResponse({ ok: true });
    }

    if (body?.action === "game_report_set") {
      if (typeof body.session_id !== "string" || !UUID.test(body.session_id) || typeof body.reported_id !== "string" || !UUID.test(body.reported_id)) {
        return jsonResponse({ error: "Report not found" }, 404);
      }
      const { data, error } = await admin.rpc("staff_game_report_set", {
        p_actor: me, p_session: body.session_id, p_reported: body.reported_id,
        p_status: String(body.status ?? ""), p_reason: String(body.reason ?? ""),
      });
      if (error) throw error;
      if (data === "gone") return jsonResponse({ error: "Report not found" }, 404);
      if (data !== "ok") return jsonResponse({ error: MESSAGES[data as string] ?? "That didn’t work." }, data === "same" ? 409 : 400);
      return jsonResponse({ ok: true });
    }

    if (body?.action === "reports") {
      const [reports, restrictions, log] = await Promise.all([
        admin.rpc("staff_sticky_reports"),
        admin.rpc("staff_restrictions"),
        admin.rpc("staff_log_list"),
      ]);
      for (const r of [reports, restrictions, log]) if (r.error) throw r.error;
      return jsonResponse({ reports: reports.data, restrictions: restrictions.data, log: log.data });
    }

    if (body?.action === "resolve") {
      if (typeof body.sticky_id !== "string" || !UUID.test(body.sticky_id)) return jsonResponse({ error: "Report not found" }, 404);
      const days = body.days === 7 || body.days === 30 ? body.days : null;
      if (body.outcome === "remove_restrict" && body.days != null && days === null) return jsonResponse({ error: MESSAGES.bad_days }, 400);
      const { data, error } = await admin.rpc("staff_sticky_resolve", {
        p_actor: me,
        p_sticky: body.sticky_id,
        p_outcome: String(body.outcome ?? ""),
        p_days: days,
        p_reason: String(body.reason ?? ""),
      });
      if (error) throw error;
      if (data !== "ok") return jsonResponse({ error: MESSAGES[data as string] ?? "That didn’t work." }, data === "gone" ? 409 : 400);
      return jsonResponse({ ok: true });
    }

    if (body?.action === "lift") {
      if (typeof body.id !== "string" || !UUID.test(body.id)) return jsonResponse({ error: "Restriction not found" }, 404);
      const { data, error } = await admin.rpc("staff_restriction_lift", {
        p_actor: me,
        p_id: body.id,
        p_reason: String(body.reason ?? ""),
      });
      if (error) throw error;
      if (data !== "ok") return jsonResponse({ error: data === "gone" ? "That restriction has already ended." : MESSAGES[data as string] ?? "That didn’t work." }, data === "gone" ? 409 : 400);
      return jsonResponse({ ok: true });
    }

    return jsonResponse({ error: "unknown action" }, 400);
  } catch {
    console.error("staff-queue failed");
    return jsonResponse({ error: "Something went wrong." }, 500);
  }
});

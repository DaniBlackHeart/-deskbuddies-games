// report-player
// A member reports another player in a live game; the report goes to the staff queue (Mods and Admins).
//   { action: "players", game, session_id }  -> { players: [{ user_id, username }] }  who the caller can report (empty unless they are in that game)
//   { action: "report", game, session_id, reported_user_id, reason, note? }
//        -> { status: "ok" | "duplicate" | "limit" | "not_in_game" | "too_old" | "own" }
// reason: "cheating" | "abuse" | "spoiling" | "other" (other needs a short note). note: up to 200 characters.
// Who is in the game, how recent it is, the duplicate check and the daily limit (5) are all decided in the database,
// never from what the browser says. Nothing happens to the reported player automatically, and their reporter is
// never shown to them or to staff. The note text is never logged here.

import { jsonResponse, handleOptions, getAdminClient, requireMember } from "../_shared/utils.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GAMES = ["trivia", "uno", "impostor", "wheel", "rebus", "feud", "in_between", "bomb_party"];
const REASONS = ["cheating", "abuse", "spoiling", "other"];

Deno.serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  const auth = await requireMember(req);
  if ("error" in auth) return auth.error;
  const { user } = auth;

  try {
    const body = await req.json().catch(() => ({}));
    const game = typeof body.game === "string" ? body.game : "";
    const sessionId = typeof body.session_id === "string" ? body.session_id : "";
    if (!GAMES.includes(game) || !UUID.test(sessionId)) return jsonResponse({ error: "bad request" }, 400);
    const admin = getAdminClient();

    if (body.action === "players") {
      const { data, error } = await admin.rpc("game_report_players", { p_user: user.id, p_game: game, p_session: sessionId });
      if (error) throw error;
      return jsonResponse({ players: data ?? [] });
    }

    if (body.action === "report") {
      const reported = typeof body.reported_user_id === "string" ? body.reported_user_id : "";
      const reason = typeof body.reason === "string" ? body.reason : "";
      const note = typeof body.note === "string" ? body.note.trim() : "";
      if (!UUID.test(reported) || !REASONS.includes(reason)) return jsonResponse({ error: "bad request" }, 400);
      if (note.length > 200) return jsonResponse({ error: "Please keep the note to 200 characters." }, 400);
      if (reason === "other" && note.length < 3) return jsonResponse({ error: "Please add a short note." }, 400);
      const { data, error } = await admin.rpc("game_report_submit", {
        p_reporter: user.id, p_game: game, p_session: sessionId, p_reported: reported, p_reason: reason, p_note: note || null,
      });
      if (error) throw error;
      if (data === "bad_input") return jsonResponse({ error: "bad request" }, 400);
      return jsonResponse({ status: data });
    }

    return jsonResponse({ error: "unknown action" }, 400);
  } catch {
    console.error("report-player failed");
    return jsonResponse({ error: "Something went wrong. Please try again." }, 500);
  }
});

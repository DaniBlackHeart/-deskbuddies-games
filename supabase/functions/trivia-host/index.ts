// trivia-host
// Trivia Night no longer has a human host: the game is run by the server
// (see trivia-play). What is left here is what a MOD, or a watcher, still needs:
//
//   end_session        - a MOD ends a game that is stuck or has to be stopped
//   claim_spectator    - a member watches (read-only, one watcher per game)
//   release_spectator  - stop watching
//   force_release_lock - clear a game's lock if it got stuck. Plain members can
//                        only clear a lock whose game has already ended; only a
//                        MOD can clear a live game's.
//
// The old host actions (create_session, start_session, next_question,
// end_question, grade_answer) are gone on purpose: nobody, including the
// member who started the game, can pace it by hand any more.

import {
  jsonResponse,
  handleOptions,
  getAdminClient,
  requireMember,
  computeLeaderboard,
  releaseSessionLock,
  forceReleaseSessionLock,
  claimSpectatorSeat,
  releaseSpectatorSeat,
} from "../_shared/utils.ts";

async function broadcast(admin: ReturnType<typeof getAdminClient>, sessionId: string, event: string, payload: unknown) {
  const channel = admin.channel(`trivia-session-${sessionId}`);
  await channel.send({ type: "broadcast", event, payload });
}

Deno.serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  const auth = await requireMember(req);
  if ("error" in auth) return auth.error;
  const { user, profile } = auth;

  const admin = getAdminClient();

  try {
    const body = await req.json();
    const { action } = body;

    switch (action) {
      case "end_session": {
        if (!profile.is_mod) return jsonResponse({ error: "Only a MOD can end a game that is running" }, 403);
        const { session_id } = body;
        const { data: session } = await admin.from("trivia_sessions").select("*").eq("id", session_id).single();
        if (!session) return jsonResponse({ error: "Session not found" }, 404);
        if (session.status === "ended") return jsonResponse({ error: "Session isn't running" }, 409);

        await admin
          .from("trivia_sessions")
          .update({ status: "ended", ended_at: new Date().toISOString(), spectator_id: null })
          .eq("id", session_id);
        await releaseSessionLock(admin, session_id);

        const leaderboard = await computeLeaderboard(admin, session_id);
        await broadcast(admin, session_id, "session_ended", { leaderboard, completed: false });
        return jsonResponse({ leaderboard, completed: false });
      }

      case "claim_spectator": {
        const { session_id } = body;
        const claimError = await claimSpectatorSeat(admin, { table: "trivia_sessions", sessionId: session_id, userId: user.id });
        if (claimError) return claimError;
        return jsonResponse({ ok: true });
      }

      case "release_spectator": {
        const { session_id } = body;
        await releaseSpectatorSeat(admin, "trivia_sessions", session_id, user.id);
        return jsonResponse({ ok: true });
      }

      case "force_release_lock": {
        // A member who started the game is not its host any more, so only a MOD
        // may clear a live game's lock. Anyone can clear a stale one (its game ended).
        const { released, error: forceError } = await forceReleaseSessionLock(admin, {
          game: "trivia",
          callerId: profile.is_mod ? user.id : "",
          callerIsMod: !!profile.is_mod,
        });
        if (forceError) return forceError;
        return jsonResponse({ ok: true, released });
      }

      default:
        return jsonResponse({ error: `Unknown action: ${action}` }, 400);
    }
  } catch (err) {
    console.error("trivia-host crashed", err);
    return jsonResponse({ error: "Unexpected server error" }, 500);
  }
});

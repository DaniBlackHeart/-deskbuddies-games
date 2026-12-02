// rebus-host
// Type What You See no longer has a human host: any member starts a game and the
// server runs it (see rebus-play). What's left here is the moderator side:
//   end_session         - a MOD ends any game immediately
//   claim_spectator /
//   release_spectator   - watch a game without playing
//   force_release_lock  - clear a stuck game lock (plain members: only stale ones)

import {
  jsonResponse,
  handleOptions,
  getAdminClient,
  requireMember,
  releaseSessionLock,
  forceReleaseSessionLock,
  claimSpectatorSeat,
  releaseSpectatorSeat,
  computeRebusLeaderboard,
  computeRebusTeamLeaderboard,
} from "../_shared/utils.ts";

async function broadcast(admin: ReturnType<typeof getAdminClient>, sessionId: string, event: string, payload: unknown) {
  const channel = admin.channel(`rebus-session-${sessionId}`);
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
    const { action, session_id } = body;

    switch (action) {
      case "end_session": {
        // Whoever started a game has no controls over it; only MODs can end it from outside.
        if (!profile.is_mod) return jsonResponse({ error: "Only a MOD can end a game" }, 403);
        const { data: ended } = await admin
          .from("rebus_sessions")
          .update({
            status: "ended",
            ended_at: new Date().toISOString(),
            spectator_id: null,
            countdown_ends_at: null,
            next_step_at: null,
            completed: false,
            end_reason: "mod",
          })
          .eq("id", session_id)
          .neq("status", "ended")
          .select("id, game_mode")
          .maybeSingle();
        if (!ended) {
          const { data: exists } = await admin.from("rebus_sessions").select("id").eq("id", session_id).maybeSingle();
          return jsonResponse({ error: exists ? "Session already ended" : "Session not found" }, exists ? 409 : 404);
        }
        await releaseSessionLock(admin, session_id);

        const leaderboard = await computeRebusLeaderboard(admin, session_id);
        const team_leaderboard = ended.game_mode === "team" ? await computeRebusTeamLeaderboard(admin, session_id) : null;
        await broadcast(admin, session_id, "session_ended", { leaderboard, team_leaderboard, completed: false, reason: "mod" });
        return jsonResponse({ ok: true });
      }

      case "claim_spectator": {
        const claimError = await claimSpectatorSeat(admin, { table: "rebus_sessions", sessionId: session_id, userId: user.id });
        if (claimError) return claimError;
        return jsonResponse({ ok: true });
      }

      case "release_spectator": {
        await releaseSpectatorSeat(admin, "rebus_sessions", session_id, user.id);
        return jsonResponse({ ok: true });
      }

      case "force_release_lock": {
        const { released, error: forceError } = await forceReleaseSessionLock(admin, {
          game: "rebus",
          // A member who started the game is not its host, so only a MOD may clear a live game's lock.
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
    console.error("rebus-host crashed", err);
    return jsonResponse({ error: "Unexpected server error" }, 500);
  }
});

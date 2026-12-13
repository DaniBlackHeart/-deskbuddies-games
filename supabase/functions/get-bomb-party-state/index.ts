// get-bomb-party-state
// Used when a member opens/refreshes the Bomb Party page: hydrates them with everything they are allowed to see right
// now. Realtime broadcasts (channel `bomb-party-session-{id}`) and row changes handle live updates after that.
//
// Nothing here is secret: whose bomb it is, the prompt, the fuse deadline, lives, checklists and every word played are
// public to the table by design. What this function (and every other one) never returns is the dictionary or the
// prompt table: those tables have no read policies and are only touched inside bomb-party-play.

import { jsonResponse, handleOptions, getAdminClient, requireMember } from "../_shared/utils.ts";
import { readPot, type PotPayout } from "../_shared/roomPot.ts";

const TURN_LOG_LIMIT = 80;

Deno.serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  const auth = await requireMember(req);
  if ("error" in auth) return auth.error;
  const { user } = auth;

  try {
    const body = await req.json();
    const { session_id } = body;
    if (!session_id) return jsonResponse({ error: "session_id is required" }, 400);

    const admin = getAdminClient();

    const { data: session } = await admin.from("bomb_party_sessions").select("*").eq("id", session_id).maybeSingle();
    if (!session) return jsonResponse({ error: "Session not found" }, 404);

    const { data: roster } = await admin
      .from("bomb_party_participants")
      .select("user_id, seat_order, ready, lives, letters, out_bomb, finish_rank, abandoned_at, last_word, last_prompt, profiles(username, avatar_url)")
      .eq("session_id", session_id)
      .order("seat_order", { ascending: true });

    const me = (roster ?? []).find((p: any) => p.user_id === user.id);
    const isPlaying = !!me && !me.abandoned_at;
    const alive = isPlaying && me!.out_bomb === null && session.status === "live";

    // The latest turns, oldest first: the table's public round log (a word, or "boom").
    const { data: recent } = await admin
      .from("bomb_party_turns")
      .select("turn_no, bomb_no, user_id, prompt, word, result")
      .eq("session_id", session_id)
      .order("turn_no", { ascending: false })
      .limit(TURN_LOG_LIMIT);
    const turns = (recent ?? []).slice().reverse();

    const buyin: number = session.pot_buyin ?? 0;
    const payout = (session.pot_payout ?? "winner") as PotPayout;
    const pot = buyin > 0 ? await readPot(admin, session_id, buyin, payout) : null;
    let myStake: { amount: number; status: string; payout: number } | null = null;
    if (buyin > 0) {
      const { data: stake } = await admin
        .from("game_pot_stakes")
        .select("amount, status, payout")
        .eq("session_id", session_id)
        .eq("user_id", user.id)
        .maybeSingle();
      myStake = stake ?? null;
    }

    return jsonResponse({
      session: {
        id: session.id,
        status: session.status,
        bomb_no: session.bomb_no ?? 0,
        turn_no: session.turn_no ?? 0,
        phase: session.phase ?? null,
        holder_id: session.holder_id ?? null,
        prompt: session.prompt ?? null,
        phase_deadline: session.phase_deadline ?? null,
        state_version: session.state_version,
        winner_id: session.winner_id,
        end_reason: session.end_reason ?? null,
        server_run: session.server_run ?? true,
        min_players: session.min_players ?? 2,
        countdown_ends_at: session.countdown_ends_at ?? null,
        ended_at: session.ended_at ?? null,
        host_id: session.host_id,
        pot_buyin: buyin,
        pot_payout: payout,
        next_session_id: session.next_session_id ?? null,
      },
      pot,
      my_stake: myStake,
      server_now_ms: Date.now(),
      roster: roster ?? [],
      turns,
      is_playing: isPlaying,
      is_alive: alive,
    });
  } catch (err) {
    console.error("get-bomb-party-state crashed", err);
    return jsonResponse({ error: "Unexpected server error" }, 500);
  }
});

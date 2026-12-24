// get-in-between-state
// Used when a member opens/refreshes the In Between page: hydrates them with everything they are allowed to see right
// now. Realtime broadcasts (channel `in-between-session-{id}`) handle live updates after that.
//
// Secrecy boundary enforced here, even though this runs with the service-role client (which can read every row):
//   - `my_hand` is only ever the caller's OWN two cards for the CURRENT round, and only while that round is deciding.
//     Once the round is revealed the public round log carries what everyone dealt.
//   - The draw pile is never read. Nobody learns the third card before the round is settled.
//   - A folded hand is never in the round log, so nobody (not even the folder) sees it after the reveal.
//   - The roster only says WHETHER a player has decided, never what they chose.

import { jsonResponse, handleOptions, getAdminClient, requireMember } from "../_shared/utils.ts";
import { readPot, type PotPayout } from "../_shared/roomPot.ts";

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

    const { data: session } = await admin.from("in_between_sessions").select("*").eq("id", session_id).maybeSingle();
    if (!session) return jsonResponse({ error: "Session not found" }, 404);

    const { data: roster } = await admin
      .from("in_between_participants")
      .select("user_id, seat_order, ready, decided, out_round, round_bet, finish_rank, abandoned_at, profiles(username, avatar_url)")
      .eq("session_id", session_id)
      .order("seat_order", { ascending: true });

    const me = (roster ?? []).find((p) => p.user_id === user.id);
    const isPlaying = !!me && !me.abandoned_at;
    const alive = isPlaying && me!.out_round === null;

    // Own cards: only for the round being decided, only for a player still in it.
    let myHand: { round_no: number; cards: unknown; choice: "deal" | "fold" | "raise" | null; bet: number; redeals: number } | null = null;
    if (alive && session.status === "live" && (session.phase === "deciding" || session.phase === "calling")) {
      const { data: h } = await admin
        .from("in_between_hands")
        .select("round_no, cards, choice, bet, redeals")
        .eq("session_id", session_id)
        .eq("user_id", user.id)
        .maybeSingle();
      if (h && h.round_no === session.round_no) myHand = h as typeof myHand;
    }

    // Settled rounds: dealt hands with their third card for everyone who dealt. Folders appear only as "safe".
    const { data: rounds } = await admin
      .from("in_between_rounds")
      .select("round_no, results, winners")
      .eq("session_id", session_id)
      .order("round_no", { ascending: true });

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
        round_no: session.round_no ?? 0,
        phase: session.phase ?? null,
        phase_deadline: session.phase_deadline ?? null,
        fold_off: session.fold_off ?? false,
        bet_cap: session.bet_cap ?? 0,
        bet_amount: session.bet_amount ?? 0,
        quiet_rounds: session.quiet_rounds ?? 0,
        state_version: session.state_version,
        winner_id: session.winner_id,
        end_reason: session.end_reason ?? null,
        server_run: session.server_run ?? true,
        min_players: session.min_players ?? 3,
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
      my_hand: myHand,
      rounds: rounds ?? [],
      is_playing: isPlaying,
      is_alive: alive,
    });
  } catch (err) {
    console.error("get-in-between-state crashed", err);
    return jsonResponse({ error: "Unexpected server error" }, 500);
  }
});

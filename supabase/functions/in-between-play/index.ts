// in-between-play
// Members call this for every player-side action in In Between: starting a lobby, joining, tagging ready, the table
// pot, choosing Deal or Fold, leaving, and the "advance" nudge that keeps the server-run clock moving. Nobody hosts.
//
// The rules (Debbie_In_Between_Mechanics_Draft_v0, v2, 9 Dec 2026; every number is provisional config in
// _shared/inBetween.ts, not approved policy):
//   - 3 to 8 players. Each round every player still in gets two cards only they can see. Equal or back-to-back ranks
//     are redealt privately. Everyone picks Deal or Fold at the same time (30 seconds).
//   - Deal: the server draws a third card. Strictly between the two cards wins the round; anything else loses and
//     knocks the player out. Fold is a safe pass: stay in, cannot win that round.
//   - With a pot on the table, players can also Raise. If anyone does, the others then call the highest raise or fold.
//     The cap per round starts at the buy-in and steps down 500, 250, 100, 50, then off (betCap in inBetween.ts).
//     Raises and calls are added to the pot (in_between_act, migration 0147).
//   - Exactly one round winner ends the game. Two or more: losers out, play on. None: lost dealers out, folders stay.
//     After 2 rounds in a row with no winner, Fold is switched off until a round has a winner.
//
// Secrecy: the browser only ever sends "deal" or "fold" (or "advance"). Cards, the draw pile, the third card and the
// results are decided here with the service-role client. A player can only read their own two cards (in_between_hands,
// row-level security), nobody can read the draw pile (in_between_deck_state has no policies), and a round's result is
// written to the public log only once it is settled. Folded hands are never shown.
//
// Room kit: the table pot (set_pot, buy-ins held on Ready), play_again, and the hall-of-fame record, built the same
// way as UNO (uno-play). The pot only ever pays deskbits, never XP.
//
// Concurrency: the pacer in every browser calls "advance"; each step is a compare-and-set on the session row, so
// the first caller does the work and the others change nothing. Choosing is idempotent: a second tap is ignored.

import {
  jsonResponse,
  handleOptions,
  getAdminClient,
  requireMember,
  claimSessionLock,
  releaseSessionLock,
  forceReleaseSessionLock,
  claimMemberSlot,
  releaseMemberSlot,
} from "../_shared/utils.ts";
import { payGameRewards } from "../_shared/gameRewards.ts";
import {
  POT_LADDER,
  POT_MIN_PLAYERS,
  TOP3_MIN_PLAYERS,
  holdStake,
  releaseStake,
  refundAll,
  forfeitStake,
  settleOrRefund,
  type PotPayout,
} from "../_shared/roomPot.ts";
import { checkRemove } from "../_shared/removePlayer.ts";
import {
  MIN_PLAYERS,
  MAX_PLAYERS,
  DECISION_MS,
  DECISION_GRACE_MS,
  REVEAL_MS,
  CALL_MS,
  betCap,
  COUNTDOWN_MS,
  MAX_MISSED_ROUNDS,
  DROP_GRACE_MS,
  LOBBY_IDLE_MS,
  GAME_IDLE_MS,
  buildDeck,
  shuffleDeck,
  dealPosts,
  drawCard,
  judgeThird,
  resolveRound,
  foldIsOff,
  computeRanks,
  type Card,
  type RoundEntry,
} from "../_shared/inBetween.ts";

type Admin = ReturnType<typeof getAdminClient>;

const GAME = "in_between";
const iso = (ms: number) => new Date(ms).toISOString();
/** Session columns to refresh whenever somebody does something. */
const stamp = () => ({ last_activity_at: iso(Date.now()) });

async function broadcast(admin: Admin, sessionId: string, event: string, payload: unknown) {
  const channel = admin.channel(`in-between-session-${sessionId}`);
  try {
    await channel.send({ type: "broadcast", event, payload });
  } finally {
    admin.removeChannel(channel);
  }
}

type Seat = {
  id: string;
  user_id: string;
  seat_order: number;
  ready: boolean;
  decided: boolean;
  out_round: number | null;
  abandoned_at: string | null;
  missed_turns: number;
  last_seen_at: string;
  joined_at: string;
};

/** Everyone seated, in seat order. Players who left keep their row (abandoned_at set); knocked-out players keep theirs too. */
async function getRoster(admin: Admin, sessionId: string): Promise<Seat[]> {
  const { data } = await admin
    .from("in_between_participants")
    .select("id, user_id, seat_order, ready, decided, out_round, abandoned_at, missed_turns, last_seen_at, joined_at")
    .eq("session_id", sessionId)
    .order("seat_order", { ascending: true });
  return (data as Seat[]) ?? [];
}

/** Still playing for the win: has not left and has not been knocked out. */
const inRound = (p: Seat) => !p.abandoned_at && p.out_round === null;

// ---------------------------------------------------------------------------
// Room kit: the table pot, the hall-of-fame record and Play again
// ---------------------------------------------------------------------------

/** Players needed before the countdown may start: the game's minimum, or more when a pot is on the table. */
function neededPlayers(session: any): number {
  const base = session.min_players ?? MIN_PLAYERS;
  if ((session.pot_buyin ?? 0) <= 0) return base;
  return Math.max(base, session.pot_payout === "top3" ? TOP3_MIN_PLAYERS : POT_MIN_PLAYERS);
}

/**
 * Pays out or refunds the table pot. Repeating it is harmless: a settled pot has nothing left to move.
 * Only a game that was won (end_reason "win") pays out. A walkover, a cancelled or idle game refunds everyone.
 * "Score" ranks the players who stayed by their final place: the winner first, then players still in, then the
 * most recently knocked out (ties share).
 */
async function finalizePot(admin: Admin, sessionId: string) {
  const { data: session } = await admin
    .from("in_between_sessions")
    .select("pot_buyin, pot_payout, end_reason, winner_id")
    .eq("id", sessionId)
    .maybeSingle();
  if (!session || (session.pot_buyin ?? 0) <= 0) return;
  let board: { user_id: string; score: number }[] | null = null;
  if (session.end_reason === "win" && session.winner_id) {
    const { data: stayed } = await admin
      .from("in_between_participants")
      .select("user_id, finish_rank")
      .eq("session_id", sessionId)
      .is("abandoned_at", null);
    board = (stayed ?? []).map((p: any) => ({
      user_id: p.user_id,
      score: p.user_id === session.winner_id ? 1000 : Math.max(1, 500 - (p.finish_rank ?? 99)),
    }));
  }
  await settleOrRefund(admin, sessionId, (session.pot_payout ?? "winner") as PotPayout, board);
}

/** Everything that follows a game's end: the hall-of-fame record, the pot, and the chat. */
async function finalizeRoom(admin: Admin, sessionId: string) {
  try {
    const { data: session } = await admin.from("in_between_sessions").select("end_reason, winner_id").eq("id", sessionId).maybeSingle();
    const completed = session?.end_reason === "win" && !!session?.winner_id;
    if (completed) {
      const { data: stayed } = await admin
        .from("in_between_participants")
        .select("user_id, finish_rank")
        .eq("session_id", sessionId)
        .is("abandoned_at", null);
      const rows = (stayed ?? []).filter((p: any) => p.finish_rank);
      if (rows.length >= 2) {
        await admin.from("game_results").upsert(
          rows.map((p: any) => ({
            session_id: sessionId,
            game: GAME,
            user_id: p.user_id,
            rank: p.finish_rank,
            is_winner: p.user_id === session!.winner_id,
            score: p.user_id === session!.winner_id ? 1 : 0,
            players: rows.length,
          })),
          { onConflict: "session_id,user_id", ignoreDuplicates: true }
        );
      }
    }
    await finalizePot(admin, sessionId);
    if (!completed) await admin.from("room_messages").delete().eq("game", GAME).eq("session_id", sessionId);
  } catch (err) {
    console.error("in-between finalizeRoom failed", err);
  }
}

/** Opens a fresh lobby for `userId`: takes the game's one lock and the starter's seat. */
async function createLobby(
  admin: Admin,
  userId: string,
  opts: { pot_buyin: number; pot_payout: PotPayout }
): Promise<{ session: any } | { response: Response }> {
  // A leftover idle session shouldn't block a new one.
  const { data: lock } = await admin.from("active_session_lock").select("session_id").eq("game", GAME).maybeSingle();
  if (lock) {
    const { data: old } = await admin.from("in_between_sessions").select("*").eq("id", lock.session_id).maybeSingle();
    if (old) await closeIfIdle(admin, old);
  }

  await admin.rpc("pot_refund_stale"); // buy-ins left behind by a game closed in SQL go back

  const sessionId = crypto.randomUUID();
  const lockError = await claimSessionLock(admin, { game: GAME, sessionId, hostId: userId });
  if (lockError) return { response: lockError };
  const slotError = await claimMemberSlot(admin, { userId, game: GAME, sessionId, role: "player" });
  if (slotError) {
    await releaseSessionLock(admin, sessionId);
    return { response: slotError };
  }
  // host_id only records who started it; it gives that person no controls beyond the pot, cancelling the lobby and
  // removing players.
  const { data: created, error } = await admin
    .from("in_between_sessions")
    .insert({
      id: sessionId,
      host_id: userId,
      status: "lobby",
      server_run: true,
      min_players: MIN_PLAYERS,
      last_activity_at: iso(Date.now()),
      pot_buyin: opts.pot_buyin,
      pot_payout: opts.pot_payout,
    })
    .select()
    .single();
  if (error || !created) {
    await releaseSessionLock(admin, sessionId);
    await releaseMemberSlot(admin, { userId, sessionId, slotKind: "active" });
    return { response: jsonResponse({ error: "Could not create the game" }, 500) };
  }
  await admin.from("in_between_participants").insert({ session_id: sessionId, user_id: userId, seat_order: 0 });
  return { session: created };
}

// ---------------------------------------------------------------------------
// Server-run game flow (no human host)
// ---------------------------------------------------------------------------

/** Ends a game that nobody won (cancelled, idle, everybody left, ended by a Mod), frees the lock and everyone's seat. */
async function endSession(admin: Admin, sessionId: string, reason: string): Promise<void> {
  const { data: ended } = await admin
    .from("in_between_sessions")
    .update({ status: "ended", ended_at: iso(Date.now()), spectator_id: null, end_reason: reason, phase: null, phase_deadline: null })
    .eq("id", sessionId)
    .neq("status", "ended")
    .select("id")
    .maybeSingle();
  await releaseSessionLock(admin, sessionId);
  if (!ended) return; // somebody else already ended it
  await payGameRewards(admin, GAME, sessionId); // pays only for a walkover; cancelled / idle / empty / mod pay nothing
  await finalizeRoom(admin, sessionId); // nobody won: every buy-in goes back and the chat is cleared
  await broadcast(admin, sessionId, "session_ended", { reason });
}

/** Closes the session if nobody has done anything for too long. Returns true if it closed. */
async function closeIfIdle(admin: Admin, session: any): Promise<boolean> {
  if (session.status === "ended") return false;
  const limit = session.status === "lobby" || session.status === "starting" ? LOBBY_IDLE_MS : GAME_IDLE_MS;
  const last = Date.parse(session.last_activity_at ?? session.created_at);
  if (Date.now() - last <= limit) return false;
  await endSession(admin, session.id, "idle");
  return true;
}

/** Players currently in the lobby / game (not left). */
async function seatedPlayers(admin: Admin, sessionId: string) {
  const { data } = await admin
    .from("in_between_participants")
    .select("user_id, ready, last_seen_at, joined_at")
    .eq("session_id", sessionId)
    .is("abandoned_at", null)
    .order("joined_at", { ascending: true });
  return data ?? [];
}

/** Puts a session back to an open lobby (someone un-readied, left, or dropped). */
async function cancelCountdown(admin: Admin, sessionId: string) {
  const { data } = await admin
    .from("in_between_sessions")
    .update({ status: "lobby", countdown_ends_at: null })
    .eq("id", sessionId)
    .eq("status", "starting")
    .select("id")
    .maybeSingle();
  if (data) await broadcast(admin, sessionId, "lobby_update", { started: false });
}

/** Starts the 3-second countdown if everyone is ready and enough players are in. */
async function maybeStartCountdown(admin: Admin, session: any) {
  const roster = await seatedPlayers(admin, session.id);
  const allReady = roster.length >= neededPlayers(session) && roster.every((p) => p.ready);
  if (!allReady) return;
  const endsAt = Date.now() + COUNTDOWN_MS;
  const { data } = await admin
    .from("in_between_sessions")
    .update({ status: "starting", countdown_ends_at: iso(endsAt), last_activity_at: iso(Date.now()) })
    .eq("id", session.id)
    .eq("status", "lobby")
    .select("id")
    .maybeSingle();
  if (data) await broadcast(admin, session.id, "countdown_started", { ends_at_ms: endsAt });
}

/** Countdown finished: seat everyone in join order and deal round one. Only the first caller to flip 'starting' -> 'live' does it. */
async function dealGame(admin: Admin, session: any) {
  const startedAt = Date.now();
  const { data: won } = await admin
    .from("in_between_sessions")
    .update({ status: "live", started_at: iso(startedAt), countdown_ends_at: null, round_no: 0, phase: null, phase_deadline: null, quiet_rounds: 0, fold_off: false, last_activity_at: iso(startedAt) })
    .eq("id", session.id)
    .eq("status", "starting")
    .select("id")
    .maybeSingle();
  if (!won) return;
  const sessionId = session.id as string;

  // Seats follow join order. Move to temporary seat numbers first so the (session, seat) uniqueness never clashes.
  const players = await seatedPlayers(admin, sessionId);
  for (let i = 0; i < players.length; i++) {
    await admin.from("in_between_participants").update({ seat_order: 100 + i }).eq("session_id", sessionId).eq("user_id", players[i].user_id);
  }
  for (let i = 0; i < players.length; i++) {
    await admin
      .from("in_between_participants")
      .update({ seat_order: i, decided: false, out_round: null, finish_rank: null, finished_at: null, missed_turns: 0, last_seen_at: iso(startedAt) })
      .eq("session_id", sessionId)
      .eq("user_id", players[i].user_id);
  }
  await admin.from("in_between_deck_state").upsert({ session_id: sessionId, draw_pile: [] }, { onConflict: "session_id" });
  await broadcast(admin, sessionId, "lobby_update", { started: true });
  await dealRound(admin, sessionId, 0, null);
}

/**
 * Deals the next round. `expectedRound` / `expectedPhase` say which moment this call is for: the compare-and-set below
 * means only the first caller deals, however many browsers nudge the server at once.
 */
async function dealRound(admin: Admin, sessionId: string, expectedRound: number, expectedPhase: "reveal" | null) {
  const roster = await getRoster(admin, sessionId);
  const alive = roster.filter(inRound);
  if (alive.length < 2) {
    if (alive.length === 1) await finalizeWin(admin, sessionId, alive[0].user_id, "walkover");
    else await endSession(admin, sessionId, "empty");
    return;
  }
  const { data: s } = await admin.from("in_between_sessions").select("quiet_rounds, pot_buyin").eq("id", sessionId).single();
  const foldOff = foldIsOff(s?.quiet_rounds ?? 0);

  let claim = admin
    .from("in_between_sessions")
    .update({
      round_no: expectedRound + 1,
      phase: "deciding",
      phase_deadline: iso(Date.now() + DECISION_MS),
      fold_off: foldOff,
      bet_cap: betCap(s?.pot_buyin ?? 0, expectedRound + 1),
      bet_amount: 0,
      ...stamp(),
    })
    .eq("id", sessionId)
    .eq("status", "live")
    .eq("round_no", expectedRound);
  claim = expectedPhase === null ? claim.is("phase", null) : claim.eq("phase", expectedPhase);
  const { data: won } = await claim.select("id, round_no").maybeSingle();
  if (!won) return;
  const round = won.round_no as number;

  // A fresh shuffled deck every round: no card counting across rounds.
  const pile = shuffleDeck(buildDeck());
  const inPlay: Card[] = [];
  const hands = alive.map((p) => {
    const { posts, redeals } = dealPosts(pile, inPlay);
    return { session_id: sessionId, user_id: p.user_id, round_no: round, cards: posts, choice: null, bet: 0, redeals };
  });
  await Promise.all([
    admin.from("in_between_deck_state").upsert({ session_id: sessionId, draw_pile: pile }, { onConflict: "session_id" }),
    admin.from("in_between_hands").upsert(hands, { onConflict: "session_id,user_id" }),
    admin.from("in_between_participants").update({ decided: false, round_bet: 0 }).eq("session_id", sessionId),
  ]);
  await broadcast(admin, sessionId, "round_started", { round_no: round, fold_off: foldOff });
}

/** Records how the game ended: final places, the winner, rewards, the pot and the record. Safe to call twice. */
async function finalizeWin(admin: Admin, sessionId: string, winnerId: string, reason: "win" | "walkover") {
  const roster = await getRoster(admin, sessionId);
  const ranks = computeRanks(
    roster.map((p) => ({ user_id: p.user_id, out_round: p.out_round, abandoned: !!p.abandoned_at })),
    winnerId
  );
  await Promise.all(
    roster
      .filter((p) => ranks.has(p.user_id))
      .map((p) =>
        admin
          .from("in_between_participants")
          .update({ finish_rank: ranks.get(p.user_id), ...(p.user_id === winnerId ? { finished_at: iso(Date.now()) } : {}) })
          .eq("id", p.id)
      )
  );
  const { data: ended } = await admin
    .from("in_between_sessions")
    .update({ status: "ended", winner_id: winnerId, end_reason: reason, ended_at: iso(Date.now()), spectator_id: null, phase_deadline: null })
    .eq("id", sessionId)
    .neq("status", "ended")
    .select("id")
    .maybeSingle();
  await releaseSessionLock(admin, sessionId);
  if (!ended) return;
  // Rewards: participation for everyone who stayed (knocked-out players count); win bonus only for a win, not a walkover.
  await payGameRewards(admin, GAME, sessionId);
  await finalizeRoom(admin, sessionId); // hall-of-fame record and the pot (a walkover refunds everyone)
  await broadcast(admin, sessionId, "game_ended", { winner_user_id: winnerId, walkover: reason === "walkover" });
}

/**
 * Ends the choosing. If somebody raised and others still have to answer, this opens step two and stops there.
 * Otherwise it settles the round: draws a third card for every player who dealt, decides who is out, writes the public log, and
 * either ends the game or starts the 5-second reveal. Everything is worked out in memory first, then one
 * compare-and-set on the session claims it, so two callers can never settle the same round twice.
 */
async function settleRound(admin: Admin, sessionId: string) {
  const { data: s } = await admin.from("in_between_sessions").select("*").eq("id", sessionId).maybeSingle();
  if (!s || s.status !== "live" || (s.phase !== "deciding" && s.phase !== "calling")) return;
  const round = s.round_no as number;

  if (s.phase === "deciding") {
    const { data: step, error } = await admin.rpc("in_between_open_calling", { p_session: sessionId, p_round: round, p_ms: CALL_MS });
    if (error) {
      console.error("in_between_open_calling failed", error.message);
      return;
    }
    if (step === "opened") await broadcast(admin, sessionId, "betting_opened", { round_no: round });
    if (step !== "none") return;
  }

  const roster = await getRoster(admin, sessionId);
  const alive = roster.filter(inRound);
  if (s.phase === "calling" && !alive.every((p) => p.decided)) return; // still waiting on someone
  const { data: handRows } = await admin.from("in_between_hands").select("user_id, cards, choice, bet, round_no").eq("session_id", sessionId).eq("round_no", round);
  const hands = new Map<string, { cards: [Card, Card]; choice: "deal" | "fold" | "raise" | null; bet: number }>(
    (handRows ?? []).map((h: any) => [h.user_id, { cards: h.cards as [Card, Card], choice: h.choice, bet: h.bet ?? 0 }])
  );
  const { data: deck } = await admin.from("in_between_deck_state").select("draw_pile").eq("session_id", sessionId).maybeSingle();
  const pile: Card[] = [...((deck?.draw_pile as Card[]) ?? [])];
  const inPlay: Card[] = [...hands.values()].flatMap((h) => h.cards);

  const entries: RoundEntry[] = [];
  const log: Record<string, unknown>[] = [];
  for (const p of alive) {
    const h = hands.get(p.user_id);
    // No cards on file (a deal that never finished) or nothing chosen: a safe Fold, unless Fold is off, then a Deal needs cards.
    // Someone who never matched the raise is folded.
    const unmatched = s.phase === "calling" && !!h && h.bet < (s.bet_amount ?? 0);
    const choice: "deal" | "fold" =
      h && !unmatched && (h.choice === "deal" || h.choice === "raise" || (h.choice === null && s.fold_off)) ? "deal" : "fold";
    const bet = h?.bet ? { bet: h.bet } : {};
    if (choice === "fold" || !h) {
      entries.push({ user_id: p.user_id, choice: "fold" });
      log.push({ user_id: p.user_id, choice: "fold", outcome: "safe", ...bet }); // folded hands are never shown
      continue;
    }
    const third = drawCard(pile, inPlay);
    inPlay.push(third);
    const outcome = judgeThird(h.cards, third);
    entries.push({ user_id: p.user_id, choice: "deal", outcome });
    log.push({ user_id: p.user_id, choice: "deal", cards: h.cards, third, outcome, ...bet });
  }

  const res = resolveRound(entries, s.quiet_rounds ?? 0);
  const ending = !!res.gameWinner;

  const { data: claimed } = await admin
    .from("in_between_sessions")
    .update({
      phase: "reveal",
      phase_deadline: ending ? null : iso(Date.now() + REVEAL_MS),
      quiet_rounds: res.quietRounds,
      state_version: (s.state_version ?? 0) + 1,
      // Written with the settle so a game-ending round can always be finished later, even if this call stops part-way.
      ...(res.gameWinner ? { winner_id: res.gameWinner } : {}),
      ...stamp(),
    })
    .eq("id", sessionId)
    .eq("status", "live")
    .eq("phase", s.phase)
    .eq("round_no", round)
    .select("id")
    .maybeSingle();
  if (!claimed) return; // someone else settled it

  if (res.knockedOut.length > 0) {
    await admin.from("in_between_participants").update({ out_round: round }).eq("session_id", sessionId).in("user_id", res.knockedOut);
  }
  await Promise.all([
    admin.from("in_between_rounds").upsert({ session_id: sessionId, round_no: round, results: log, winners: res.winners.length }, { onConflict: "session_id,round_no", ignoreDuplicates: true }),
    admin.from("in_between_deck_state").update({ draw_pile: pile }).eq("session_id", sessionId),
  ]);
  await broadcast(admin, sessionId, "round_settled", { round_no: round, winners: res.winners.length, ending });
  if (res.gameWinner) await finalizeWin(admin, sessionId, res.gameWinner, "win");
}

/**
 * A player leaves for good (pressed Leave, dropped for 2 minutes, or timed out 3 rounds in a row): they are out of the
 * round, earn nothing and cannot rejoin. If one player is left in, that player wins by walkover (no win bonus).
 */
async function abandonPlayer(admin: Admin, sessionId: string, userId: string, why: "left" | "dropped" | "missed" | "removed") {
  // Mark first so only the first caller carries on.
  const { data: marked } = await admin
    .from("in_between_participants")
    .update({ abandoned_at: iso(Date.now()), ready: false, decided: true })
    .eq("session_id", sessionId)
    .eq("user_id", userId)
    .is("abandoned_at", null)
    .select("user_id")
    .maybeSingle();
  if (!marked) return;
  await releaseMemberSlot(admin, { userId, sessionId, slotKind: "active" });
  // Leaving or dropping leaves their money in the pot. A player the starter removed gets back everything they put in
  // (buy-in, raises and calls).
  if (why === "removed") await releaseStake(admin, sessionId, userId);
  else await forfeitStake(admin, sessionId, userId);
  await admin.from("in_between_hands").delete().eq("session_id", sessionId).eq("user_id", userId);

  const { data: s } = await admin.from("in_between_sessions").select("*").eq("id", sessionId).single();
  if (!s || s.status === "ended") return;
  const roster = await getRoster(admin, sessionId);
  const alive = roster.filter(inRound);

  await admin.from("in_between_sessions").update({ state_version: (s.state_version ?? 0) + 1, ...stamp() }).eq("id", sessionId).eq("status", "live");
  await broadcast(admin, sessionId, "player_left", { user_id: userId, why });

  if (alive.length === 0) {
    await endSession(admin, sessionId, "empty");
    return;
  }
  if (alive.length === 1) {
    // Everyone else left or was knocked out. A win by abandon is a walkover: no win bonus.
    await finalizeWin(admin, sessionId, alive[0].user_id, "walkover");
    return;
  }
  // The leaver may have been the only player still to choose.
  if ((s.phase === "deciding" || s.phase === "calling") && alive.every((p) => p.decided)) await settleRound(admin, sessionId);
}

/** The 30 seconds ran out: anyone who has not chosen is folded (or dealt, when Fold is off). Three in a row counts as leaving. */
async function timeoutRound(admin: Admin, s: any) {
  if (s.status !== "live" || s.phase !== "deciding" || !s.phase_deadline) return;
  if (Date.now() < Date.parse(s.phase_deadline) + DECISION_GRACE_MS) return;
  const sessionId = s.id as string;

  let roster = await getRoster(admin, sessionId);
  for (const p of roster.filter((x) => inRound(x) && !x.decided)) {
    if ((p.missed_turns ?? 0) + 1 >= MAX_MISSED_ROUNDS) await abandonPlayer(admin, sessionId, p.user_id, "missed");
  }
  const { data: fresh } = await admin.from("in_between_sessions").select("*").eq("id", sessionId).maybeSingle();
  if (!fresh || fresh.status !== "live" || fresh.phase !== "deciding" || fresh.round_no !== s.round_no) return;

  roster = await getRoster(admin, sessionId);
  for (const p of roster.filter((x) => inRound(x) && !x.decided)) {
    const auto = fresh.fold_off ? "deal" : "fold";
    await admin.from("in_between_hands").update({ choice: auto }).eq("session_id", sessionId).eq("user_id", p.user_id).eq("round_no", fresh.round_no).is("choice", null);
    await admin.from("in_between_participants").update({ decided: true, missed_turns: (p.missed_turns ?? 0) + 1 }).eq("id", p.id);
  }
  await settleRound(admin, sessionId);
}

/** Step two ran out: anyone who has not answered the raise is folded. Nothing is ever spent for them. */
async function timeoutCall(admin: Admin, s: any) {
  if (s.status !== "live" || s.phase !== "calling" || !s.phase_deadline) return;
  if (Date.now() < Date.parse(s.phase_deadline) + DECISION_GRACE_MS) return;
  const sessionId = s.id as string;
  for (const p of (await getRoster(admin, sessionId)).filter((x) => inRound(x) && !x.decided)) {
    // Claim the player first, so a call landing at the same moment is either fully paid or not at all.
    const { data: claimed } = await admin
      .from("in_between_participants")
      .update({ decided: true })
      .eq("id", p.id)
      .eq("decided", false)
      .select("id")
      .maybeSingle();
    if (claimed) await admin.from("in_between_hands").update({ choice: "fold" }).eq("session_id", sessionId).eq("user_id", p.user_id).eq("round_no", s.round_no);
  }
  await settleRound(admin, sessionId);
}

/** Marks players who went quiet for 2+ minutes as having left. Knocked-out players are not in the game any more, so they are left alone. */
async function sweepDropped(admin: Admin, session: any) {
  const cutoff = iso(Date.now() - DROP_GRACE_MS);
  if (session.status === "lobby" || session.status === "starting") {
    // Before the game starts a dropped player just loses their seat.
    const { data: gone } = await admin
      .from("in_between_participants")
      .delete()
      .eq("session_id", session.id)
      .lt("last_seen_at", cutoff)
      .select("user_id");
    for (const g of gone ?? []) {
      await releaseMemberSlot(admin, { userId: g.user_id, sessionId: session.id, slotKind: "active" });
      await releaseStake(admin, session.id, g.user_id);
    }
    if ((gone ?? []).length > 0 && session.status === "starting") await cancelCountdown(admin, session.id);
    return;
  }
  if (session.status !== "live") return;
  const { data: dropped } = await admin
    .from("in_between_participants")
    .select("user_id")
    .eq("session_id", session.id)
    .is("abandoned_at", null)
    .is("out_round", null)
    .lt("last_seen_at", cutoff);
  for (const d of dropped ?? []) {
    await abandonPlayer(admin, session.id, d.user_id, "dropped");
  }
}

Deno.serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  const auth = await requireMember(req);
  if ("error" in auth) return auth.error;
  const { user } = auth;

  const admin = getAdminClient();

  try {
    const body = await req.json();
    const { action, session_id } = body;

    switch (action) {
      // ---------------------------------------------------------------
      // Starting and the lobby. Nobody hosts: any member starts a game, players
      // tag themselves ready, and a 3-second countdown deals the first round.
      // ---------------------------------------------------------------
      case "start_game": {
        const made = await createLobby(admin, user.id, { pot_buyin: 0, pot_payout: "winner" }); // the table agrees a pot in the lobby
        if ("response" in made) return made.response;
        return jsonResponse({ session: made.session });
      }

      case "join_game": {
        const { data: session } = await admin.from("in_between_sessions").select("*").eq("id", session_id).maybeSingle();
        if (!session) return jsonResponse({ error: "Game not found" }, 404);
        if (session.status === "ended") return jsonResponse({ error: "This game has ended" }, 409);

        const { data: existing } = await admin.from("in_between_participants").select("abandoned_at").eq("session_id", session_id).eq("user_id", user.id).maybeSingle();
        if (existing?.abandoned_at) {
          return jsonResponse({ error: "You left this game, so you can't rejoin it. You can join or start another once it ends." }, 409);
        }
        if (existing) {
          await admin.from("in_between_participants").update({ last_seen_at: iso(Date.now()) }).eq("session_id", session_id).eq("user_id", user.id);
          return jsonResponse({ ok: true }); // already joined (e.g. refresh)
        }
        if (session.status === "starting") return jsonResponse({ error: "Everyone is ready and the game is about to start. You can watch it instead." }, 409);
        if (session.status !== "lobby") return jsonResponse({ error: "This game has already started. You can watch it instead." }, 409);

        const { data: seats } = await admin.from("in_between_participants").select("seat_order").eq("session_id", session_id);
        if ((seats ?? []).length >= MAX_PLAYERS) return jsonResponse({ error: `This game is full (${MAX_PLAYERS} players max)` }, 409);

        const slotError = await claimMemberSlot(admin, { userId: user.id, game: GAME, sessionId: session_id, role: "player" });
        if (slotError) return slotError;
        const nextSeat = (seats ?? []).reduce((m, r) => Math.max(m, r.seat_order), -1) + 1;
        const { error } = await admin.from("in_between_participants").insert({ session_id, user_id: user.id, seat_order: nextSeat });
        if (error) {
          await releaseMemberSlot(admin, { userId: user.id, sessionId: session_id, slotKind: "active" });
          return jsonResponse({ error: "Could not join. Please try again." }, 500);
        }
        await admin.from("in_between_sessions").update(stamp()).eq("id", session_id);
        return jsonResponse({ ok: true });
      }

      case "leave_lobby": {
        const { data: session } = await admin.from("in_between_sessions").select("status").eq("id", session_id).maybeSingle();
        if (!session) return jsonResponse({ error: "Game not found" }, 404);
        if (!["lobby", "starting"].includes(session.status)) return jsonResponse({ error: "The game has started. Use Leave game instead." }, 409);
        await releaseStake(admin, session_id, user.id);
        await admin.from("in_between_participants").delete().eq("session_id", session_id).eq("user_id", user.id);
        await releaseMemberSlot(admin, { userId: user.id, sessionId: session_id, slotKind: "active" });
        const left = await seatedPlayers(admin, session_id);
        if (left.length === 0) await endSession(admin, session_id, "cancelled");
        else if (session.status === "starting") await cancelCountdown(admin, session_id);
        return jsonResponse({ ok: true });
      }

      // The starter (or a MOD) removes a player, for example someone who has to step away. From the lobby they can
      // join again. Mid-game they are out of the round and can't rejoin.
      case "remove_player": {
        const target = body.target_user_id;
        const check = await checkRemove(admin, { sessions: "in_between_sessions", participants: "in_between_participants" }, {
          sessionId: session_id, actorId: user.id, isMod: !!auth.profile.is_mod, targetId: target,
        });
        if (!check.ok) return jsonResponse({ error: check.error }, check.code);

        if (check.status === "lobby" || check.status === "starting") {
          await releaseStake(admin, session_id, target);
          await admin.from("in_between_participants").delete().eq("session_id", session_id).eq("user_id", target);
          await releaseMemberSlot(admin, { userId: target, sessionId: session_id, slotKind: "active" });
          await admin.from("in_between_sessions").update(stamp()).eq("id", session_id);
          await broadcast(admin, session_id, "player_removed", { user_id: target });
          const left = await seatedPlayers(admin, session_id);
          if (left.length === 0) await endSession(admin, session_id, "cancelled");
          else if (check.status === "starting") await cancelCountdown(admin, session_id);
          // The removed player may have been the only one not ready.
          const { data: fresh } = await admin.from("in_between_sessions").select("*").eq("id", session_id).maybeSingle();
          if (fresh?.status === "lobby") await maybeStartCountdown(admin, fresh);
          return jsonResponse({ ok: true });
        }
        // A knocked-out player isn't holding anyone up, and removing them would wrongly refund money they lost.
        const { data: seat } = await admin.from("in_between_participants").select("out_round").eq("session_id", session_id).eq("user_id", target).maybeSingle();
        if (seat?.out_round != null) return jsonResponse({ error: "That player is already out" }, 409);
        await abandonPlayer(admin, session_id, target, "removed");
        return jsonResponse({ ok: true });
      }

      case "set_ready": {
        const { data: session } = await admin.from("in_between_sessions").select("*").eq("id", session_id).maybeSingle();
        if (!session) return jsonResponse({ error: "Game not found" }, 404);
        const { data: me } = await admin.from("in_between_participants").select("abandoned_at").eq("session_id", session_id).eq("user_id", user.id).maybeSingle();
        if (!me || me.abandoned_at) return jsonResponse({ error: "You're not in this game" }, 403);
        if (!["lobby", "starting"].includes(session.status)) return jsonResponse({ error: "The game has already started" }, 409);
        const ready = body.ready === true;
        if (ready && (session.pot_buyin ?? 0) > 0) {
          // Ready means "I accept the buy-in": it is held from the wallet until the game ends.
          const held = await holdStake(admin, GAME, session_id, user.id, session.pot_buyin);
          if (held === "insufficient") {
            return jsonResponse({ error: "You don't have enough deskbits for this buy-in. Ask the table to pick a smaller pot." }, 409);
          }
          if (held !== "held" && held !== "already_held") {
            return jsonResponse({ error: "Couldn't take the buy-in. Please try again." }, 409);
          }
          // The pot may have been changed while we were taking it: if so, give it straight back.
          const { data: fresh } = await admin.from("in_between_sessions").select("pot_buyin").eq("id", session_id).single();
          if (fresh && fresh.pot_buyin !== session.pot_buyin) {
            await releaseStake(admin, session_id, user.id);
            return jsonResponse({ error: "The table pot just changed. Check it and press Ready again." }, 409);
          }
        }
        if (!ready) await releaseStake(admin, session_id, user.id);
        await admin.from("in_between_participants").update({ ready, last_seen_at: iso(Date.now()) }).eq("session_id", session_id).eq("user_id", user.id);
        await admin.from("in_between_sessions").update(stamp()).eq("id", session_id);
        if (!ready && session.status === "starting") await cancelCountdown(admin, session_id);
        if (ready && session.status === "lobby") await maybeStartCountdown(admin, session);
        return jsonResponse({ ok: true });
      }

      // The table pot. Only the member who started the game (or a MOD) sets it, and only in the lobby.
      // Changing it gives every buy-in back and un-readies everyone, so nobody is ever held to a pot they didn't accept.
      case "set_pot": {
        const { data: session } = await admin.from("in_between_sessions").select("status, host_id, pot_buyin, pot_payout").eq("id", session_id).maybeSingle();
        if (!session) return jsonResponse({ error: "Game not found" }, 404);
        if (!["lobby", "starting"].includes(session.status)) {
          return jsonResponse({ error: "The pot can only be changed before the game starts" }, 409);
        }
        if (session.host_id !== user.id && !auth.profile.is_mod) {
          return jsonResponse({ error: "Only the member who started this game can change the pot" }, 403);
        }
        const buyin = Number(body.buyin);
        const payout: PotPayout = body.payout === "top3" ? "top3" : "winner";
        if (!(POT_LADDER as readonly number[]).includes(buyin)) return jsonResponse({ error: "That buy-in isn't one of the options" }, 400);
        if (buyin === (session.pot_buyin ?? 0) && payout === session.pot_payout) return jsonResponse({ ok: true });
        await admin
          .from("in_between_sessions")
          .update({ pot_buyin: buyin, pot_payout: payout, status: "lobby", countdown_ends_at: null, last_activity_at: iso(Date.now()) })
          .eq("id", session_id)
          .in("status", ["lobby", "starting"]);
        await refundAll(admin, session_id);
        await admin.from("in_between_participants").update({ ready: false }).eq("session_id", session_id).is("abandoned_at", null);
        await broadcast(admin, session_id, "lobby_update", { started: false });
        return jsonResponse({ ok: true });
      }

      // After a game: open the next lobby with the same table, or join the one a friend already opened.
      case "play_again": {
        const { data: session } = await admin.from("in_between_sessions").select("*").eq("id", session_id).maybeSingle();
        if (!session) return jsonResponse({ error: "Game not found" }, 404);
        if (session.status !== "ended") return jsonResponse({ error: "This game is still going" }, 409);
        const { data: me } = await admin.from("in_between_participants").select("abandoned_at").eq("session_id", session_id).eq("user_id", user.id).maybeSingle();
        if (!me || me.abandoned_at) return jsonResponse({ error: "Only players who stayed to the end can play again" }, 403);

        const joinNext = async (nextId: string) => {
          const { data: next } = await admin.from("in_between_sessions").select("id, status").eq("id", nextId).maybeSingle();
          if (!next || next.status !== "lobby") return jsonResponse({ error: "The next game has already started or closed. Head back to the lobby." }, 409);
          const { data: seats } = await admin.from("in_between_participants").select("user_id, seat_order").eq("session_id", nextId);
          if (!(seats ?? []).some((r) => r.user_id === user.id)) {
            if ((seats ?? []).length >= MAX_PLAYERS) return jsonResponse({ error: "The next game is full" }, 409);
            const slotError = await claimMemberSlot(admin, { userId: user.id, game: GAME, sessionId: nextId, role: "player" });
            if (slotError) return slotError;
            const nextSeat = (seats ?? []).reduce((m, r) => Math.max(m, r.seat_order), -1) + 1;
            const { error } = await admin.from("in_between_participants").insert({ session_id: nextId, user_id: user.id, seat_order: nextSeat });
            if (error) {
              await releaseMemberSlot(admin, { userId: user.id, sessionId: nextId, slotKind: "active" });
              return jsonResponse({ error: "Could not join the next game" }, 500);
            }
            await admin.from("in_between_sessions").update(stamp()).eq("id", nextId);
          }
          return jsonResponse({ ok: true, session_id: nextId });
        };

        if (session.next_session_id) return await joinNext(session.next_session_id);

        const made = await createLobby(admin, user.id, {
          pot_buyin: session.pot_buyin ?? 0,
          pot_payout: (session.pot_payout ?? "winner") as PotPayout,
        });
        if ("response" in made) {
          // Someone else may have just opened it: give their write a moment to land, then join theirs.
          for (let i = 0; i < 4; i++) {
            await new Promise((r) => setTimeout(r, 400));
            const { data: again } = await admin.from("in_between_sessions").select("next_session_id").eq("id", session_id).single();
            if (again?.next_session_id) return await joinNext(again.next_session_id);
          }
          return made.response;
        }
        const { data: claimed } = await admin
          .from("in_between_sessions")
          .update({ next_session_id: made.session.id })
          .eq("id", session_id)
          .is("next_session_id", null)
          .select("id")
          .maybeSingle();
        if (!claimed) {
          // Lost a race (shouldn't happen: the game lock lets only one lobby exist). Back out and join the winner.
          await endSession(admin, made.session.id, "cancelled");
          const { data: again } = await admin.from("in_between_sessions").select("next_session_id").eq("id", session_id).single();
          if (again?.next_session_id) return await joinNext(again.next_session_id);
          return jsonResponse({ error: "Couldn't open the next game. Please try again." }, 409);
        }
        return jsonResponse({ ok: true, session_id: made.session.id });
      }

      case "cancel_game": {
        const { data: session } = await admin.from("in_between_sessions").select("status, host_id").eq("id", session_id).maybeSingle();
        if (!session) return jsonResponse({ error: "Game not found" }, 404);
        if (!["lobby", "starting"].includes(session.status)) {
          return jsonResponse({ error: "A game that has started can't be cancelled. Players can leave it instead." }, 409);
        }
        if (session.host_id !== user.id && !auth.profile.is_mod) {
          return jsonResponse({ error: "Only the member who started this game can cancel it" }, 403);
        }
        await endSession(admin, session_id, "cancelled");
        return jsonResponse({ ok: true });
      }

      // A MOD can end any game that is stuck. Nobody wins, everyone's buy-in goes back, nobody is paid.
      case "mod_end_game": {
        if (!auth.profile.is_mod) return jsonResponse({ error: "Only a MOD can do that" }, 403);
        const { data: session } = await admin.from("in_between_sessions").select("status").eq("id", session_id).maybeSingle();
        if (!session) return jsonResponse({ error: "Game not found" }, 404);
        if (session.status === "ended") return jsonResponse({ ok: true });
        await endSession(admin, session_id, "mod");
        return jsonResponse({ ok: true });
      }

      case "force_release_lock": {
        const { released, error: forceError } = await forceReleaseSessionLock(admin, {
          game: GAME,
          // A member who started the game is not its host, so only a MOD may clear a live game's lock.
          callerId: auth.profile.is_mod ? user.id : "",
          callerIsMod: !!auth.profile.is_mod,
        });
        if (forceError) return forceError;
        return jsonResponse({ ok: true, released });
      }

      // Leaving a game that is under way. Still in: no rewards, no rejoining. Already knocked out: they took part, so
      // this just frees their seat so they can join another game.
      case "abandon": {
        const { data: session } = await admin.from("in_between_sessions").select("status").eq("id", session_id).maybeSingle();
        if (!session || session.status === "ended") return jsonResponse({ ok: true });
        if (["lobby", "starting"].includes(session.status)) {
          await releaseStake(admin, session_id, user.id);
          await admin.from("in_between_participants").delete().eq("session_id", session_id).eq("user_id", user.id);
          await releaseMemberSlot(admin, { userId: user.id, sessionId: session_id, slotKind: "active" });
          const left = await seatedPlayers(admin, session_id);
          if (left.length === 0) await endSession(admin, session_id, "cancelled");
          else if (session.status === "starting") await cancelCountdown(admin, session_id);
          return jsonResponse({ ok: true });
        }
        const { data: me } = await admin.from("in_between_participants").select("out_round, abandoned_at").eq("session_id", session_id).eq("user_id", user.id).maybeSingle();
        if (me && !me.abandoned_at && me.out_round !== null) {
          await releaseMemberSlot(admin, { userId: user.id, sessionId: session_id, slotKind: "active" });
          return jsonResponse({ ok: true });
        }
        await abandonPlayer(admin, session_id, user.id, "left");
        return jsonResponse({ ok: true });
      }

      // The player's choice: "deal" (or call), "fold", or "raise" with an amount. in_between_act checks it and takes
      // any deskbits in one transaction. A second tap changes nothing.
      case "choose": {
        const choice = ["deal", "fold", "raise"].includes(body.choice) ? (body.choice as string) : null;
        if (!choice) return jsonResponse({ error: "Choose Deal, Fold or Raise" }, 400);
        const amount = choice === "raise" ? Number(body.amount) : 0;
        if (!Number.isInteger(amount)) return jsonResponse({ error: "Pick a raise amount" }, 400);
        const { data: result, error } = await admin.rpc("in_between_act", { p_session: session_id, p_user: user.id, p_choice: choice, p_amount: amount });
        if (error) {
          console.error("in_between_act failed", error.message);
          return jsonResponse({ error: "Couldn't save your choice. Please try again." }, 500);
        }
        const status = result?.status as string;
        if (status === "already") {
          return result.same
            ? jsonResponse({ ok: true, already: true })
            : jsonResponse({ error: "You've already chosen. Your choice is locked." }, 409);
        }
        if (status !== "ok") {
          const messages: Record<string, string> = {
            nothing: "There's nothing to choose right now",
            late: "Time's up for this round",
            not_player: "You're not in this game",
            out: "You're out of this game. You can keep watching.",
            no_hand: "Your cards are still being dealt. Try again in a moment.",
            fold_off: "Fold is off this round. Everyone has to deal.",
            bad_amount: "That raise is over this round's limit",
            insufficient: "You don't have enough deskbits for that",
            no_stake: "You're not in this table's pot",
          };
          return jsonResponse({ error: messages[status] ?? "That choice isn't available" }, 409);
        }
        await admin.from("in_between_sessions").update(stamp()).eq("id", session_id);
        await broadcast(admin, session_id, "player_decided", { user_id: user.id });

        // Everyone locked in: move on now instead of waiting for the clock.
        const roster = await getRoster(admin, session_id);
        if (roster.filter(inRound).every((p) => p.decided)) await settleRound(admin, session_id);
        return jsonResponse({ ok: true });
      }

      // Heartbeat + pacer: safe to call as often as you like. It only acts when something is actually due, and
      // only one caller's change takes effect.
      case "advance": {
        let { data: s } = await admin.from("in_between_sessions").select("*").eq("id", session_id).maybeSingle();
        if (!s) return jsonResponse({ error: "Game not found" }, 404);
        await admin.from("in_between_participants").update({ last_seen_at: iso(Date.now()) }).eq("session_id", session_id).eq("user_id", user.id).is("abandoned_at", null);
        if (s.status === "ended") {
          // A pot that wasn't settled when the game ended (a failure at that moment) is settled now.
          if ((s.pot_buyin ?? 0) > 0) await finalizePot(admin, session_id);
          return jsonResponse({ status: "ended", server_now_ms: Date.now() });
        }
        if (await closeIfIdle(admin, s)) return jsonResponse({ status: "ended", server_now_ms: Date.now() });

        await sweepDropped(admin, s);
        ({ data: s } = await admin.from("in_between_sessions").select("*").eq("id", session_id).single());
        if (!s || s.status === "ended") return jsonResponse({ status: "ended", server_now_ms: Date.now() });

        if ((await seatedPlayers(admin, session_id)).length === 0) {
          await endSession(admin, session_id, "empty");
          return jsonResponse({ status: "ended", server_now_ms: Date.now() });
        }

        const now = Date.now();
        if (s.status === "starting" && s.countdown_ends_at && now >= Date.parse(s.countdown_ends_at)) {
          const roster = await seatedPlayers(admin, session_id);
          if (roster.length >= neededPlayers(s) && roster.every((p) => p.ready)) await dealGame(admin, s);
          else await cancelCountdown(admin, session_id);
        } else if (s.status === "live") {
          if (s.round_no === 0 || !s.phase) {
            // A deal that never finished (the server stopped part-way): don't leave players stuck.
            if (s.started_at && now - Date.parse(s.started_at) > 15_000) await endSession(admin, session_id, "cancelled");
          } else if (s.phase === "deciding") {
            await timeoutRound(admin, s);
          } else if (s.phase === "calling") {
            await timeoutCall(admin, s);
          } else if (s.phase === "reveal") {
            if (!s.phase_deadline) {
              // The round that ended the game was settled but the ending did not finish: finish it.
              if (s.winner_id) await finalizeWin(admin, session_id, s.winner_id, "win");
              else {
                const alive = (await getRoster(admin, session_id)).filter(inRound);
                if (alive.length === 1) await finalizeWin(admin, session_id, alive[0].user_id, "walkover");
              }
            } else if (now >= Date.parse(s.phase_deadline)) {
              await dealRound(admin, session_id, s.round_no, "reveal");
            }
          }
        }
        const { data: after } = await admin.from("in_between_sessions").select("status").eq("id", session_id).single();
        return jsonResponse({ status: after?.status ?? "ended", server_now_ms: Date.now() });
      }

      default:
        return jsonResponse({ error: `Unknown action: ${action}` }, 400);
    }
  } catch (err) {
    console.error("in-between-play crashed", err);
    return jsonResponse({ error: "Unexpected server error" }, 500);
  }
});

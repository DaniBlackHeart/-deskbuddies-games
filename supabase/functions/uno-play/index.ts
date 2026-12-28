// uno-play
// Members call this for every player-side action: joining, playing a
// card (including jump-ins), drawing, passing, calling/catching UNO, and
// challenging a Wild Draw Four. Grading/legality happens entirely here
// using the service-role client — nobody's hand or the draw pile order
// ever reaches a browser that isn't supposed to see it (see uno_hands'
// RLS in 0011_uno.sql).
//
// Ruleset (per project decision): official rules + draw-stacking + jump-in
// + the 7-0 house rule + the Wild Draw Four challenge. Scoping note on
// the challenge: it only ever checks against the MOST RECENT card added
// to a stacked +4 chain (pending_draw_from_user_id / pending_draw_prev_color
// track just that one link), not the full history of a multi-player
// stack. That's a deliberate simplification — a fully general N-player
// stacked-challenge resolution is a lot of extra state for a rules
// interaction that's already an edge case of an edge case.
//
// Room kit (added 13 Dec 2026): the table pot (set_pot, buy-ins held on Ready), play_again, and the hall-of-fame
// record written when a game is played to a win. UNO is one round per game, so the "result" is the single winner
// plus everyone's cards left. The pot only ever pays deskbits, never XP.
//
// Optimistic concurrency: every state-mutating action takes
// `expected_version` and the write is conditioned on `state_version`
// still matching (see 0011_uno.sql's comment on that column). This is
// what makes jump-in safe — two players racing to jump on the same
// discard can't both win — and it also protects against a stale
// draw/pass arriving after the round already moved on, same spirit as
// trivia-answer's double-submission guard.

import {
  jsonResponse,
  handleOptions,
  getAdminClient,
  requireMember,
  drawUnoCards,
  buildUnoDeck,
  shuffle,
  claimSessionLock,
  isUnoLegalPlayAgainst,
  isUnoJumpInMatch,
  isUnoWildCard,
  releaseSessionLock,
  claimMemberSlot,
  releaseMemberSlot,
  type UnoCard,
  type UnoColor,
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

type Admin = ReturnType<typeof getAdminClient>;

// ---- Rules of the game (agreed 2 Dec 2026) ---------------------------------
const MIN_PLAYERS = 2;
const MAX_PLAYERS = 10;
const HAND_SIZE = 7;
const COUNTDOWN_MS = 3_000;       // after everyone is ready
const TURN_MS = 60_000;           // one turn
const TURN_GRACE_MS = 1_000;      // latency allowance before a turn counts as missed
const MAX_MISSED_TURNS = 3;       // in a row = counts as leaving
const DROP_GRACE_MS = 2 * 60_000; // a dropped connection counts as leaving after this
const LOBBY_IDLE_MS = 10 * 60_000;
const GAME_IDLE_MS = 5 * 60_000;
const UNO_COLORS: UnoColor[] = ["red", "yellow", "green", "blue"];

const iso = (ms: number) => new Date(ms).toISOString();
/** Session columns to refresh whenever somebody does something. */
const stamp = () => ({ last_activity_at: iso(Date.now()) });
/** ...and whenever the turn moves on: a fresh 60 seconds for the next player. */
const turnPatch = () => ({ last_activity_at: iso(Date.now()), turn_deadline: iso(Date.now() + TURN_MS) });

async function broadcast(admin: ReturnType<typeof getAdminClient>, sessionId: string, event: string, payload: unknown) {
  const channel = admin.channel(`uno-session-${sessionId}`);
  await channel.send({ type: "broadcast", event, payload });
}

type ParticipantRow = {
  id: string;
  user_id: string;
  seat_order: number;
  hand_count: number;
  has_called_uno: boolean;
  finished_at: string | null;
  abandoned_at: string | null;
  missed_turns: number;
  profiles?: { username: string } | null;
};

/**
 * Everyone seated, in seat order (seats are 0..N-1 and match the array index).
 * Players who left mid-game stay in the list with `abandoned_at` set so seats
 * stay put; turn order steps over them (see stepSeat).
 */
async function getRoster(admin: ReturnType<typeof getAdminClient>, sessionId: string): Promise<ParticipantRow[]> {
  const { data } = await admin
    .from("uno_participants")
    .select("id, user_id, seat_order, hand_count, has_called_uno, finished_at, abandoned_at, missed_turns, profiles(username)")
    .eq("session_id", sessionId)
    .order("seat_order", { ascending: true });
  return (data as unknown as ParticipantRow[]) ?? [];
}

const activeOf = (roster: ParticipantRow[]) => roster.filter((p) => !p.abandoned_at);

/** Moves `steps` seats around the table in `dir`, skipping anyone who has left. */
function stepSeat(roster: ParticipantRow[], from: number, dir: 1 | -1, steps = 1): number {
  const n = roster.length;
  let seat = from;
  for (let i = 0; i < steps; i++) {
    for (let k = 0; k < n; k++) {
      seat = (((seat + dir) % n) + n) % n;
      if (!roster[seat].abandoned_at) break;
    }
  }
  return seat;
}

function cardsEqual(a: UnoCard, b: UnoCard) {
  return a.color === b.color && a.value === b.value;
}

/** The draw pile + discard history live in their own table (uno_deck_state) — see 0011_uno.sql's comment on why. */
async function getDeckState(admin: ReturnType<typeof getAdminClient>, sessionId: string): Promise<{ draw_pile: UnoCard[]; discard_pile: UnoCard[] }> {
  const { data } = await admin.from("uno_deck_state").select("draw_pile, discard_pile").eq("session_id", sessionId).single();
  return { draw_pile: (data?.draw_pile as UnoCard[]) ?? [], discard_pile: (data?.discard_pile as UnoCard[]) ?? [] };
}

async function saveDeckState(admin: ReturnType<typeof getAdminClient>, sessionId: string, drawPile: UnoCard[], discardPile: UnoCard[]) {
  await admin.from("uno_deck_state").update({ draw_pile: drawPile, discard_pile: discardPile }).eq("session_id", sessionId);
}

/** Removes the first matching card from a hand. Returns null if it wasn't there — never trust the client's claim that they hold it. */
function removeFromHand(hand: UnoCard[], card: UnoCard): UnoCard[] | null {
  const idx = hand.findIndex((c) => cardsEqual(c, card));
  if (idx === -1) return null;
  const next = [...hand];
  next.splice(idx, 1);
  return next;
}

/** Ends the game: winner takes rank 1, everyone else ranked by remaining hand_count ascending (display only, doesn't affect anything gameplay-wise). */
async function finalizeWin(admin: ReturnType<typeof getAdminClient>, sessionId: string, winnerId: string, roster: ParticipantRow[], winnerHandCount: number, reason: "win" | "walkover" = "win") {
  const others = roster
    .filter((p) => p.user_id !== winnerId && !p.abandoned_at)
    .map((p) => ({ ...p, hand_count: p.user_id === winnerId ? winnerHandCount : p.hand_count }))
    .sort((a, b) => a.hand_count - b.hand_count);

  await admin.from("uno_participants").update({ finished_at: new Date().toISOString(), finish_rank: 1 }).eq("session_id", sessionId).eq("user_id", winnerId);
  await Promise.all(
    others.map((p, i) =>
      admin.from("uno_participants").update({ finish_rank: i + 2 }).eq("session_id", sessionId).eq("user_id", p.user_id)
    )
  );

  await releaseSessionLock(admin, sessionId);

  await admin
    .from("uno_sessions")
    .update({ status: "ended", winner_id: winnerId, end_reason: reason, ended_at: new Date().toISOString(), spectator_id: null })
    .eq("id", sessionId);

  // Rewards: participation for everyone still in; win bonus only for 'win' (not a walkover).
  await payGameRewards(admin, "uno", sessionId);
  // Hall-of-fame record and the table pot (a walkover refunds everyone).
  await finalizeRoom(admin, sessionId);
}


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
 * "Score" here ranks the players who stayed: the winner first, then fewest cards left (ties share).
 */
async function finalizePot(admin: Admin, sessionId: string) {
  const { data: session } = await admin
    .from("uno_sessions")
    .select("pot_buyin, pot_payout, end_reason, winner_id")
    .eq("id", sessionId)
    .maybeSingle();
  if (!session || (session.pot_buyin ?? 0) <= 0) return;
  let board: { user_id: string; score: number }[] | null = null;
  if (session.end_reason === "win" && session.winner_id) {
    const { data: stayed } = await admin
      .from("uno_participants")
      .select("user_id, hand_count")
      .eq("session_id", sessionId)
      .is("abandoned_at", null);
    board = (stayed ?? []).map((p: any) => ({
      user_id: p.user_id,
      score: p.user_id === session.winner_id ? 1000 : Math.max(1, 500 - (p.hand_count ?? 0)),
    }));
  }
  await settleOrRefund(admin, sessionId, (session.pot_payout ?? "winner") as PotPayout, board);
}

/** Everything that follows a game's end: the hall-of-fame record, the pot, and the chat. */
async function finalizeRoom(admin: Admin, sessionId: string) {
  try {
    const { data: session } = await admin.from("uno_sessions").select("end_reason, winner_id").eq("id", sessionId).maybeSingle();
    const completed = session?.end_reason === "win" && !!session?.winner_id;
    if (completed) {
      const { data: stayed } = await admin
        .from("uno_participants")
        .select("user_id, finish_rank")
        .eq("session_id", sessionId)
        .is("abandoned_at", null);
      const rows = (stayed ?? []).filter((p: any) => p.finish_rank);
      if (rows.length >= 2) {
        await admin.from("game_results").upsert(
          rows.map((p: any) => ({
            session_id: sessionId,
            game: "uno",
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
    if (!completed) await admin.from("room_messages").delete().eq("game", "uno").eq("session_id", sessionId);
  } catch (err) {
    console.error("uno finalizeRoom failed", err);
  }
}

/** Opens a fresh lobby for `userId`: takes the game's one lock and the starter's seat. */
async function createLobby(
  admin: Admin,
  userId: string,
  opts: { pot_buyin: number; pot_payout: PotPayout }
): Promise<{ session: any } | { response: Response }> {
  // A leftover idle session shouldn't block a new one.
  const { data: lock } = await admin.from("active_session_lock").select("session_id").eq("game", "uno").maybeSingle();
  if (lock) {
    const { data: old } = await admin.from("uno_sessions").select("*").eq("id", lock.session_id).maybeSingle();
    if (old) await closeIfIdle(admin, old);
  }

  await admin.rpc("pot_refund_stale"); // buy-ins left behind by a game closed in SQL go back

  const sessionId = crypto.randomUUID();
  const lockError = await claimSessionLock(admin, { game: "uno", sessionId, hostId: userId });
  if (lockError) return { response: lockError };
  const slotError = await claimMemberSlot(admin, { userId, game: "uno", sessionId, role: "player" });
  if (slotError) {
    await releaseSessionLock(admin, sessionId);
    return { response: slotError };
  }
  // host_id only records who started it; it gives that person no controls beyond the pot and cancelling the lobby.
  const { data: created, error } = await admin
    .from("uno_sessions")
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
  await admin.from("uno_participants").insert({ session_id: sessionId, user_id: userId, seat_order: 0 });
  return { session: created };
}

// ---------------------------------------------------------------------------
// Server-run game flow (no human host)
// ---------------------------------------------------------------------------

/** Ends a game that nobody won (cancelled, idle, everybody left), frees the game's lock and everyone's seat. */
async function endSession(admin: Admin, sessionId: string, reason: string): Promise<void> {
  const { data: ended } = await admin
    .from("uno_sessions")
    .update({ status: "ended", ended_at: iso(Date.now()), spectator_id: null, end_reason: reason })
    .eq("id", sessionId)
    .neq("status", "ended")
    .select("id")
    .maybeSingle();
  await releaseSessionLock(admin, sessionId);
  if (!ended) return; // somebody else already ended it
  await payGameRewards(admin, "uno", sessionId); // pays only for a walkover; cancelled / idle / empty pay nothing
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
    .from("uno_participants")
    .select("user_id, ready, last_seen_at, joined_at")
    .eq("session_id", sessionId)
    .is("abandoned_at", null)
    .order("joined_at", { ascending: true });
  return data ?? [];
}

/** Puts a session back to an open lobby (someone un-readied, left, or dropped). */
async function cancelCountdown(admin: Admin, sessionId: string) {
  const { data } = await admin
    .from("uno_sessions")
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
    .from("uno_sessions")
    .update({ status: "starting", countdown_ends_at: iso(endsAt), last_activity_at: iso(Date.now()) })
    .eq("id", session.id)
    .eq("status", "lobby")
    .select("id")
    .maybeSingle();
  if (data) await broadcast(admin, session.id, "countdown_started", { ends_at_ms: endsAt });
}

/** Countdown finished: shuffle, deal, flip the first card and start turn one. Only the first caller to flip 'starting' -> 'live' does the dealing. */
async function dealGame(admin: Admin, session: any) {
  const startedAt = Date.now();
  const { data: won } = await admin
    .from("uno_sessions")
    .update({ status: "live", started_at: iso(startedAt), countdown_ends_at: null, last_activity_at: iso(startedAt) })
    .eq("id", session.id)
    .eq("status", "starting")
    .select("id")
    .maybeSingle();
  if (!won) return;
  const sessionId = session.id as string;

  // Seats follow join order. Move to temporary seat numbers first so the
  // (session, seat) uniqueness never clashes mid-way.
  const players = await seatedPlayers(admin, sessionId);
  for (let i = 0; i < players.length; i++) {
    await admin.from("uno_participants").update({ seat_order: 100 + i }).eq("session_id", sessionId).eq("user_id", players[i].user_id);
  }
  for (let i = 0; i < players.length; i++) {
    await admin.from("uno_participants").update({ seat_order: i }).eq("session_id", sessionId).eq("user_id", players[i].user_id);
  }
  const N = players.length;

  let deck = shuffle(buildUnoDeck());
  const hands = new Map<string, UnoCard[]>(players.map((p) => [p.user_id, []]));
  for (let round = 0; round < HAND_SIZE; round++) {
    for (const p of players) {
      const card = deck.pop();
      if (card) hands.get(p.user_id)!.push(card);
    }
  }
  await Promise.all(
    players.map((p) =>
      Promise.all([
        admin.from("uno_hands").upsert({ session_id: sessionId, user_id: p.user_id, hand: hands.get(p.user_id) }, { onConflict: "session_id,user_id" }),
        admin
          .from("uno_participants")
          .update({ hand_count: HAND_SIZE, has_called_uno: false, finished_at: null, finish_rank: null, missed_turns: 0, last_seen_at: iso(startedAt) })
          .eq("session_id", sessionId)
          .eq("user_id", p.user_id),
      ])
    )
  );

  // Flip the starting card. A Wild Draw Four can't start a game: shuffle it back and flip again.
  let starter: UnoCard | undefined;
  for (let attempts = 0; attempts < 20 && deck.length > 0; attempts++) {
    const candidate = deck.pop()!;
    if (candidate.value === "wild4") {
      deck = shuffle([...deck, candidate]);
      continue;
    }
    starter = candidate;
    break;
  }
  if (!starter) {
    await endSession(admin, sessionId, "cancelled");
    return;
  }

  // The starting card's effect, as if seat 0 had just played it.
  const seatAfter = (from: number, dir: 1 | -1, steps: number) => (((from + dir * steps) % N) + N) % N;
  let direction: 1 | -1 = 1;
  let color: UnoColor;
  let turnSeat: number;
  let pendingDraw = 0;
  let pendingType: "draw_two" | null = null;
  let pendingFrom: string | null = null;
  if (starter.value === "wild") {
    color = UNO_COLORS[Math.floor(Math.random() * UNO_COLORS.length)];
    turnSeat = 0;
  } else {
    color = starter.color as UnoColor;
    if (starter.value === "skip") {
      turnSeat = seatAfter(0, direction, 2);
    } else if (starter.value === "reverse") {
      direction = N === 2 ? 1 : -1;
      turnSeat = seatAfter(0, direction, N === 2 ? 2 : 1);
    } else if (starter.value === "draw2") {
      pendingDraw = 2;
      pendingType = "draw_two";
      pendingFrom = players[0].user_id;
      turnSeat = seatAfter(0, direction, 1);
    } else {
      turnSeat = 0;
    }
  }

  await admin.from("uno_deck_state").upsert({ session_id: sessionId, draw_pile: deck, discard_pile: [] }, { onConflict: "session_id" });
  await admin
    .from("uno_sessions")
    .update({
      direction,
      current_color: color,
      current_turn_user_id: players[turnSeat].user_id,
      drawn_this_turn: false,
      discard_top: starter,
      pending_draw: pendingDraw,
      pending_draw_type: pendingType,
      pending_draw_from_user_id: pendingFrom,
      pending_draw_prev_color: pendingType ? color : null,
      state_version: 0,
      ...turnPatch(),
    })
    .eq("id", sessionId);

  await broadcast(admin, sessionId, "lobby_update", { started: true });
  await broadcast(admin, sessionId, "game_started", { starter, current_turn_user_id: players[turnSeat].user_id });
}

/**
 * A player leaves for good (pressed Leave, dropped for 2 minutes, or missed 3 turns
 * in a row): their cards go back into the draw pile, their seat is skipped from now
 * on, and the game ends if only one player is left. No rewards for them, no rejoining.
 */
async function abandonPlayer(admin: Admin, sessionId: string, userId: string, why: "left" | "dropped" | "missed" | "removed") {
  // Mark first so only the first caller carries on.
  const { data: marked } = await admin
    .from("uno_participants")
    .update({ abandoned_at: iso(Date.now()), ready: false, hand_count: 0, has_called_uno: false })
    .eq("session_id", sessionId)
    .eq("user_id", userId)
    .is("abandoned_at", null)
    .select("user_id")
    .maybeSingle();
  if (!marked) return;
  await releaseMemberSlot(admin, { userId, sessionId, slotKind: "active" });
  // Leaving or going quiet leaves the buy-in in the pot. A player the starter removed gets theirs back.
  if (why === "removed") await releaseStake(admin, sessionId, userId);
  else await forfeitStake(admin, sessionId, userId);

  const { data: handRow } = await admin.from("uno_hands").select("hand").eq("session_id", sessionId).eq("user_id", userId).maybeSingle();
  const hand = (handRow?.hand as UnoCard[]) ?? [];
  if (hand.length > 0) {
    const deck = await getDeckState(admin, sessionId);
    await saveDeckState(admin, sessionId, shuffle([...deck.draw_pile, ...hand]), deck.discard_pile);
    await admin.from("uno_hands").update({ hand: [] }).eq("session_id", sessionId).eq("user_id", userId);
  }

  const { data: s } = await admin.from("uno_sessions").select("*").eq("id", sessionId).single();
  if (!s || s.status === "ended") return;
  const roster = await getRoster(admin, sessionId);
  const active = activeOf(roster);

  if (active.length === 0) {
    await endSession(admin, sessionId, "empty");
    return;
  }
  if (active.length === 1) {
    // Everyone else left: the game just ends. end_reason 'walkover' keeps a win bonus from being paid later.
    await finalizeWin(admin, sessionId, active[0].user_id, roster, active[0].hand_count, "walkover");
    await broadcast(admin, sessionId, "game_ended", { winner_user_id: active[0].user_id, walkover: true });
    return;
  }

  const patch: Record<string, unknown> = { state_version: s.state_version + 1, ...stamp() };
  // A +4 challenge needs the accused player's hand, which is gone.
  if (s.pending_draw_from_user_id === userId) patch.pending_draw_from_user_id = null;
  let nextUser = s.current_turn_user_id as string | null;
  if (s.current_turn_user_id === userId) {
    const seat = roster.find((p) => p.user_id === userId)?.seat_order ?? 0;
    nextUser = roster[stepSeat(roster, seat, s.direction, 1)]?.user_id ?? null;
    Object.assign(patch, {
      current_turn_user_id: nextUser,
      drawn_this_turn: false,
      pending_draw: 0,
      pending_draw_type: null,
      pending_draw_from_user_id: null,
      pending_draw_prev_color: null,
      ...turnPatch(),
    });
  }
  await admin.from("uno_sessions").update(patch).eq("id", sessionId).eq("status", "live");
  await broadcast(admin, sessionId, "player_left", { user_id: userId, why, next_turn_user_id: nextUser });
}

/** The current player's 60 seconds ran out: the server draws for them (1 card, or what they owe) and passes the turn. Three in a row counts as leaving. */
async function timeoutTurn(admin: Admin, s: any) {
  if (s.status !== "live" || !s.current_turn_user_id || !s.turn_deadline) return;
  if (Date.now() < Date.parse(s.turn_deadline) + TURN_GRACE_MS) return;
  const sessionId = s.id as string;
  const userId = s.current_turn_user_id as string;

  const roster = await getRoster(admin, sessionId);
  const me = roster.find((p) => p.user_id === userId);
  if (!me || me.abandoned_at) return;
  const missed = (me.missed_turns ?? 0) + 1;
  if (missed >= MAX_MISSED_TURNS) {
    await abandonPlayer(admin, sessionId, userId, "missed");
    return;
  }

  const owed = s.pending_draw_type ? s.pending_draw : s.drawn_this_turn ? 0 : 1;
  const deckState = await getDeckState(admin, sessionId);
  const { drawn, newDrawPile, newDiscardPile } = drawUnoCards(deckState.draw_pile, deckState.discard_pile, owed);
  const nextUser = roster[stepSeat(roster, me.seat_order, s.direction, 1)]?.user_id ?? userId;

  // Commit point: if the player moved in the meantime the version no longer matches and we do nothing.
  const { data: updated } = await admin
    .from("uno_sessions")
    .update({
      current_turn_user_id: nextUser,
      drawn_this_turn: false,
      pending_draw: 0,
      pending_draw_type: null,
      pending_draw_from_user_id: null,
      pending_draw_prev_color: null,
      state_version: s.state_version + 1,
      ...turnPatch(),
    })
    .eq("id", sessionId)
    .eq("state_version", s.state_version)
    .eq("status", "live")
    .select("id")
    .maybeSingle();
  if (!updated) return;

  if (drawn.length > 0) {
    const { data: handRow } = await admin.from("uno_hands").select("hand").eq("session_id", sessionId).eq("user_id", userId).single();
    const newHand = [...((handRow?.hand as UnoCard[]) ?? []), ...drawn];
    await Promise.all([
      admin.from("uno_hands").update({ hand: newHand }).eq("session_id", sessionId).eq("user_id", userId),
      admin.from("uno_participants").update({ hand_count: newHand.length, has_called_uno: false, missed_turns: missed }).eq("session_id", sessionId).eq("user_id", userId),
      saveDeckState(admin, sessionId, newDrawPile, newDiscardPile),
    ]);
  } else {
    await admin.from("uno_participants").update({ missed_turns: missed }).eq("session_id", sessionId).eq("user_id", userId);
  }
  await broadcast(admin, sessionId, "turn_timeout", { user_id: userId, count: drawn.length, next_turn_user_id: nextUser, missed_turns: missed });
}

/** Marks players who went quiet for 2+ minutes as having left. */
async function sweepDropped(admin: Admin, session: any) {
  const cutoff = iso(Date.now() - DROP_GRACE_MS);
  if (session.status === "lobby" || session.status === "starting") {
    // Before the game starts a dropped player just loses their seat.
    const { data: gone } = await admin
      .from("uno_participants")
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
    .from("uno_participants")
    .select("user_id")
    .eq("session_id", session.id)
    .is("abandoned_at", null)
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
      // tag themselves ready, and a 3-second countdown deals the cards.
      // ---------------------------------------------------------------
      case "start_game": {
        const made = await createLobby(admin, user.id, { pot_buyin: 0, pot_payout: "winner" }); // the table agrees a pot in the lobby
        if ("response" in made) return made.response;
        return jsonResponse({ session: made.session });
      }

      case "join_game": {
        const { data: session } = await admin.from("uno_sessions").select("*").eq("id", session_id).maybeSingle();
        if (!session) return jsonResponse({ error: "Game not found" }, 404);
        if (!session.server_run) return jsonResponse({ error: "This is an older game that can't be played any more" }, 409);
        if (session.status === "ended") return jsonResponse({ error: "This game has ended" }, 409);

        const { data: existing } = await admin.from("uno_participants").select("abandoned_at").eq("session_id", session_id).eq("user_id", user.id).maybeSingle();
        if (existing?.abandoned_at) {
          return jsonResponse({ error: "You left this game, so you can't rejoin it. You can join or start another once it ends." }, 409);
        }
        if (existing) {
          await admin.from("uno_participants").update({ last_seen_at: iso(Date.now()) }).eq("session_id", session_id).eq("user_id", user.id);
          return jsonResponse({ ok: true }); // already joined (e.g. refresh)
        }
        if (session.status === "starting") return jsonResponse({ error: "Everyone is ready and the game is about to start. You can watch it instead." }, 409);
        if (session.status !== "lobby") return jsonResponse({ error: "This game has already started. You can watch it instead." }, 409);

        const { data: seats } = await admin.from("uno_participants").select("seat_order").eq("session_id", session_id);
        if ((seats ?? []).length >= MAX_PLAYERS) return jsonResponse({ error: `This game is full (${MAX_PLAYERS} players max)` }, 409);

        const slotError = await claimMemberSlot(admin, { userId: user.id, game: "uno", sessionId: session_id, role: "player" });
        if (slotError) return slotError;
        const nextSeat = (seats ?? []).reduce((m, r) => Math.max(m, r.seat_order), -1) + 1;
        const { error } = await admin.from("uno_participants").insert({ session_id, user_id: user.id, seat_order: nextSeat });
        if (error) {
          await releaseMemberSlot(admin, { userId: user.id, sessionId: session_id, slotKind: "active" });
          return jsonResponse({ error: "Could not join. Please try again." }, 500);
        }
        await admin.from("uno_sessions").update(stamp()).eq("id", session_id);
        return jsonResponse({ ok: true });
      }

      case "leave_lobby": {
        const { data: session } = await admin.from("uno_sessions").select("status").eq("id", session_id).maybeSingle();
        if (!session) return jsonResponse({ error: "Game not found" }, 404);
        if (!["lobby", "starting"].includes(session.status)) return jsonResponse({ error: "The game has started. Use Leave game instead." }, 409);
        await releaseStake(admin, session_id, user.id);
        await admin.from("uno_participants").delete().eq("session_id", session_id).eq("user_id", user.id);
        await releaseMemberSlot(admin, { userId: user.id, sessionId: session_id, slotKind: "active" });
        const left = await seatedPlayers(admin, session_id);
        if (left.length === 0) await endSession(admin, session_id, "cancelled");
        else if (session.status === "starting") await cancelCountdown(admin, session_id);
        return jsonResponse({ ok: true });
      }

      case "set_ready": {
        const { data: session } = await admin.from("uno_sessions").select("*").eq("id", session_id).maybeSingle();
        if (!session) return jsonResponse({ error: "Game not found" }, 404);
        const { data: me } = await admin.from("uno_participants").select("abandoned_at").eq("session_id", session_id).eq("user_id", user.id).maybeSingle();
        if (!me || me.abandoned_at) return jsonResponse({ error: "You're not in this game" }, 403);
        if (!["lobby", "starting"].includes(session.status)) return jsonResponse({ error: "The game has already started" }, 409);
        const ready = body.ready === true;
        if (ready && (session.pot_buyin ?? 0) > 0) {
          // Ready means "I accept the buy-in": it is held from the wallet until the game ends.
          const held = await holdStake(admin, "uno", session_id, user.id, session.pot_buyin);
          if (held === "insufficient") {
            return jsonResponse({ error: "You don't have enough deskbits for this buy-in. Ask the table to pick a smaller pot." }, 409);
          }
          if (held !== "held" && held !== "already_held") {
            return jsonResponse({ error: "Couldn't take the buy-in. Please try again." }, 409);
          }
          // The pot may have been changed while we were taking it: if so, give it straight back.
          const { data: fresh } = await admin.from("uno_sessions").select("pot_buyin").eq("id", session_id).single();
          if (fresh && fresh.pot_buyin !== session.pot_buyin) {
            await releaseStake(admin, session_id, user.id);
            return jsonResponse({ error: "The table pot just changed. Check it and press Ready again." }, 409);
          }
        }
        if (!ready) await releaseStake(admin, session_id, user.id);
        await admin.from("uno_participants").update({ ready, last_seen_at: iso(Date.now()) }).eq("session_id", session_id).eq("user_id", user.id);
        await admin.from("uno_sessions").update(stamp()).eq("id", session_id);
        if (!ready && session.status === "starting") await cancelCountdown(admin, session_id);
        if (ready && session.status === "lobby") await maybeStartCountdown(admin, session);
        return jsonResponse({ ok: true });
      }

      // The table pot. Only the member who started the game (or a MOD) sets it, and only in the lobby.
      // Changing it gives every buy-in back and un-readies everyone, so nobody is ever held to a pot they didn't accept.
      case "set_pot": {
        const { data: session } = await admin.from("uno_sessions").select("status, host_id, pot_buyin, pot_payout").eq("id", session_id).maybeSingle();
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
          .from("uno_sessions")
          .update({ pot_buyin: buyin, pot_payout: payout, status: "lobby", countdown_ends_at: null, last_activity_at: iso(Date.now()) })
          .eq("id", session_id)
          .in("status", ["lobby", "starting"]);
        await refundAll(admin, session_id);
        await admin.from("uno_participants").update({ ready: false }).eq("session_id", session_id).is("abandoned_at", null);
        await broadcast(admin, session_id, "lobby_update", { started: false });
        return jsonResponse({ ok: true });
      }

      // After a game: open the next lobby with the same table, or join the one a friend already opened.
      case "play_again": {
        const { data: session } = await admin.from("uno_sessions").select("*").eq("id", session_id).maybeSingle();
        if (!session) return jsonResponse({ error: "Game not found" }, 404);
        if (session.status !== "ended") return jsonResponse({ error: "This game is still going" }, 409);
        const { data: me } = await admin.from("uno_participants").select("abandoned_at").eq("session_id", session_id).eq("user_id", user.id).maybeSingle();
        if (!me || me.abandoned_at) return jsonResponse({ error: "Only players who stayed to the end can play again" }, 403);

        const joinNext = async (nextId: string) => {
          const { data: next } = await admin.from("uno_sessions").select("id, status").eq("id", nextId).maybeSingle();
          if (!next || next.status !== "lobby") return jsonResponse({ error: "The next game has already started or closed. Head back to the lobby." }, 409);
          const { data: seats } = await admin.from("uno_participants").select("user_id, seat_order").eq("session_id", nextId);
          if (!(seats ?? []).some((r) => r.user_id === user.id)) {
            if ((seats ?? []).length >= MAX_PLAYERS) return jsonResponse({ error: "The next game is full" }, 409);
            const slotError = await claimMemberSlot(admin, { userId: user.id, game: "uno", sessionId: nextId, role: "player" });
            if (slotError) return slotError;
            const nextSeat = (seats ?? []).reduce((m, r) => Math.max(m, r.seat_order), -1) + 1;
            const { error } = await admin.from("uno_participants").insert({ session_id: nextId, user_id: user.id, seat_order: nextSeat });
            if (error) {
              await releaseMemberSlot(admin, { userId: user.id, sessionId: nextId, slotKind: "active" });
              return jsonResponse({ error: "Could not join the next game" }, 500);
            }
            await admin.from("uno_sessions").update(stamp()).eq("id", nextId);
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
            const { data: again } = await admin.from("uno_sessions").select("next_session_id").eq("id", session_id).single();
            if (again?.next_session_id) return await joinNext(again.next_session_id);
          }
          return made.response;
        }
        const { data: claimed } = await admin
          .from("uno_sessions")
          .update({ next_session_id: made.session.id })
          .eq("id", session_id)
          .is("next_session_id", null)
          .select("id")
          .maybeSingle();
        if (!claimed) {
          // Lost a race (shouldn't happen: the game lock lets only one lobby exist). Back out and join the winner.
          await endSession(admin, made.session.id, "cancelled");
          const { data: again } = await admin.from("uno_sessions").select("next_session_id").eq("id", session_id).single();
          if (again?.next_session_id) return await joinNext(again.next_session_id);
          return jsonResponse({ error: "Couldn't open the next game. Please try again." }, 409);
        }
        return jsonResponse({ ok: true, session_id: made.session.id });
      }

      case "cancel_game": {
        const { data: session } = await admin.from("uno_sessions").select("status, host_id").eq("id", session_id).maybeSingle();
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

      // Leaving a game that is under way: no rewards, no rejoining.
      case "abandon": {
        const { data: session } = await admin.from("uno_sessions").select("status").eq("id", session_id).maybeSingle();
        if (!session || session.status === "ended") return jsonResponse({ ok: true });
        if (["lobby", "starting"].includes(session.status)) {
          await releaseStake(admin, session_id, user.id);
          await admin.from("uno_participants").delete().eq("session_id", session_id).eq("user_id", user.id);
          await releaseMemberSlot(admin, { userId: user.id, sessionId: session_id, slotKind: "active" });
          const left = await seatedPlayers(admin, session_id);
          if (left.length === 0) await endSession(admin, session_id, "cancelled");
          else if (session.status === "starting") await cancelCountdown(admin, session_id);
          return jsonResponse({ ok: true });
        }
        await abandonPlayer(admin, session_id, user.id, "left");
        return jsonResponse({ ok: true });
      }

      // The starter (or a MOD) removes a player, for example someone who has to step away. From the lobby they can
      // join again. Mid-game their cards go back to the deck, play carries on without them and they can't rejoin.
      case "remove_player": {
        const target = body.target_user_id;
        const check = await checkRemove(admin, { sessions: "uno_sessions", participants: "uno_participants" }, {
          sessionId: session_id, actorId: user.id, isMod: !!auth.profile.is_mod, targetId: target,
        });
        if (!check.ok) return jsonResponse({ error: check.error }, check.code);

        if (check.status === "lobby" || check.status === "starting") {
          await releaseStake(admin, session_id, target);
          await admin.from("uno_participants").delete().eq("session_id", session_id).eq("user_id", target);
          await releaseMemberSlot(admin, { userId: target, sessionId: session_id, slotKind: "active" });
          await admin.from("uno_sessions").update(stamp()).eq("id", session_id);
          await broadcast(admin, session_id, "player_removed", { user_id: target });
          if ((await seatedPlayers(admin, session_id)).length === 0) {
            await endSession(admin, session_id, "cancelled");
          } else {
            // The people left may all be ready already.
            if (check.status === "starting") await cancelCountdown(admin, session_id);
            const { data: fresh } = await admin.from("uno_sessions").select("*").eq("id", session_id).single();
            if (fresh?.status === "lobby") await maybeStartCountdown(admin, fresh);
          }
          return jsonResponse({ ok: true });
        }
        await abandonPlayer(admin, session_id, target, "removed");
        return jsonResponse({ ok: true });
      }

      // Heartbeat + pacer: safe to call as often as you like. It only acts when
      // something is actually due, and only one caller's change takes effect.
      case "advance": {
        let { data: s } = await admin.from("uno_sessions").select("*").eq("id", session_id).maybeSingle();
        if (!s) return jsonResponse({ error: "Game not found" }, 404);
        if (!s.server_run) return jsonResponse({ status: s.status, server_now_ms: Date.now() });
        await admin.from("uno_participants").update({ last_seen_at: iso(Date.now()) }).eq("session_id", session_id).eq("user_id", user.id).is("abandoned_at", null);
        if (s.status === "ended") {
          // A pot that wasn't settled when the game ended (a failure at that moment) is settled now.
          if ((s.pot_buyin ?? 0) > 0) await finalizePot(admin, session_id);
          return jsonResponse({ status: "ended", server_now_ms: Date.now() });
        }
        if (await closeIfIdle(admin, s)) return jsonResponse({ status: "ended", server_now_ms: Date.now() });

        await sweepDropped(admin, s);
        ({ data: s } = await admin.from("uno_sessions").select("*").eq("id", session_id).single());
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
          if (!s.current_turn_user_id) {
            // A deal that never finished (the server stopped part-way): don't leave players stuck.
            if (s.started_at && now - Date.parse(s.started_at) > 15_000) await endSession(admin, session_id, "cancelled");
          } else {
            await timeoutTurn(admin, s);
          }
        }
        const { data: after } = await admin.from("uno_sessions").select("status").eq("id", session_id).single();
        return jsonResponse({ status: after?.status ?? "ended", server_now_ms: Date.now() });
      }

      // ---------------------------------------------------------------
      // Playing a card — covers both a normal turn AND a jump-in.
      // ---------------------------------------------------------------
      case "play_card": {
        const { card, chosen_color, swap_with_user_id, called_uno, expected_version } = body as {
          card: UnoCard;
          chosen_color?: UnoColor;
          swap_with_user_id?: string;
          called_uno?: boolean;
          expected_version: number;
        };

        const { data: session } = await admin.from("uno_sessions").select("*").eq("id", session_id).single();
        if (!session) return jsonResponse({ error: "Session not found" }, 404);
        if (session.status !== "live") return jsonResponse({ error: "This game isn't live" }, 409);
        if (typeof expected_version === "number" && expected_version !== session.state_version) {
          return jsonResponse({ error: "The game state moved on — refresh and try again" }, 409);
        }

        const roster = await getRoster(admin, session_id);
        const actingIdx = roster.findIndex((p) => p.user_id === user.id);
        if (actingIdx === -1) return jsonResponse({ error: "You're not in this game" }, 403);
        if (roster[actingIdx].abandoned_at) return jsonResponse({ error: "You left this game" }, 403);
        const actingSeat = roster[actingIdx].seat_order;

        const isMyTurn = session.current_turn_user_id === user.id;
        const discardTop = session.discard_top as UnoCard | null;
        if (!discardTop) return jsonResponse({ error: "Game hasn't started" }, 409);

        let isJumpIn = false;
        if (isMyTurn) {
          if (!isUnoLegalPlayAgainst(card, discardTop, session.current_color, session.pending_draw_type)) {
            return jsonResponse({ error: "That card can't be played right now" }, 409);
          }
        } else {
          // Jump-in: legal any time, out of turn, only on an exact match, and
          // only while nobody's mid-obligation (keeps the stacking rules from
          // colliding with an out-of-turn interrupt).
          if (session.pending_draw_type) return jsonResponse({ error: "Can't jump in while a draw is pending" }, 409);
          if (!isUnoJumpInMatch(card, discardTop)) return jsonResponse({ error: "That's not an exact match — no jump-in" }, 409);
          isJumpIn = true;
        }

        if (isUnoWildCard(card) && !chosen_color) {
          return jsonResponse({ error: "Choose a color for that Wild" }, 400);
        }
        if (card.value === "7" && !swap_with_user_id) {
          return jsonResponse({ error: "Choose who to swap hands with" }, 400);
        }
        if (card.value === "7" && !activeOf(roster).some((p) => p.user_id === swap_with_user_id && p.user_id !== user.id)) {
          return jsonResponse({ error: "Pick another player still in the game" }, 400);
        }

        const { data: handRow } = await admin.from("uno_hands").select("hand").eq("session_id", session_id).eq("user_id", user.id).single();
        const hand = (handRow?.hand as UnoCard[]) ?? [];
        const newHand = removeFromHand(hand, card);
        if (!newHand) return jsonResponse({ error: "You don't have that card" }, 409);

        const newHandCount = newHand.length;
        const willHaveCalledUno = newHandCount === 1 && !!called_uno;
        const deckState = await getDeckState(admin, session_id);
        const newDiscardPile = [...deckState.discard_pile, discardTop];

        // Everything above this line is pure validation/computation — no
        // writes yet. The conditional update below (guarded on
        // state_version) is the actual commit point: if it fails, we
        // return 409 having touched nothing, so a jump-in that loses a
        // race can't leave the loser's hand mutated for a play that
        // never counted.

        if (newHandCount === 0) {
          const { data: updated } = await admin
            .from("uno_sessions")
            .update({ discard_top: card, state_version: session.state_version + 1, ...stamp() })
            .eq("id", session_id)
            .eq("state_version", session.state_version)
            .select()
            .maybeSingle();
          if (!updated) return jsonResponse({ error: "The game state moved on — refresh and try again" }, 409);

          await Promise.all([
            admin.from("uno_hands").update({ hand: newHand }).eq("session_id", session_id).eq("user_id", user.id),
            admin.from("uno_participants").update({ hand_count: 0, has_called_uno: false }).eq("session_id", session_id).eq("user_id", user.id),
            saveDeckState(admin, session_id, deckState.draw_pile, newDiscardPile),
          ]);
          await finalizeWin(admin, session_id, user.id, roster, 0);
          await broadcast(admin, session_id, "game_ended", { winner_user_id: user.id, card });
          return jsonResponse({ ok: true, won: true });
        }

        const A = activeOf(roster).length; // players still in the game
        const prevColor = session.current_color as UnoColor;
        const newColor: UnoColor = isUnoWildCard(card) ? (chosen_color as UnoColor) : (card.color as UnoColor);
        let newDirection: 1 | -1 = session.direction;
        let nextSeat: number;
        let newPendingDraw = 0;
        let newPendingType: "draw_two" | "draw_four" | null = null;
        let newPendingFrom: string | null = null;
        let newPendingPrevColor: UnoColor | null = null;

        switch (card.value) {
          case "skip":
            nextSeat = stepSeat(roster, actingSeat, newDirection, 2);
            break;
          case "reverse":
            if (A === 2) {
              nextSeat = stepSeat(roster, actingSeat, newDirection, 2); // acts as a skip 1-on-1
            } else {
              newDirection = (session.direction * -1) as 1 | -1;
              nextSeat = stepSeat(roster, actingSeat, newDirection, 1);
            }
            break;
          case "draw2":
            newPendingDraw = (session.pending_draw_type === "draw_two" ? session.pending_draw : 0) + 2;
            newPendingType = "draw_two";
            newPendingFrom = user.id;
            newPendingPrevColor = prevColor;
            nextSeat = stepSeat(roster, actingSeat, newDirection, 1);
            break;
          case "wild4":
            newPendingDraw = (session.pending_draw_type === "draw_four" ? session.pending_draw : 0) + 4;
            newPendingType = "draw_four";
            newPendingFrom = user.id;
            newPendingPrevColor = prevColor; // the color that was active before THIS wild4 — what a challenge checks against
            nextSeat = stepSeat(roster, actingSeat, newDirection, 1);
            break;
          default:
            nextSeat = stepSeat(roster, actingSeat, newDirection, 1);
        }

        const nextUser = roster[nextSeat]?.user_id ?? session.current_turn_user_id;

        // --- Commit point. ---
        const { data: updated } = await admin
          .from("uno_sessions")
          .update({
            discard_top: card,
            current_color: newColor,
            direction: newDirection,
            current_turn_user_id: nextUser,
            drawn_this_turn: false,
            pending_draw: newPendingDraw,
            pending_draw_type: newPendingType,
            pending_draw_from_user_id: newPendingFrom,
            pending_draw_prev_color: newPendingPrevColor,
            state_version: session.state_version + 1,
            ...turnPatch(),
          })
          .eq("id", session_id)
          .eq("state_version", session.state_version)
          .select()
          .maybeSingle();

        if (!updated) return jsonResponse({ error: "The game state moved on — refresh and try again" }, 409);

        // From here on we've won the race — apply every side effect.
        await Promise.all([
          admin.from("uno_hands").update({ hand: newHand }).eq("session_id", session_id).eq("user_id", user.id),
          admin
            .from("uno_participants")
            .update({ hand_count: newHandCount, has_called_uno: willHaveCalledUno, missed_turns: 0 })
            .eq("session_id", session_id)
            .eq("user_id", user.id),
          saveDeckState(admin, session_id, deckState.draw_pile, newDiscardPile),
        ]);

        // 7-0 house rule side effects (in addition to the normal turn advance above).
        if (card.value === "7" && swap_with_user_id) {
          const [{ data: theirHandRow }] = await Promise.all([
            admin.from("uno_hands").select("hand").eq("session_id", session_id).eq("user_id", swap_with_user_id).single(),
          ]);
          const theirs = (theirHandRow?.hand as UnoCard[]) ?? [];
          await Promise.all([
            admin.from("uno_hands").update({ hand: theirs }).eq("session_id", session_id).eq("user_id", user.id),
            admin.from("uno_hands").update({ hand: newHand }).eq("session_id", session_id).eq("user_id", swap_with_user_id),
            admin.from("uno_participants").update({ hand_count: theirs.length }).eq("session_id", session_id).eq("user_id", user.id),
            admin.from("uno_participants").update({ hand_count: newHand.length }).eq("session_id", session_id).eq("user_id", swap_with_user_id),
          ]);
        }

        if (card.value === "0") {
          // Rotate in the direction of play among the players still in the game:
          // each receives the hand that was one step behind them.
          const active = activeOf(roster);
          const others = active.filter((p) => p.user_id !== user.id);
          const otherHands = await Promise.all(
            others.map((p) => admin.from("uno_hands").select("hand").eq("session_id", session_id).eq("user_id", p.user_id).single())
          );
          const handByUser = new Map<string, UnoCard[]>();
          handByUser.set(user.id, newHand);
          others.forEach((p, i) => handByUser.set(p.user_id, (otherHands[i].data?.hand as UnoCard[]) ?? []));
          const A2 = active.length;
          await Promise.all(
            active.map((p, i) => {
              const source = active[(((i - newDirection) % A2) + A2) % A2];
              const incoming = handByUser.get(source.user_id) ?? [];
              return Promise.all([
                admin.from("uno_hands").update({ hand: incoming }).eq("session_id", session_id).eq("user_id", p.user_id),
                admin.from("uno_participants").update({ hand_count: incoming.length }).eq("session_id", session_id).eq("user_id", p.user_id),
              ]);
            })
          );
        }

        await broadcast(admin, session_id, "card_played", {
          user_id: user.id,
          card,
          jump_in: isJumpIn,
          effect: card.value,
          next_turn_user_id: nextUser,
          current_color: newColor,
          pending_draw: newPendingDraw,
          pending_draw_type: newPendingType,
          hand_count: newHandCount,
          called_uno: willHaveCalledUno,
        });
        return jsonResponse({ ok: true });
      }

      // ---------------------------------------------------------------
      // Drawing — resolves a normal single draw, OR (if a +2/+4 is
      // pending) the whole forced draw at once, which always ends the
      // turn.
      // ---------------------------------------------------------------
      case "draw_card": {
        const { expected_version } = body as { expected_version: number };
        const { data: session } = await admin.from("uno_sessions").select("*").eq("id", session_id).single();
        if (!session) return jsonResponse({ error: "Session not found" }, 404);
        if (session.status !== "live") return jsonResponse({ error: "This game isn't live" }, 409);
        if (session.current_turn_user_id !== user.id) return jsonResponse({ error: "It's not your turn" }, 403);
        if (typeof expected_version === "number" && expected_version !== session.state_version) {
          return jsonResponse({ error: "The game state moved on — refresh and try again" }, 409);
        }

        const roster = await getRoster(admin, session_id);
        const actingSeat = roster.find((p) => p.user_id === user.id)?.seat_order ?? 0;

        const forcedCount = session.pending_draw_type ? session.pending_draw : session.drawn_this_turn ? 0 : 1;
        if (forcedCount === 0) return jsonResponse({ error: "You've already drawn this turn — play a card or pass" }, 409);

        const deckState = await getDeckState(admin, session_id);
        const { drawn, newDrawPile, newDiscardPile } = drawUnoCards(deckState.draw_pile, deckState.discard_pile, forcedCount);

        const wasForced = !!session.pending_draw_type;
        const sessionUpdate: Record<string, unknown> = { state_version: session.state_version + 1 };

        if (wasForced) {
          // Forced draw always ends the turn.
          const nextSeat = stepSeat(roster, actingSeat, session.direction, 1);
          Object.assign(sessionUpdate, {
            ...turnPatch(),
            current_turn_user_id: roster[nextSeat]?.user_id ?? session.current_turn_user_id,
            drawn_this_turn: false,
            pending_draw: 0,
            pending_draw_type: null,
            pending_draw_from_user_id: null,
            pending_draw_prev_color: null,
          });
        } else {
          sessionUpdate.drawn_this_turn = true;
          Object.assign(sessionUpdate, stamp());
        }

        // Commit point.
        const { data: updated } = await admin
          .from("uno_sessions")
          .update(sessionUpdate)
          .eq("id", session_id)
          .eq("state_version", session.state_version)
          .select()
          .maybeSingle();
        if (!updated) return jsonResponse({ error: "The game state moved on — refresh and try again" }, 409);

        const { data: handRow } = await admin.from("uno_hands").select("hand").eq("session_id", session_id).eq("user_id", user.id).single();
        const newHand = [...((handRow?.hand as UnoCard[]) ?? []), ...drawn];
        await Promise.all([
          admin.from("uno_hands").update({ hand: newHand }).eq("session_id", session_id).eq("user_id", user.id),
          admin.from("uno_participants").update({ hand_count: newHand.length, has_called_uno: false, missed_turns: 0 }).eq("session_id", session_id).eq("user_id", user.id),
          saveDeckState(admin, session_id, newDrawPile, newDiscardPile),
        ]);

        const playable = drawn.length === 1 && !!session.discard_top
          ? isUnoLegalPlayAgainst(drawn[0], session.discard_top as UnoCard, updated.current_color, null)
          : false;

        await broadcast(admin, session_id, wasForced ? "forced_draw" : "card_drawn", {
          user_id: user.id,
          count: drawn.length,
          forced: wasForced,
          next_turn_user_id: updated.current_turn_user_id,
        });
        return jsonResponse({ ok: true, drawn_count: drawn.length, playable });
      }

      case "pass_turn": {
        const { expected_version } = body as { expected_version: number };
        const { data: session } = await admin.from("uno_sessions").select("*").eq("id", session_id).single();
        if (!session) return jsonResponse({ error: "Session not found" }, 404);
        if (session.status !== "live") return jsonResponse({ error: "This game isn't live" }, 409);
        if (session.current_turn_user_id !== user.id) return jsonResponse({ error: "It's not your turn" }, 403);
        if (session.pending_draw_type) return jsonResponse({ error: "Draw first — there's a pending penalty" }, 409);
        if (!session.drawn_this_turn) return jsonResponse({ error: "Draw a card before passing" }, 409);
        if (typeof expected_version === "number" && expected_version !== session.state_version) {
          return jsonResponse({ error: "The game state moved on — refresh and try again" }, 409);
        }

        const roster = await getRoster(admin, session_id);
        const actingSeat = roster.find((p) => p.user_id === user.id)?.seat_order ?? 0;
        const nextSeat = stepSeat(roster, actingSeat, session.direction, 1);
        const nextUser = roster[nextSeat]?.user_id ?? session.current_turn_user_id;

        const { data: updated } = await admin
          .from("uno_sessions")
          .update({ current_turn_user_id: nextUser, drawn_this_turn: false, state_version: session.state_version + 1, ...turnPatch() })
          .eq("id", session_id)
          .eq("state_version", session.state_version)
          .select()
          .maybeSingle();
        if (!updated) return jsonResponse({ error: "The game state moved on — refresh and try again" }, 409);

        await admin.from("uno_participants").update({ missed_turns: 0 }).eq("session_id", session_id).eq("user_id", user.id);
        await broadcast(admin, session_id, "turn_passed", { user_id: user.id, next_turn_user_id: nextUser });
        return jsonResponse({ ok: true });
      }

      // ---------------------------------------------------------------
      // UNO! catching someone who forgot to call it.
      // ---------------------------------------------------------------
      case "catch_uno": {
        const { target_user_id } = body as { target_user_id: string };
        const { data: session } = await admin.from("uno_sessions").select("*").eq("id", session_id).single();
        if (!session) return jsonResponse({ error: "Session not found" }, 404);
        if (session.status !== "live") return jsonResponse({ error: "This game isn't live" }, 409);

        const { data: target } = await admin
          .from("uno_participants")
          .select("*")
          .eq("session_id", session_id)
          .eq("user_id", target_user_id)
          .single();
        if (!target) return jsonResponse({ error: "Player not found" }, 404);
        if (target.abandoned_at || target.hand_count !== 1 || target.has_called_uno || target.finished_at) {
          return jsonResponse({ error: "Nothing to catch — they're in the clear" }, 409);
        }

        const deckState = await getDeckState(admin, session_id);
        const { drawn, newDrawPile, newDiscardPile } = drawUnoCards(deckState.draw_pile, deckState.discard_pile, 2);
        const { data: handRow } = await admin.from("uno_hands").select("hand").eq("session_id", session_id).eq("user_id", target_user_id).single();
        const newHand = [...((handRow?.hand as UnoCard[]) ?? []), ...drawn];
        await admin.from("uno_hands").update({ hand: newHand }).eq("session_id", session_id).eq("user_id", target_user_id);
        await admin.from("uno_participants").update({ hand_count: newHand.length }).eq("session_id", session_id).eq("user_id", target_user_id);
        await admin.from("uno_sessions").update({ state_version: session.state_version + 1, ...stamp() }).eq("id", session_id);
        await saveDeckState(admin, session_id, newDrawPile, newDiscardPile);

        await broadcast(admin, session_id, "uno_caught", { caught_user_id: target_user_id, caught_by_user_id: user.id, penalty: drawn.length });
        return jsonResponse({ ok: true, penalty: drawn.length });
      }

      // ---------------------------------------------------------------
      // Wild Draw Four challenge.
      // ---------------------------------------------------------------
      case "challenge_wild_draw_four": {
        const { data: session } = await admin.from("uno_sessions").select("*").eq("id", session_id).single();
        if (!session) return jsonResponse({ error: "Session not found" }, 404);
        if (session.status !== "live") return jsonResponse({ error: "This game isn't live" }, 409);
        if (session.current_turn_user_id !== user.id) return jsonResponse({ error: "Only the player facing the draw can challenge" }, 403);
        if (session.pending_draw_type !== "draw_four") return jsonResponse({ error: "Nothing to challenge right now" }, 409);

        const accused = session.pending_draw_from_user_id as string | null;
        if (!accused) return jsonResponse({ error: "Nothing to challenge right now" }, 409);
        await admin.from("uno_participants").update({ missed_turns: 0 }).eq("session_id", session_id).eq("user_id", user.id);
        const { data: accusedHandRow } = await admin.from("uno_hands").select("hand").eq("session_id", session_id).eq("user_id", accused).single();
        const accusedHand = (accusedHandRow?.hand as UnoCard[]) ?? [];
        const hadAlternative = accusedHand.some((c) => c.color === session.pending_draw_prev_color);

        const roster = await getRoster(admin, session_id);
        const deckState = await getDeckState(admin, session_id);

        if (hadAlternative) {
          // Illegal play — the WD4 player eats the 4 instead.
          const { drawn, newDrawPile, newDiscardPile } = drawUnoCards(deckState.draw_pile, deckState.discard_pile, 4);
          const newHand = [...accusedHand, ...drawn];
          await admin.from("uno_hands").update({ hand: newHand }).eq("session_id", session_id).eq("user_id", accused);
          await admin.from("uno_participants").update({ hand_count: newHand.length }).eq("session_id", session_id).eq("user_id", accused);
          await admin
            .from("uno_sessions")
            .update({
              pending_draw: 0,
              pending_draw_type: null,
              pending_draw_from_user_id: null,
              pending_draw_prev_color: null,
              drawn_this_turn: false,
              state_version: session.state_version + 1,
              ...turnPatch(),
            })
            .eq("id", session_id);
          await saveDeckState(admin, session_id, newDrawPile, newDiscardPile);
          await broadcast(admin, session_id, "challenge_resolved", { success: true, accused_user_id: accused, penalty_to: accused, penalty: drawn.length });
          return jsonResponse({ ok: true, success: true });
        }

        // Legal play — the challenger eats the pending draw plus a 2-card penalty, and the turn moves on.
        const penaltyCount = session.pending_draw + 2;
        const { drawn, newDrawPile, newDiscardPile } = drawUnoCards(deckState.draw_pile, deckState.discard_pile, penaltyCount);
        const { data: handRow } = await admin.from("uno_hands").select("hand").eq("session_id", session_id).eq("user_id", user.id).single();
        const newHand = [...((handRow?.hand as UnoCard[]) ?? []), ...drawn];
        await admin.from("uno_hands").update({ hand: newHand }).eq("session_id", session_id).eq("user_id", user.id);
        await admin.from("uno_participants").update({ hand_count: newHand.length }).eq("session_id", session_id).eq("user_id", user.id);

        const actingSeat = roster.find((p) => p.user_id === user.id)?.seat_order ?? 0;
        const nextSeat = stepSeat(roster, actingSeat, session.direction, 1);
        const nextUser = roster[nextSeat]?.user_id ?? session.current_turn_user_id;

        await admin
          .from("uno_sessions")
          .update({
            ...turnPatch(),
            pending_draw: 0,
            pending_draw_type: null,
            pending_draw_from_user_id: null,
            pending_draw_prev_color: null,
            current_turn_user_id: nextUser,
            drawn_this_turn: false,
            state_version: session.state_version + 1,
          })
          .eq("id", session_id);
        await saveDeckState(admin, session_id, newDrawPile, newDiscardPile);

        await broadcast(admin, session_id, "challenge_resolved", { success: false, accused_user_id: accused, penalty_to: user.id, penalty: drawn.length });
        return jsonResponse({ ok: true, success: false, penalty: drawn.length });
      }

      default:
        return jsonResponse({ error: `Unknown action: ${action}` }, 400);
    }
  } catch (err) {
    console.error("uno-play crashed", err);
    return jsonResponse({ error: "Unexpected server error" }, 500);
  }
});

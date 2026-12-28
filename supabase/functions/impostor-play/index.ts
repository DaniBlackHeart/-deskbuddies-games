// impostor-play
// Impostor WHO? with no human host. Any member starts a game, players tag
// themselves ready, a 3-second countdown deals, and the SERVER keeps time (a
// player's browser only says "this may be due"; the server checks its own
// deadlines). Also: submitting a clue on your turn and casting an accusation vote.
// Turn advancement, round-set transitions, and vote resolution all
// happen here, server-side — nobody's client ever computes "whose turn
// is it" or "who's accused" itself, same spirit as Feud's face-off/board
// timeout handling.
//
// Room kit (13 Dec 2026): table pot (set_pot; buy-in held on Ready; the WINNING SIDE splits it equally: the crew who
// stayed, or the lone Impostor; Top 3 split is off for side games), play_again, and the hall-of-fame record written when
// a game is played to a result. Walkover, cancel, idle and Mod close refund everyone. The pot never pays XP.
//
// Clue-giving reuses UNO's generic seat-rotation helper (nextUnoSeat) —
// it's plain modular arithmetic with no UNO-specific behavior baked in,
// so there's no reason to duplicate it here under a different name.

import {
  jsonResponse,
  handleOptions,
  getAdminClient,
  requireMember,
  shuffle,
  claimSessionLock,
  releaseSessionLock,
  claimMemberSlot,
  releaseMemberSlot,
} from "../_shared/utils.ts";
import { payGameRewards } from "../_shared/gameRewards.ts";
import { POT_LADDER, holdStake, releaseStake, refundAll, forfeitStake, settleOrRefund } from "../_shared/roomPot.ts";
import { checkRemove } from "../_shared/removePlayer.ts";

type Admin = ReturnType<typeof getAdminClient>;

// ---- Rules of the game (agreed 2 Dec 2026) ---------------------------------
const MIN_PLAYERS = 3;
const MAX_PLAYERS = 12;
const COUNTDOWN_MS = 3_000;       // after everyone is ready
const CLUE_WINDOW_MS = 45_000;
const VOTE_WINDOW_MS = 40_000;
const DEADLINE_GRACE_MS = 500;    // latency allowance before a timer counts as expired
const CLUE_MAX_LENGTH = 140;
const DROP_GRACE_MS = 2 * 60_000; // a dropped connection counts as leaving after this
const LOBBY_IDLE_MS = 10 * 60_000;
const GAME_IDLE_MS = 5 * 60_000;

const iso = (ms: number) => new Date(ms).toISOString();
const stamp = () => ({ last_activity_at: iso(Date.now()) });

async function broadcast(admin: ReturnType<typeof getAdminClient>, sessionId: string, event: string, payload: unknown) {
  const channel = admin.channel(`impostor-session-${sessionId}`);
  await channel.send({ type: "broadcast", event, payload });
}

type RosterRow = { user_id: string; seat_order: number; abandoned_at: string | null };

/** Everyone seated, in seat order. Players who left stay listed (with abandoned_at) so seats don't shift. */
async function getRoster(admin: Admin, sessionId: string): Promise<RosterRow[]> {
  const { data } = await admin
    .from("impostor_participants")
    .select("user_id, seat_order, abandoned_at")
    .eq("session_id", sessionId)
    .order("seat_order", { ascending: true });
  return (data as RosterRow[]) ?? [];
}

const activeOf = (roster: RosterRow[]) => roster.filter((p) => !p.abandoned_at);

/**
 * Who gives the next clue this round: going round the table from the round-set's
 * starter, the first player still in the game who hasn't given one yet. null = round done.
 */
function nextClueGiver(roster: RosterRow[], starterUserId: string | null, given: Set<string>): string | null {
  const n = roster.length;
  if (n === 0) return null;
  const startSeat = Math.max(0, roster.findIndex((p) => p.user_id === starterUserId));
  for (let k = 0; k < n; k++) {
    const p = roster[(startSeat + k) % n];
    if (!p.abandoned_at && !given.has(p.user_id)) return p.user_id;
  }
  return null;
}

/**
 * Records a clue (real or timed-out) and advances state: next player's
 * turn, next round of the same set (same starter repeats), or voting
 * opens if round 2 of the set just finished. Shared by submit_clue and
 * clue_timeout so both paths move the round forward identically.
 */
async function advanceAfterClue(
  admin: ReturnType<typeof getAdminClient>,
  session: any,
  userId: string,
  clueText: string,
  timedOut: boolean
) {
  const sessionId = session.id;

  const { error: insertError } = await admin.from("impostor_clues").insert({
    session_id: sessionId,
    round_number: session.round_number,
    user_id: userId,
    clue_text: clueText,
    timed_out: timedOut,
  });
  if (insertError) {
    // A real submission and a stray timeout raced for the same turn — the
    // unique (session_id, round_number, user_id) constraint means whichever
    // lost just treats this as already-handled rather than erroring.
    if (insertError.code === "23505") return jsonResponse({ ok: true });
    console.error("impostor_clues insert failed", insertError);
    return jsonResponse({ error: "Could not save that clue" }, 500);
  }

  const roster = await getRoster(admin, sessionId);
  const { data: givenRows } = await admin.from("impostor_clues").select("user_id").eq("session_id", sessionId).eq("round_number", session.round_number);
  const given = new Set((givenRows ?? []).map((g) => g.user_id as string));
  const nextUser = nextClueGiver(roster, session.round_set_starter_user_id, given);

  if (nextUser) {
    const clueDeadline = new Date(Date.now() + CLUE_WINDOW_MS).toISOString();

    await admin
      .from("impostor_sessions")
      .update({
        turn_index: given.size,
        current_turn_user_id: nextUser,
        clue_deadline: clueDeadline,
        state_version: session.state_version + 1,
        ...stamp(),
      })
      .eq("id", sessionId);

    await broadcast(admin, sessionId, "clue_submitted", {
      round_number: session.round_number,
      user_id: userId,
      clue_text: clueText,
      timed_out: timedOut,
      next_turn_user_id: nextUser,
      clue_deadline_ms: new Date(clueDeadline).getTime(),
    });
    return jsonResponse({ ok: true });
  }

  // Everyone's gone this round.
  if (session.round_number % 2 === 1) {
    // Round 1 of this set just finished — round 2 repeats the SAME
    // starter (see 0012_impostor.sql's comment on round_set_starter_user_id).
    const nextRound = session.round_number + 1;
    const clueDeadline = new Date(Date.now() + CLUE_WINDOW_MS).toISOString();
    const roundTwoFirst = nextClueGiver(roster, session.round_set_starter_user_id, new Set()) ?? session.round_set_starter_user_id;

    await admin
      .from("impostor_sessions")
      .update({
        round_number: nextRound,
        turn_index: 0,
        current_turn_user_id: roundTwoFirst,
        clue_deadline: clueDeadline,
        state_version: session.state_version + 1,
        ...stamp(),
      })
      .eq("id", sessionId);

    await broadcast(admin, sessionId, "clue_submitted", {
      round_number: session.round_number,
      user_id: userId,
      clue_text: clueText,
      timed_out: timedOut,
      next_turn_user_id: roundTwoFirst,
      clue_deadline_ms: new Date(clueDeadline).getTime(),
    });
    return jsonResponse({ ok: true });
  }

  // Round 2 of this set just finished — voting opens.
  const voteRound = session.round_number <= 2 ? 1 : 2;
  const voteDeadline = new Date(Date.now() + VOTE_WINDOW_MS).toISOString();

  await admin
    .from("impostor_sessions")
    .update({
      status: "voting",
      current_turn_user_id: null,
      clue_deadline: null,
      vote_round: voteRound,
      vote_deadline: voteDeadline,
      state_version: session.state_version + 1,
      ...stamp(),
    })
    .eq("id", sessionId);

  await broadcast(admin, sessionId, "clue_submitted", {
    round_number: session.round_number,
    user_id: userId,
    clue_text: clueText,
    timed_out: timedOut,
    next_turn_user_id: null,
    clue_deadline_ms: null,
  });
  await broadcast(admin, sessionId, "voting_started", { vote_round: voteRound, deadline_ms: new Date(voteDeadline).getTime() });
  return jsonResponse({ ok: true });
}

/**
 * Tallies impostor_votes for the current vote_round and resolves the
 * outcome:
 *   - a lone top vote-getter who IS the impostor -> crew wins
 *   - anything else (a tie, nobody voted, or a lone top vote-getter who
 *     ISN'T the impostor) on vote_round 1 -> not yet determined, a fresh
 *     round-set (3-4) starts with a new random non-impostor starter
 *   - the same "anything else" outcome on vote_round 2 (the last chance)
 *     -> the impostor wins, per the spec
 * Only ever called once voting should close (every participant voted, or
 * the deadline passed) — see submit_vote/vote_timeout below.
 */
async function resolveVote(admin: ReturnType<typeof getAdminClient>, sessionId: string) {
  // Re-read fresh rather than trusting the caller's copy — guards a race
  // between the vote that crossed the "everyone's in" threshold and a
  // stray vote_timeout call landing right after.
  const { data: session } = await admin.from("impostor_sessions").select("*").eq("id", sessionId).single();
  if (!session || session.status !== "voting") return;

  // Only votes between players still in the game count (someone who left
  // can't vote, and can't be accused).
  const activeIds = new Set(activeOf(await getRoster(admin, sessionId)).map((p) => p.user_id));
  const { data: allVotes } = await admin
    .from("impostor_votes")
    .select("voter_user_id, suspect_user_id")
    .eq("session_id", sessionId)
    .eq("vote_round", session.vote_round);
  const votes = (allVotes ?? []).filter((v) => activeIds.has(v.voter_user_id) && activeIds.has(v.suspect_user_id));

  const counts = new Map<string, number>();
  for (const v of votes) counts.set(v.suspect_user_id, (counts.get(v.suspect_user_id) ?? 0) + 1);
  const tally = Array.from(counts.entries())
    .map(([user_id, count]) => ({ user_id, count }))
    .sort((a, b) => b.count - a.count);
  const totalVotes = votes.length;

  // A lone top vote-getter wins the plurality; a tie at the top means no
  // accusation was actually reached.
  const accusedUserId = tally.length > 0 && (tally.length === 1 || tally[0].count > tally[1].count) ? tally[0].user_id : null;

  const { data: secret } = await admin.from("impostor_secrets").select("*").eq("session_id", sessionId).single();
  const impostorUserId: string | null = secret?.impostor_user_id ?? null;
  const secretWord: string = secret?.secret_word ?? "";

  const isFinalVote = session.vote_round === 2;
  const correctAccusation = accusedUserId !== null && accusedUserId === impostorUserId;

  // Persisted so the breakdown is still visible if a player refreshes or
  // reconnects after the game already ended, not just for whoever was
  // live and connected at the moment of the broadcast — see
  // 0014_impostor_vote_tally.sql.
  const finalVoteTally = { vote_round: session.vote_round, tally, total_votes: totalVotes, accused_user_id: accusedUserId };

  if (correctAccusation) {
    await admin
      .from("impostor_sessions")
      .update({
        status: "ended",
        ended_at: new Date().toISOString(),
        completed: true,
        winner: "crew",
        end_reason: "win",
        revealed_impostor_user_id: impostorUserId,
        revealed_secret_word: secretWord,
        final_vote_tally: finalVoteTally,
        current_turn_user_id: null,
        clue_deadline: null,
        vote_deadline: null,
        spectator_id: null,
        state_version: session.state_version + 1,
      })
      .eq("id", sessionId);
    await releaseSessionLock(admin, sessionId);
    await payGameRewards(admin, "impostor", sessionId);
    await finalizeRoom(admin, sessionId);
    await broadcast(admin, sessionId, "vote_resolved", {
      vote_round: session.vote_round,
      tally,
      total_votes: totalVotes,
      accused_user_id: accusedUserId,
      outcome: "crew_win",
    });
    await broadcast(admin, sessionId, "game_ended", { winner: "crew", impostor_user_id: impostorUserId, secret_word: secretWord });
    return;
  }

  if (isFinalVote) {
    await admin
      .from("impostor_sessions")
      .update({
        status: "ended",
        ended_at: new Date().toISOString(),
        completed: true,
        winner: "impostor",
        end_reason: "win",
        revealed_impostor_user_id: impostorUserId,
        revealed_secret_word: secretWord,
        final_vote_tally: finalVoteTally,
        current_turn_user_id: null,
        clue_deadline: null,
        vote_deadline: null,
        spectator_id: null,
        state_version: session.state_version + 1,
      })
      .eq("id", sessionId);
    await releaseSessionLock(admin, sessionId);
    await payGameRewards(admin, "impostor", sessionId);
    await finalizeRoom(admin, sessionId);
    await broadcast(admin, sessionId, "vote_resolved", {
      vote_round: session.vote_round,
      tally,
      total_votes: totalVotes,
      accused_user_id: accusedUserId,
      outcome: "impostor_win",
    });
    await broadcast(admin, sessionId, "game_ended", { winner: "impostor", impostor_user_id: impostorUserId, secret_word: secretWord });
    return;
  }

  // Not determined after round-set 1 — a fresh random (non-impostor)
  // starter opens round-set 2, per the spec ("again with a random member
  // starting instead of continuing from the previous one").
  const activePlayers = [...activeIds];
  const eligibleStarters = activePlayers.filter((id) => id !== impostorUserId);
  const nextStarter = eligibleStarters[Math.floor(Math.random() * eligibleStarters.length)] ?? activePlayers[0] ?? null;
  const clueDeadline = new Date(Date.now() + CLUE_WINDOW_MS).toISOString();

  await admin
    .from("impostor_sessions")
    .update({
      status: "clue_giving",
      round_number: 3,
      turn_index: 0,
      round_set_starter_user_id: nextStarter,
      current_turn_user_id: nextStarter,
      clue_deadline: clueDeadline,
      vote_round: null,
      vote_deadline: null,
      state_version: session.state_version + 1,
      ...stamp(),
    })
    .eq("id", sessionId);

  await broadcast(admin, sessionId, "vote_resolved", {
    vote_round: session.vote_round,
    tally,
    total_votes: totalVotes,
    accused_user_id: accusedUserId,
    outcome: "continue",
  });
  await broadcast(admin, sessionId, "next_round_set_started", { round_number: 3, starter_user_id: nextStarter });
}

// ---------------------------------------------------------------------------
// Room kit: the table pot and the hall-of-fame record
// ---------------------------------------------------------------------------

/**
 * Pays out or refunds the table pot (safe to repeat). Only a game played to a result pays: the players who stayed on the
 * winning side split it equally. Anything else (walkover, cancelled, idle, Mod closed) refunds everyone.
 */
async function finalizePot(admin: Admin, sessionId: string) {
  const { data: s } = await admin.from("impostor_sessions").select("*").eq("id", sessionId).maybeSingle();
  if (!s || (s.pot_buyin ?? 0) <= 0) return;
  let board: { user_id: string; score: number }[] | null = null;
  if (s.completed && s.winner && s.revealed_impostor_user_id) {
    const stayers = activeOf(await getRoster(admin, sessionId));
    board = stayers.map((p) => {
      const isImpostor = p.user_id === s.revealed_impostor_user_id;
      return { user_id: p.user_id, score: (s.winner === "impostor") === isImpostor ? 1 : 0 };
    });
  }
  await settleOrRefund(admin, sessionId, "winner", board);
}

/** Everything that follows a game's end: the hall-of-fame record, the pot, and the chat. */
async function finalizeRoom(admin: Admin, sessionId: string) {
  try {
    const { data: s } = await admin.from("impostor_sessions").select("*").eq("id", sessionId).maybeSingle();
    if (!s) return;
    if (s.completed && s.winner && s.revealed_impostor_user_id) {
      const stayers = activeOf(await getRoster(admin, sessionId));
      if (stayers.length >= 2) {
        await admin.from("game_results").upsert(
          stayers.map((p) => {
            const won = (s.winner === "impostor") === (p.user_id === s.revealed_impostor_user_id);
            return { session_id: sessionId, game: "impostor", user_id: p.user_id, rank: won ? 1 : 2, is_winner: won, score: won ? 1 : 0, players: stayers.length };
          }),
          { onConflict: "session_id,user_id", ignoreDuplicates: true }
        );
      }
    }
    await finalizePot(admin, sessionId);
    if (!s.completed) await admin.from("room_messages").delete().eq("game", "impostor").eq("session_id", sessionId);
  } catch (err) {
    console.error("impostor finalizeRoom failed", err);
  }
}

// ---------------------------------------------------------------------------
// Server-run game flow (no human host)
// ---------------------------------------------------------------------------

async function endSession(admin: Admin, sessionId: string, reason: string): Promise<void> {
  const { data: ended } = await admin
    .from("impostor_sessions")
    .update({
      status: "ended",
      ended_at: iso(Date.now()),
      completed: false,
      spectator_id: null,
      current_turn_user_id: null,
      clue_deadline: null,
      vote_deadline: null,
      end_reason: reason,
    })
    .eq("id", sessionId)
    .neq("status", "ended")
    .select("id")
    .maybeSingle();
  await releaseSessionLock(admin, sessionId);
  if (!ended) return;
  await payGameRewards(admin, "impostor", sessionId); // pays only for a walkover
  await finalizeRoom(admin, sessionId); // refunds the pot and clears the chat (nothing was decided)
  await broadcast(admin, sessionId, "session_ended", { reason });
}

async function closeIfIdle(admin: Admin, session: any): Promise<boolean> {
  if (session.status === "ended") return false;
  const limit = session.status === "lobby" || session.status === "starting" ? LOBBY_IDLE_MS : GAME_IDLE_MS;
  const last = Date.parse(session.last_activity_at ?? session.created_at);
  if (Date.now() - last <= limit) return false;
  await endSession(admin, session.id, "idle");
  return true;
}

async function seatedPlayers(admin: Admin, sessionId: string) {
  const { data } = await admin
    .from("impostor_participants")
    .select("user_id, ready, last_seen_at, joined_at")
    .eq("session_id", sessionId)
    .is("abandoned_at", null)
    .order("joined_at", { ascending: true });
  return data ?? [];
}

async function cancelCountdown(admin: Admin, sessionId: string) {
  const { data } = await admin
    .from("impostor_sessions")
    .update({ status: "lobby", countdown_ends_at: null })
    .eq("id", sessionId)
    .eq("status", "starting")
    .select("id")
    .maybeSingle();
  if (data) await broadcast(admin, sessionId, "lobby_update", { started: false });
}

async function maybeStartCountdown(admin: Admin, session: any) {
  const roster = await seatedPlayers(admin, session.id);
  const allReady = roster.length >= (session.min_players ?? MIN_PLAYERS) && roster.every((p) => p.ready);
  if (!allReady) return;
  const endsAt = Date.now() + COUNTDOWN_MS;
  const { data } = await admin
    .from("impostor_sessions")
    .update({ status: "starting", countdown_ends_at: iso(endsAt), ...stamp() })
    .eq("id", session.id)
    .eq("status", "lobby")
    .select("id")
    .maybeSingle();
  if (data) await broadcast(admin, session.id, "countdown_started", { ends_at_ms: endsAt });
}

/** Countdown finished: pick the secret word and the Impostor, deal the cards, open the first clue turn. Only the first caller to flip 'starting' -> 'clue_giving' deals. */
async function dealGame(admin: Admin, session: any) {
  const startedAt = Date.now();
  const { data: won } = await admin
    .from("impostor_sessions")
    .update({ status: "clue_giving", started_at: iso(startedAt), countdown_ends_at: null, ...stamp() })
    .eq("id", session.id)
    .eq("status", "starting")
    .select("id")
    .maybeSingle();
  if (!won) return;
  const sessionId = session.id as string;

  const { data: words } = await admin
    .from("impostor_words")
    .select("word, clue")
    .eq("category_id", session.category_id)
    .is("archived_at", null);
  if (!words || words.length === 0) {
    await endSession(admin, sessionId, "cancelled");
    return;
  }
  const pickedWord = words[Math.floor(Math.random() * words.length)];
  const secretWord = pickedWord.word as string;
  // The Impostor's clue is about the WORD (0013); fall back to the category name if this word has none.
  const impostorClue = (pickedWord.clue as string | null)?.trim() || session.category_name;

  const players = await seatedPlayers(admin, sessionId);
  const seated = shuffle(players.map((p) => p.user_id as string));
  const impostorUserId = seated[Math.floor(Math.random() * seated.length)];
  const nonImpostors = seated.filter((id) => id !== impostorUserId);
  const starterUserId = nonImpostors[Math.floor(Math.random() * nonImpostors.length)];

  // Seats are shuffled once. Temporary seat numbers first so the (session, seat) uniqueness never clashes.
  for (let i = 0; i < seated.length; i++) {
    await admin.from("impostor_participants").update({ seat_order: 100 + i }).eq("session_id", sessionId).eq("user_id", seated[i]);
  }
  for (let i = 0; i < seated.length; i++) {
    await admin
      .from("impostor_participants")
      .update({ seat_order: i, last_seen_at: iso(startedAt) })
      .eq("session_id", sessionId)
      .eq("user_id", seated[i]);
  }

  await admin.from("impostor_secrets").upsert({ session_id: sessionId, impostor_user_id: impostorUserId, secret_word: secretWord }, { onConflict: "session_id" });
  await Promise.all(
    seated.map((userId) =>
      admin.from("impostor_cards").upsert(
        {
          session_id: sessionId,
          user_id: userId,
          is_impostor: userId === impostorUserId,
          word: userId === impostorUserId ? null : secretWord,
          category_name: session.category_name,
          clue: userId === impostorUserId ? impostorClue : null,
        },
        { onConflict: "session_id,user_id" }
      )
    )
  );

  await admin
    .from("impostor_sessions")
    .update({
      round_number: 1,
      turn_index: 0,
      round_set_starter_user_id: starterUserId,
      current_turn_user_id: starterUserId,
      clue_deadline: iso(Date.now() + CLUE_WINDOW_MS),
      state_version: 0,
      ...stamp(),
    })
    .eq("id", sessionId);

  await broadcast(admin, sessionId, "lobby_update", { started: true });
  await broadcast(admin, sessionId, "game_started", { round_number: 1, starter_user_id: starterUserId, category_name: session.category_name });
}

/** How many of the players still in the game have voted this round, and how many there are. */
async function voteProgress(admin: Admin, session: any) {
  const activeIds = new Set(activeOf(await getRoster(admin, session.id)).map((p) => p.user_id));
  const { data } = await admin.from("impostor_votes").select("voter_user_id").eq("session_id", session.id).eq("vote_round", session.vote_round);
  const voted = (data ?? []).filter((v) => activeIds.has(v.voter_user_id)).length;
  return { voted, total: activeIds.size };
}

/**
 * A player leaves for good (pressed Leave, dropped for 2 minutes). No rewards, no rejoining.
 *   - the Impostor leaves: the round ends and the crew wins
 *   - a regular player leaves: the game goes on without them (skipped for clues, not voting)
 *   - fewer than 2 players left: the game just ends (walkover)
 */
async function abandonPlayer(admin: Admin, sessionId: string, userId: string, why: "left" | "dropped" | "removed") {
  const { data: marked } = await admin
    .from("impostor_participants")
    .update({ abandoned_at: iso(Date.now()), ready: false })
    .eq("session_id", sessionId)
    .eq("user_id", userId)
    .is("abandoned_at", null)
    .select("user_id")
    .maybeSingle();
  if (!marked) return;
  await releaseMemberSlot(admin, { userId, sessionId, slotKind: "active" });
  // Leaving or dropping leaves the buy-in in the pot. A player the starter removed gets theirs back.
  if (why === "removed") await releaseStake(admin, sessionId, userId);
  else await forfeitStake(admin, sessionId, userId);

  const { data: s } = await admin.from("impostor_sessions").select("*").eq("id", sessionId).single();
  if (!s || s.status === "ended") return;
  const roster = await getRoster(admin, sessionId);
  const active = activeOf(roster);

  if (active.length === 0) {
    await endSession(admin, sessionId, "empty");
    return;
  }

  const { data: secret } = await admin.from("impostor_secrets").select("*").eq("session_id", sessionId).maybeSingle();
  if (secret && secret.impostor_user_id === userId) {
    // Removing the Impostor must not hand the crew a win, or a removal would work as a free accusation.
    if (why === "removed") {
      await endSession(admin, sessionId, "impostor_removed"); // no winner, no rewards, buy-ins refunded
      return;
    }
    await admin
      .from("impostor_sessions")
      .update({
        status: "ended",
        ended_at: iso(Date.now()),
        completed: true,
        winner: "crew",
        end_reason: "impostor_left",
        revealed_impostor_user_id: secret.impostor_user_id,
        revealed_secret_word: secret.secret_word,
        current_turn_user_id: null,
        clue_deadline: null,
        vote_deadline: null,
        spectator_id: null,
        state_version: s.state_version + 1,
      })
      .eq("id", sessionId)
      .neq("status", "ended");
    await releaseSessionLock(admin, sessionId);
    await payGameRewards(admin, "impostor", sessionId); // the Impostor left: they earn nothing, the others win
    await finalizeRoom(admin, sessionId);
    await broadcast(admin, sessionId, "game_ended", {
      winner: "crew",
      impostor_user_id: secret.impostor_user_id,
      secret_word: secret.secret_word,
      reason: "impostor_left",
    });
    return;
  }

  // Removing can't thin the table below the minimum, which would all but decide the game for the Impostor.
  if (why === "removed" && active.length < MIN_PLAYERS) {
    await endSession(admin, sessionId, "too_few"); // no winner, no rewards, buy-ins refunded
    return;
  }
  if (active.length < 2) {
    await endSession(admin, sessionId, "walkover");
    return;
  }

  await admin.from("impostor_sessions").update({ ...stamp() }).eq("id", sessionId);
  // Anyone who had voted for them gets their vote back.
  if (s.status === "voting") {
    await admin.from("impostor_votes").delete().eq("session_id", sessionId).eq("vote_round", s.vote_round).eq("suspect_user_id", userId);
  }
  await broadcast(admin, sessionId, "player_left", { user_id: userId, why });

  if (s.status === "clue_giving" && s.current_turn_user_id === userId) {
    // It was their turn: record a skipped clue and move on.
    await advanceAfterClue(admin, s, userId, "", true);
  } else if (s.status === "voting") {
    const { voted, total } = await voteProgress(admin, s);
    await broadcast(admin, sessionId, "vote_cast", { voted_count: voted, total_count: total });
    if (voted >= total) await resolveVote(admin, sessionId);
  }
}

async function sweepDropped(admin: Admin, session: any) {
  const cutoff = iso(Date.now() - DROP_GRACE_MS);
  if (session.status === "lobby" || session.status === "starting") {
    const { data: gone } = await admin.from("impostor_participants").delete().eq("session_id", session.id).lt("last_seen_at", cutoff).select("user_id");
    for (const g of gone ?? []) {
      await releaseMemberSlot(admin, { userId: g.user_id, sessionId: session.id, slotKind: "active" });
      await releaseStake(admin, session.id, g.user_id);
    }
    if ((gone ?? []).length > 0 && session.status === "starting") await cancelCountdown(admin, session.id);
    return;
  }
  if (session.status !== "clue_giving" && session.status !== "voting") return;
  const { data: dropped } = await admin
    .from("impostor_participants")
    .select("user_id")
    .eq("session_id", session.id)
    .is("abandoned_at", null)
    .lt("last_seen_at", cutoff);
  for (const d of dropped ?? []) await abandonPlayer(admin, session.id, d.user_id, "dropped");
}

/** Picks the category for a new game: the starter's choice, or a random one that has words. */
async function pickCategory(admin: Admin, body: { category_id?: string; random_category?: boolean }, avoidId?: string | null) {
  if (body.category_id) {
    const { data } = await admin.from("impostor_categories").select("id, name").eq("id", body.category_id).is("archived_at", null).maybeSingle();
    if (!data) return { error: jsonResponse({ error: "Category not found" }, 404) };
    const { count } = await admin.from("impostor_words").select("id", { count: "exact", head: true }).eq("category_id", data.id).is("archived_at", null);
    if (!count) return { error: jsonResponse({ error: "That category has no words yet" }, 400) };
    return { category: data };
  }
  // Random: only categories with at least one active word, each equally likely.
  const { data: categories } = await admin.from("impostor_categories").select("id, name").is("archived_at", null);
  const withCounts = await Promise.all(
    (categories ?? []).map(async (c) => {
      const { count } = await admin.from("impostor_words").select("id", { count: "exact", head: true }).eq("category_id", c.id).is("archived_at", null);
      return { id: c.id, name: c.name, count: count ?? 0 };
    })
  );
  let eligible = withCounts.filter((c) => c.count > 0);
  // Play again prefers a different category when there is one.
  if (avoidId && eligible.some((c) => c.id !== avoidId)) eligible = eligible.filter((c) => c.id !== avoidId);
  if (eligible.length === 0) return { error: jsonResponse({ error: "No categories with words yet" }, 400) };
  const pick = eligible[Math.floor(Math.random() * eligible.length)];
  return { category: { id: pick.id, name: pick.name } };
}

/** Opens a fresh lobby for `userId`: takes the game's one lock and seats the starter. */
async function createLobby(
  admin: Admin,
  userId: string,
  opts: { category_id?: string; random_category?: boolean; avoid_category_id?: string | null; pot_buyin: number }
): Promise<{ session: any } | { response: Response }> {
  const { data: lock } = await admin.from("active_session_lock").select("session_id").eq("game", "impostor").maybeSingle();
  if (lock) {
    const { data: old } = await admin.from("impostor_sessions").select("*").eq("id", lock.session_id).maybeSingle();
    if (old) await closeIfIdle(admin, old);
  }
  await admin.rpc("pot_refund_stale"); // buy-ins left behind by a game closed in SQL go back

  const picked = await pickCategory(admin, opts, opts.avoid_category_id);
  if ("error" in picked) return { response: picked.error ?? jsonResponse({ error: "Could not pick a category" }, 500) };
  const category = picked.category!;

  const sessionId = crypto.randomUUID();
  const lockError = await claimSessionLock(admin, { game: "impostor", sessionId, hostId: userId });
  if (lockError) return { response: lockError };
  const slotError = await claimMemberSlot(admin, { userId, game: "impostor", sessionId, role: "player" });
  if (slotError) {
    await releaseSessionLock(admin, sessionId);
    return { response: slotError };
  }
  // host_id only records who started it; it gives that person no controls beyond the pot and cancelling the lobby.
  const { data: created, error } = await admin
    .from("impostor_sessions")
    .insert({
      id: sessionId,
      host_id: userId,
      status: "lobby",
      category_id: category.id,
      category_name: category.name,
      server_run: true,
      min_players: MIN_PLAYERS,
      last_activity_at: iso(Date.now()),
      pot_buyin: opts.pot_buyin,
    })
    .select()
    .single();
  if (error || !created) {
    await releaseSessionLock(admin, sessionId);
    await releaseMemberSlot(admin, { userId, sessionId, slotKind: "active" });
    return { response: jsonResponse({ error: "Could not create the game" }, 500) };
  }
  await admin.from("impostor_participants").insert({ session_id: sessionId, user_id: userId, seat_order: 0 });
  return { session: created };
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
      // ---------------------------------------------------------------
      // Starting and the lobby. Nobody hosts: any member starts a game,
      // players tag themselves ready, a 3-second countdown deals.
      // ---------------------------------------------------------------
      case "start_game": {
        const made = await createLobby(admin, user.id, { category_id: body.category_id, random_category: body.random_category, pot_buyin: 0 }); // the table agrees a pot in the lobby
        if ("response" in made) return made.response;
        return jsonResponse({ session: made.session });
      }

      case "join_game": {
        const { data: session } = await admin.from("impostor_sessions").select("*").eq("id", session_id).maybeSingle();
        if (!session) return jsonResponse({ error: "Game not found" }, 404);
        if (!session.server_run) return jsonResponse({ error: "This is an older game that can't be played any more" }, 409);
        if (session.status === "ended") return jsonResponse({ error: "This game has ended" }, 409);

        const { data: existing } = await admin.from("impostor_participants").select("abandoned_at").eq("session_id", session_id).eq("user_id", user.id).maybeSingle();
        if (existing?.abandoned_at) {
          return jsonResponse({ error: "You left this game, so you can't rejoin it. You can join or start another once it ends." }, 409);
        }
        if (existing) {
          await admin.from("impostor_participants").update({ last_seen_at: iso(Date.now()) }).eq("session_id", session_id).eq("user_id", user.id);
          return jsonResponse({ ok: true });
        }
        if (session.status === "starting") return jsonResponse({ error: "Everyone is ready and the game is about to start. You can watch it instead." }, 409);
        if (session.status !== "lobby") return jsonResponse({ error: "This game has already started. You can watch it instead." }, 409);

        const { data: seats } = await admin.from("impostor_participants").select("seat_order").eq("session_id", session_id);
        if ((seats ?? []).length >= MAX_PLAYERS) return jsonResponse({ error: `This game is full (${MAX_PLAYERS} players max)` }, 409);

        const slotError = await claimMemberSlot(admin, { userId: user.id, game: "impostor", sessionId: session_id, role: "player" });
        if (slotError) return slotError;
        const nextSeat = (seats ?? []).reduce((m, r) => Math.max(m, r.seat_order), -1) + 1;
        const { error } = await admin.from("impostor_participants").insert({ session_id, user_id: user.id, seat_order: nextSeat });
        if (error) {
          await releaseMemberSlot(admin, { userId: user.id, sessionId: session_id, slotKind: "active" });
          return jsonResponse({ error: "Could not join. Please try again." }, 500);
        }
        await admin.from("impostor_sessions").update(stamp()).eq("id", session_id);
        return jsonResponse({ ok: true });
      }

      case "leave_lobby": {
        const { data: session } = await admin.from("impostor_sessions").select("status").eq("id", session_id).maybeSingle();
        if (!session) return jsonResponse({ error: "Game not found" }, 404);
        if (!["lobby", "starting"].includes(session.status)) return jsonResponse({ error: "The game has started. Use Leave game instead." }, 409);
        await releaseStake(admin, session_id, user.id);
        await admin.from("impostor_participants").delete().eq("session_id", session_id).eq("user_id", user.id);
        await releaseMemberSlot(admin, { userId: user.id, sessionId: session_id, slotKind: "active" });
        const left = await seatedPlayers(admin, session_id);
        if (left.length === 0) await endSession(admin, session_id, "cancelled");
        else if (session.status === "starting") await cancelCountdown(admin, session_id);
        return jsonResponse({ ok: true });
      }

      // The starter (or a MOD) removes a player, for example someone who has to step away. From the lobby they can
      // join again. Mid-game they are out and can't rejoin.
      case "remove_player": {
        const target = body.target_user_id;
        const check = await checkRemove(admin, { sessions: "impostor_sessions", participants: "impostor_participants" }, {
          sessionId: session_id, actorId: user.id, isMod: !!profile.is_mod, targetId: target,
        });
        if (!check.ok) return jsonResponse({ error: check.error }, check.code);

        if (check.status === "lobby" || check.status === "starting") {
          await releaseStake(admin, session_id, target);
          await admin.from("impostor_participants").delete().eq("session_id", session_id).eq("user_id", target);
          await releaseMemberSlot(admin, { userId: target, sessionId: session_id, slotKind: "active" });
          await admin.from("impostor_sessions").update(stamp()).eq("id", session_id);
          await broadcast(admin, session_id, "player_removed", { user_id: target });
          const left = await seatedPlayers(admin, session_id);
          if (left.length === 0) await endSession(admin, session_id, "cancelled");
          else if (check.status === "starting") await cancelCountdown(admin, session_id);
          // The removed player may have been the only one not ready.
          const { data: fresh } = await admin.from("impostor_sessions").select("*").eq("id", session_id).maybeSingle();
          if (fresh?.status === "lobby") await maybeStartCountdown(admin, fresh);
          return jsonResponse({ ok: true });
        }
        await abandonPlayer(admin, session_id, target, "removed");
        return jsonResponse({ ok: true });
      }

      case "set_ready": {
        const { data: session } = await admin.from("impostor_sessions").select("*").eq("id", session_id).maybeSingle();
        if (!session) return jsonResponse({ error: "Game not found" }, 404);
        const { data: me } = await admin.from("impostor_participants").select("abandoned_at").eq("session_id", session_id).eq("user_id", user.id).maybeSingle();
        if (!me || me.abandoned_at) return jsonResponse({ error: "You're not in this game" }, 403);
        if (!["lobby", "starting"].includes(session.status)) return jsonResponse({ error: "The game has already started" }, 409);
        const ready = body.ready === true;
        if (ready && (session.pot_buyin ?? 0) > 0) {
          // Ready means "I accept the buy-in": it is held from the wallet until the game ends.
          const held = await holdStake(admin, "impostor", session_id, user.id, session.pot_buyin);
          if (held === "insufficient") {
            return jsonResponse({ error: "You don't have enough deskbits for this buy-in. Ask the table to pick a smaller pot." }, 409);
          }
          if (held !== "held" && held !== "already_held") {
            return jsonResponse({ error: "Couldn't take the buy-in. Please try again." }, 409);
          }
          // The pot may have been changed while we were taking it: if so, give it straight back.
          const { data: fresh } = await admin.from("impostor_sessions").select("pot_buyin").eq("id", session_id).single();
          if (fresh && fresh.pot_buyin !== session.pot_buyin) {
            await releaseStake(admin, session_id, user.id);
            return jsonResponse({ error: "The table pot just changed. Check it and press Ready again." }, 409);
          }
        }
        if (!ready) await releaseStake(admin, session_id, user.id);
        await admin.from("impostor_participants").update({ ready, last_seen_at: iso(Date.now()) }).eq("session_id", session_id).eq("user_id", user.id);
        await admin.from("impostor_sessions").update(stamp()).eq("id", session_id);
        if (!ready && session.status === "starting") await cancelCountdown(admin, session_id);
        if (ready && session.status === "lobby") await maybeStartCountdown(admin, session);
        return jsonResponse({ ok: true });
      }

      // The table pot. Only the member who started the game (or a MOD) sets it, and only in the lobby.
      // Changing it gives every buy-in back and un-readies everyone, so nobody is held to a pot they didn't accept.
      case "set_pot": {
        const { data: session } = await admin.from("impostor_sessions").select("*").eq("id", session_id).maybeSingle();
        if (!session) return jsonResponse({ error: "Game not found" }, 404);
        if (!["lobby", "starting"].includes(session.status)) return jsonResponse({ error: "The pot can only be changed before the game starts" }, 409);
        if (session.host_id !== user.id && !profile.is_mod) return jsonResponse({ error: "Only the member who started this game can change the pot" }, 403);
        const buyin = Number(body.buyin);
        if (!(POT_LADDER as readonly number[]).includes(buyin)) return jsonResponse({ error: "That buy-in isn't one of the options" }, 400);
        if (buyin === (session.pot_buyin ?? 0)) return jsonResponse({ ok: true });
        await admin
          .from("impostor_sessions")
          .update({ pot_buyin: buyin, status: "lobby", countdown_ends_at: null, ...stamp() })
          .eq("id", session_id)
          .in("status", ["lobby", "starting"]);
        await refundAll(admin, session_id);
        await admin.from("impostor_participants").update({ ready: false }).eq("session_id", session_id).is("abandoned_at", null);
        await broadcast(admin, session_id, "lobby_update", { started: false });
        return jsonResponse({ ok: true });
      }

      // After a game: open the next lobby with the same table, or join the one a friend already opened.
      case "play_again": {
        const { data: session } = await admin.from("impostor_sessions").select("*").eq("id", session_id).maybeSingle();
        if (!session) return jsonResponse({ error: "Game not found" }, 404);
        if (session.status !== "ended") return jsonResponse({ error: "This game is still going" }, 409);
        const { data: mine } = await admin.from("impostor_participants").select("abandoned_at").eq("session_id", session_id).eq("user_id", user.id).maybeSingle();
        if (!mine || mine.abandoned_at) return jsonResponse({ error: "Only players who stayed to the end can play again" }, 403);

        const joinNext = async (nextId: string) => {
          const { data: next } = await admin.from("impostor_sessions").select("*").eq("id", nextId).maybeSingle();
          if (!next || next.status !== "lobby") return jsonResponse({ error: "The next game has already started or closed. Head back to the lobby." }, 409);
          const { data: seats } = await admin.from("impostor_participants").select("user_id, seat_order").eq("session_id", nextId);
          if (!(seats ?? []).some((x) => x.user_id === user.id)) {
            if ((seats ?? []).length >= MAX_PLAYERS) return jsonResponse({ error: "The next game is full" }, 409);
            const slotError = await claimMemberSlot(admin, { userId: user.id, game: "impostor", sessionId: nextId, role: "player" });
            if (slotError) return slotError;
            const nextSeat = (seats ?? []).reduce((m, r) => Math.max(m, r.seat_order), -1) + 1;
            const { error } = await admin.from("impostor_participants").insert({ session_id: nextId, user_id: user.id, seat_order: nextSeat });
            if (error) {
              await releaseMemberSlot(admin, { userId: user.id, sessionId: nextId, slotKind: "active" });
              return jsonResponse({ error: "Could not join the next game" }, 500);
            }
            await admin.from("impostor_sessions").update(stamp()).eq("id", nextId);
          }
          return jsonResponse({ ok: true, session_id: nextId });
        };

        if (session.next_session_id) return await joinNext(session.next_session_id);

        const made = await createLobby(admin, user.id, { random_category: true, avoid_category_id: session.category_id, pot_buyin: session.pot_buyin ?? 0 });
        if ("response" in made) {
          // Someone else may have just opened it: give their write a moment to land, then join theirs.
          for (let i = 0; i < 4; i++) {
            await new Promise((r) => setTimeout(r, 400));
            const { data: again } = await admin.from("impostor_sessions").select("next_session_id").eq("id", session_id).maybeSingle();
            if (again?.next_session_id) return await joinNext(again.next_session_id);
          }
          return made.response;
        }
        const { data: claimed } = await admin
          .from("impostor_sessions")
          .update({ next_session_id: made.session.id })
          .eq("id", session_id)
          .is("next_session_id", null)
          .select("id")
          .maybeSingle();
        if (!claimed) {
          await endSession(admin, made.session.id, "cancelled");
          const { data: again } = await admin.from("impostor_sessions").select("next_session_id").eq("id", session_id).maybeSingle();
          if (again?.next_session_id) return await joinNext(again.next_session_id);
          return jsonResponse({ error: "Couldn't open the next game. Please try again." }, 409);
        }
        return jsonResponse({ ok: true, session_id: made.session.id });
      }

      case "cancel_game": {
        const { data: session } = await admin.from("impostor_sessions").select("status, host_id").eq("id", session_id).maybeSingle();
        if (!session) return jsonResponse({ error: "Game not found" }, 404);
        if (!["lobby", "starting"].includes(session.status)) {
          return jsonResponse({ error: "A game that has started can't be cancelled. Players can leave it instead." }, 409);
        }
        if (session.host_id !== user.id && !profile.is_mod) {
          return jsonResponse({ error: "Only the member who started this game can cancel it" }, 403);
        }
        await endSession(admin, session_id, "cancelled");
        return jsonResponse({ ok: true });
      }

      case "abandon": {
        const { data: session } = await admin.from("impostor_sessions").select("status").eq("id", session_id).maybeSingle();
        if (!session || session.status === "ended") return jsonResponse({ ok: true });
        if (["lobby", "starting"].includes(session.status)) {
          await releaseStake(admin, session_id, user.id);
          await admin.from("impostor_participants").delete().eq("session_id", session_id).eq("user_id", user.id);
          await releaseMemberSlot(admin, { userId: user.id, sessionId: session_id, slotKind: "active" });
          const left = await seatedPlayers(admin, session_id);
          if (left.length === 0) await endSession(admin, session_id, "cancelled");
          else if (session.status === "starting") await cancelCountdown(admin, session_id);
          return jsonResponse({ ok: true });
        }
        await abandonPlayer(admin, session_id, user.id, "left");
        return jsonResponse({ ok: true });
      }

      // Heartbeat + pacer: safe to call as often as you like. It only acts when
      // something is actually due, and only one caller's change takes effect.
      case "advance": {
        let { data: s } = await admin.from("impostor_sessions").select("*").eq("id", session_id).maybeSingle();
        if (!s) return jsonResponse({ error: "Game not found" }, 404);
        if (!s.server_run) return jsonResponse({ status: s.status, server_now_ms: Date.now() });
        await admin.from("impostor_participants").update({ last_seen_at: iso(Date.now()) }).eq("session_id", session_id).eq("user_id", user.id).is("abandoned_at", null);
        if (s.status === "ended") {
          // A pot that wasn't settled when the game ended (a failure at that moment) is settled now.
          if ((s.pot_buyin ?? 0) > 0) await finalizePot(admin, session_id);
          return jsonResponse({ status: "ended", server_now_ms: Date.now() });
        }
        if (await closeIfIdle(admin, s)) return jsonResponse({ status: "ended", server_now_ms: Date.now() });

        await sweepDropped(admin, s);
        ({ data: s } = await admin.from("impostor_sessions").select("*").eq("id", session_id).single());
        if (!s || s.status === "ended") return jsonResponse({ status: "ended", server_now_ms: Date.now() });

        if ((await seatedPlayers(admin, session_id)).length === 0) {
          await endSession(admin, session_id, "empty");
          return jsonResponse({ status: "ended", server_now_ms: Date.now() });
        }

        const now = Date.now();
        if (s.status === "starting" && s.countdown_ends_at && now >= Date.parse(s.countdown_ends_at)) {
          const roster = await seatedPlayers(admin, session_id);
          if (roster.length >= (s.min_players ?? MIN_PLAYERS) && roster.every((p) => p.ready)) await dealGame(admin, s);
          else await cancelCountdown(admin, session_id);
        } else if (s.status === "clue_giving") {
          if (!s.current_turn_user_id) {
            // A deal that never finished (the server stopped part-way): don't leave players stuck.
            if (s.started_at && now - Date.parse(s.started_at) > 15_000) await endSession(admin, session_id, "cancelled");
          } else if (s.clue_deadline && now >= Date.parse(s.clue_deadline) + DEADLINE_GRACE_MS) {
            await advanceAfterClue(admin, s, s.current_turn_user_id, "", true);
          }
        } else if (s.status === "voting" && s.vote_deadline && now >= Date.parse(s.vote_deadline) + DEADLINE_GRACE_MS) {
          await resolveVote(admin, session_id);
        }
        const { data: after } = await admin.from("impostor_sessions").select("status").eq("id", session_id).single();
        return jsonResponse({ status: after?.status ?? "ended", server_now_ms: Date.now() });
      }

      // ---------------------------------------------------------------
      // Playing
      // ---------------------------------------------------------------
      case "submit_clue": {
        const { clue_text, expected_version } = body;
        const { data: session } = await admin.from("impostor_sessions").select("*").eq("id", session_id).single();
        if (!session) return jsonResponse({ error: "Session not found" }, 404);
        if (session.status !== "clue_giving") return jsonResponse({ error: "Clue-giving isn't active right now" }, 409);
        if (session.current_turn_user_id !== user.id) return jsonResponse({ error: "It's not your turn" }, 409);
        if (typeof expected_version === "number" && expected_version !== session.state_version) {
          return jsonResponse({ error: "The round already moved on — refreshing" }, 409);
        }

        const trimmed = String(clue_text ?? "").trim().slice(0, CLUE_MAX_LENGTH);
        if (!trimmed) return jsonResponse({ error: "Type a clue first" }, 400);

        return await advanceAfterClue(admin, session, user.id, trimmed, false);
      }

      case "submit_vote": {
        const { suspect_user_id } = body;
        const { data: session } = await admin.from("impostor_sessions").select("*").eq("id", session_id).single();
        if (!session) return jsonResponse({ error: "Session not found" }, 404);
        if (session.status !== "voting") return jsonResponse({ error: "Voting isn't open right now" }, 409);
        if (!suspect_user_id) return jsonResponse({ error: "Pick who you suspect" }, 400);
        if (suspect_user_id === user.id) return jsonResponse({ error: "You can't vote for yourself" }, 400);

        const roster = activeOf(await getRoster(admin, session_id));
        if (!roster.some((p) => p.user_id === user.id)) return jsonResponse({ error: "You're not a player in this game" }, 403);
        if (!roster.some((p) => p.user_id === suspect_user_id)) {
          return jsonResponse({ error: "That's not a player in this game" }, 400);
        }

        const { error: insertError } = await admin
          .from("impostor_votes")
          .insert({ session_id, vote_round: session.vote_round, voter_user_id: user.id, suspect_user_id });
        if (insertError) {
          if (insertError.code === "23505") return jsonResponse({ error: "You already voted this round" }, 409);
          console.error("impostor vote insert failed", insertError);
          return jsonResponse({ error: "Could not save your vote" }, 500);
        }
        await admin.from("impostor_sessions").update(stamp()).eq("id", session_id);

        const { voted, total } = await voteProgress(admin, session);
        await broadcast(admin, session_id, "vote_cast", { voted_count: voted, total_count: total });
        if (voted >= total) await resolveVote(admin, session_id);
        return jsonResponse({ ok: true });
      }

      default:
        return jsonResponse({ error: `Unknown action: ${action}` }, 400);
    }
  } catch (err) {
    console.error("impostor-play crashed", err);
    return jsonResponse({ error: "Unexpected server error" }, 500);
  }
});

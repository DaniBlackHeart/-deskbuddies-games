// feud-play
// Family Feud with no human host. Any member starts a game, players pick a team and tag themselves "ready",
// a 3-second countdown runs, and the SERVER runs every step of the game. Nothing here trusts the browser:
// a player's browser only says "something may be due" (the `advance` action) and the server checks its own
// stored deadlines before it does anything, so it can't be rushed or stalled by a client. The first valid
// call wins; later calls are harmless no-ops (every step is a compare-and-swap on a `version` column).
//
// Rules of the game (agreed 13 Dec 2026):
//   Face-off     7 seconds to buzz in, then 10 seconds to answer. If the buzz-winner misses, the other rep gets
//                10 seconds. If both reps miss (or nobody buzzes), the next pair gets a fresh 7 + 10 seconds.
//   Play or Pass no timer.
//   Board        10 seconds per teammate, down the line, until 3 strikes. Passing hands the board to the other
//                team, with the same 10 seconds.
//   Steal        10 seconds for one answer.
//   After a round: the rest of the board is shown one answer every 5 seconds, least to most points, then the
//                full board stays up for 10 seconds, then 5 seconds before the next question.
//   Fast Money   30 seconds for the winning team to choose its two players (the server picks the first two in
//                line if they don't), 5 seconds before the questions, 30 seconds for Player 1, one answer
//                shown every 5 seconds, 40 seconds for Player 2, one answer shown every 5 seconds.
//
// Room kit (13 Dec 2026): table pot (set_pot; buy-in held on Ready; the WINNING TEAM splits it equally, Top 3 split is
// off for team games), play_again, and the hall-of-fame record written when a game is played to the end. The winning
// team is the one ahead after the main game (Fast Money doesn't decide it, same as the win bonus). A tie refunds
// everyone. The pot only ever pays deskbits, never XP.
//
// Actions:
//   set_pot       - the starter (or a MOD) picks the table pot while it is still a lobby
//   play_again    - after a game ends: open (or join) the next lobby
//   start_game    - open a lobby (picks the set, takes the game's one lock, seats the starter on Team A)
//   join_team     - take a seat on a team (or switch team) while the lobby is open
//   leave_lobby   - leave before the game starts (seat is freed)
//   set_ready     - tag / untag yourself; everyone ready + enough players = countdown
//   cancel_game   - the starter (or a MOD) cancels while still in the lobby
//   abandon       - leave mid-game: no rewards, can't rejoin
//   advance       - heartbeat + the pacer (every time-driven step)
//   buzz, faceoff_answer, pass_or_continue, board_answer, steal_answer
//   fastmoney_pick, fastmoney_answer
//
// Answers are graded here with the service-role client. Unrevealed board answers and the other Fast Money
// player's answers never leave the server before they are shown (see get-feud-state).

import {
  jsonResponse,
  handleOptions,
  getAdminClient,
  requireMember,
  claimSessionLock,
  releaseSessionLock,
  claimMemberSlot,
  releaseMemberSlot,
  matchFeudAnswer,
  feudReveaLeastToMostIndices,
  type FeudAnswer,
} from "../_shared/utils.ts";
import { payGameRewards } from "../_shared/gameRewards.ts";
import {
  POT_LADDER,
  holdStake,
  releaseStake,
  refundAll,
  forfeitStake,
  settleOrRefund,
} from "../_shared/roomPot.ts";
import { checkRemove } from "../_shared/removePlayer.ts";
import { feudDueMs, ANSWER_GRACE_MS } from "../_shared/feudPhase.ts";

type Admin = ReturnType<typeof getAdminClient>;

// ---- Rules of the game -----------------------------------------------------------------
const MIN_PLAYERS = 4; // in total, and at least MIN_PER_TEAM on each team, before the countdown can start
const MIN_PER_TEAM = 2;
const MAX_PLAYERS = 20;
const COUNTDOWN_MS = 3_000;
const BUZZ_WINDOW_MS = 7_000;
const ANSWER_WINDOW_MS = 10_000; // face-off answer, each board turn, the steal
const REVEAL_STEP_MS = 5_000; // between answers shown after a round
const BOARD_DISPLAY_MS = 10_000; // full board stays up
const NEXT_ROUND_MS = 5_000; // before the next question
const FM_PICK_MS = 30_000;
const FM_INTRO_MS = 5_000;
const FM_P1_MS = 30_000;
const FM_P2_MS = 40_000;
const FM_REVEAL_STEP_MS = 5_000;
const DROP_GRACE_MS = 2 * 60_000; // a dropped connection counts as leaving after this
const LOBBY_IDLE_MS = 10 * 60_000;
const GAME_IDLE_MS = 5 * 60_000;
const MAX_STEPS_PER_ADVANCE = 8; // a tab that slept can catch up several due steps in one call

const iso = (ms: number) => new Date(ms).toISOString();

function randomJoinCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no ambiguous chars
  return Array.from({ length: 6 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
}

async function broadcast(admin: Admin, sessionId: string, event: string, payload: unknown) {
  const channel = admin.channel(`feud-session-${sessionId}`);
  await channel.send({ type: "broadcast", event, payload });
}

// ---- Reading the game -------------------------------------------------------------------
type Member = { user_id: string; team: "A" | "B"; line_position: number; ready: boolean; profiles?: { username?: string } | null };

async function loadSession(admin: Admin, id: string) {
  const { data } = await admin.from("feud_sessions").select("*").eq("id", id).maybeSingle();
  return data as any | null;
}

async function loadRound(admin: Admin, session: any) {
  if (session.current_round_index < 0) return null;
  const { data } = await admin
    .from("feud_rounds")
    .select("*")
    .eq("session_id", session.id)
    .eq("round_index", session.current_round_index)
    .maybeSingle();
  return data as any | null;
}

/** Everyone still in the game, both teams, in line order. */
async function activeRoster(admin: Admin, sessionId: string): Promise<Member[]> {
  const { data } = await admin
    .from("feud_participants")
    .select("user_id, team, line_position, ready, profiles(username)")
    .eq("session_id", sessionId)
    .is("abandoned_at", null)
    .order("line_position", { ascending: true });
  return (data ?? []) as unknown as Member[];
}

async function teamRoster(admin: Admin, sessionId: string, team: "A" | "B") {
  return (await activeRoster(admin, sessionId)).filter((m) => m.team === team);
}

async function getMyTeam(admin: Admin, sessionId: string, userId: string): Promise<"A" | "B" | null> {
  const { data } = await admin
    .from("feud_participants")
    .select("team")
    .eq("session_id", sessionId)
    .eq("user_id", userId)
    .is("abandoned_at", null)
    .maybeSingle();
  return (data?.team as "A" | "B" | undefined) ?? null;
}

async function getRoundAnswers(admin: Admin, feudSetId: string, roundIndex: number) {
  const { data } = await admin
    .from("feud_round_questions")
    .select("answers")
    .eq("feud_set_id", feudSetId)
    .eq("order_index", roundIndex)
    .single();
  return (data?.answers ?? []) as FeudAnswer[];
}

async function fastMoneyCount(admin: Admin, feudSetId: string): Promise<number> {
  const { count } = await admin
    .from("feud_fastmoney_questions")
    .select("id", { count: "exact", head: true })
    .eq("feud_set_id", feudSetId);
  return count ?? 0;
}

function allRemainingIndices(total: number, revealed: number[]) {
  const set = new Set(revealed);
  const out: number[] = [];
  for (let i = 0; i < total; i++) if (!set.has(i)) out.push(i);
  return out;
}

// ---- Compare-and-swap steps ---------------------------------------------------------------
// Every server step writes its whole change in ONE update that only succeeds if nobody else has moved the
// row on first (version unchanged). The caller does side effects (scores, broadcasts) only after it wins.
async function casRound(admin: Admin, round: any, patch: Record<string, unknown>) {
  const { data } = await admin
    .from("feud_rounds")
    .update({ ...patch, version: round.version + 1, updated_at: iso(Date.now()) })
    .eq("id", round.id)
    .eq("version", round.version)
    .select("*")
    .maybeSingle();
  return data as any | null;
}

async function casSession(admin: Admin, session: any, patch: Record<string, unknown>) {
  const { data } = await admin
    .from("feud_sessions")
    .update({ ...patch, version: session.version + 1, last_activity_at: iso(Date.now()) })
    .eq("id", session.id)
    .eq("version", session.version)
    .select("*")
    .maybeSingle();
  return data as any | null;
}

// ---- Room kit: the table pot and the hall-of-fame record --------------------------------------
/** Which team won the main game, or null on a tie. */
function winningTeam(session: any): "A" | "B" | null {
  if (session.team_a_score === session.team_b_score) return null;
  return session.team_a_score > session.team_b_score ? "A" : "B";
}

/**
 * Pays out or refunds the table pot. Repeating it is harmless: a settled pot has nothing left to move.
 * Only a finished game with a winning team pays out: the players who stayed on that team split the pot equally.
 * A tie, a walkover, a cancelled or idle game refunds everyone.
 */
async function finalizePot(admin: Admin, sessionId: string) {
  const session = await loadSession(admin, sessionId);
  if (!session || (session.pot_buyin ?? 0) <= 0) return;
  let board: { user_id: string; score: number }[] | null = null;
  const winner = winningTeam(session);
  if (session.end_reason === "finished" && winner) {
    const roster = await activeRoster(admin, sessionId);
    board = roster.map((m) => ({ user_id: m.user_id, score: m.team === winner ? 1 : 0 }));
  }
  await settleOrRefund(admin, sessionId, "winner", board);
}

/** Everything that follows a game's end: the hall-of-fame record, the pot, and the chat. */
async function finalizeRoom(admin: Admin, sessionId: string) {
  try {
    const session = await loadSession(admin, sessionId);
    if (!session) return;
    const completed = session.end_reason === "finished";
    if (completed) {
      const roster = await activeRoster(admin, sessionId);
      const winner = winningTeam(session);
      if (roster.length >= 2) {
        await admin.from("game_results").upsert(
          roster.map((m) => ({
            session_id: sessionId,
            game: "feud",
            user_id: m.user_id,
            rank: winner && m.team !== winner ? 2 : 1,
            is_winner: !!winner && m.team === winner,
            score: m.team === "A" ? session.team_a_score : session.team_b_score,
            players: roster.length,
          })),
          { onConflict: "session_id,user_id", ignoreDuplicates: true }
        );
      }
    }
    await finalizePot(admin, sessionId);
    if (!completed) await admin.from("room_messages").delete().eq("game", "feud").eq("session_id", sessionId);
  } catch (err) {
    console.error("feud finalizeRoom failed", err);
  }
}

/** Picks a set that has board questions, avoiding `avoid` when another one exists. Null when none is ready. */
async function pickSet(admin: Admin, avoid?: string | null): Promise<string | null> {
  const { data: sets } = await admin.from("feud_sets").select("id");
  const ids = (sets ?? []).map((x: any) => x.id as string).sort(() => Math.random() - 0.5);
  const ordered = avoid ? [...ids.filter((i) => i !== avoid), ...ids.filter((i) => i === avoid)] : ids;
  for (const candidate of ordered) {
    const { count: c } = await admin.from("feud_round_questions").select("id", { count: "exact", head: true }).eq("feud_set_id", candidate);
    if (c && c > 0) return candidate;
  }
  return null;
}

/** Opens a fresh lobby for `userId`: takes the game's one lock and seats the starter on Team A. */
async function createLobby(
  admin: Admin,
  userId: string,
  opts: { feud_set_id?: string | null; avoid_set_id?: string | null; pot_buyin: number }
): Promise<{ session: any } | { response: Response }> {
  // A leftover idle game shouldn't block a new one, and its buy-ins go back.
  await admin.rpc("close_idle_games");
  await admin.rpc("pot_refund_stale");

  // No set given means "pick a random set that has board questions".
  let feudSetId: string | null | undefined = opts.feud_set_id;
  if (!feudSetId) {
    feudSetId = await pickSet(admin, opts.avoid_set_id);
    if (!feudSetId) return { response: jsonResponse({ error: "No Family Feud sets are ready yet" }, 400) };
  }
  const { count } = await admin.from("feud_round_questions").select("id", { count: "exact", head: true }).eq("feud_set_id", feudSetId);
  if (!count) return { response: jsonResponse({ error: "This set has no board questions yet" }, 400) };

  const sessionId = crypto.randomUUID();
  const lockError = await claimSessionLock(admin, { game: "feud", sessionId, hostId: userId });
  if (lockError) return { response: lockError };
  const slotError = await claimMemberSlot(admin, { userId, game: "feud", sessionId, role: "player" });
  if (slotError) {
    await releaseSessionLock(admin, sessionId);
    return { response: slotError };
  }

  let joinCode = randomJoinCode();
  for (let i = 0; i < 5; i++) {
    const { data: clash } = await admin.from("feud_sessions").select("id").eq("join_code", joinCode).maybeSingle();
    if (!clash) break;
    joinCode = randomJoinCode();
  }

  // host_id keeps its old meaning in the table (who started it) but gives that person no controls beyond the pot and cancelling the lobby.
  const { data: session, error } = await admin
    .from("feud_sessions")
    .insert({
      id: sessionId,
      feud_set_id: feudSetId,
      host_id: userId,
      status: "lobby",
      team_a_name: "Team A",
      team_b_name: "Team B",
      join_code: joinCode,
      server_run: true,
      min_players: MIN_PLAYERS,
      last_activity_at: iso(Date.now()),
      pot_buyin: opts.pot_buyin,
    })
    .select()
    .single();
  if (error || !session) {
    await releaseSessionLock(admin, sessionId);
    await releaseMemberSlot(admin, { userId, sessionId, slotKind: "active" });
    return { response: jsonResponse({ error: "Could not create the game" }, 500) };
  }
  // The starter takes the first seat on Team A (and can switch).
  await admin.from("feud_participants").insert({ session_id: sessionId, user_id: userId, team: "A", line_position: 0 });
  return { session };
}

// ---- Ending a game -----------------------------------------------------------------------------
/** Ends a session (finished or cancelled), frees the game's lock and everyone's seat. Only one caller wins. */
async function endSession(admin: Admin, sessionId: string, reason: "finished" | "walkover" | "cancelled" | "empty" | "idle" | "mod") {
  const { data: ended } = await admin
    .from("feud_sessions")
    .update({ status: "ended", ended_at: iso(Date.now()), spectator_id: null, end_reason: reason })
    .eq("id", sessionId)
    .neq("status", "ended")
    .select("*")
    .maybeSingle();
  await releaseSessionLock(admin, sessionId);
  if (!ended) return; // somebody else already ended it
  if (reason === "finished" || reason === "walkover") await payGameRewards(admin, "feud", sessionId);
  await finalizeRoom(admin, sessionId); // hall-of-fame record, pot payout or refund, chat clean-up
  const fmTotal = await fastMoneyCount(admin, ended.feud_set_id);
  await broadcast(admin, sessionId, "session_ended", {
    team_a_score: ended.team_a_score,
    team_b_score: ended.team_b_score,
    fastmoney_team: ended.fastmoney_team,
    fastmoney_total_points: ended.fastmoney_total_points,
    won_grand_prize: ended.fastmoney_total_points >= 200,
    completed: reason === "finished" && fmTotal > 0 && ended.fastmoney_p2_revealed >= fmTotal,
  });
  await broadcast(admin, sessionId, "phase_changed", {});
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

/** A team with nobody left in it: the other team wins by walkover (no win bonus), or the game is empty. */
async function endIfTeamEmpty(admin: Admin, session: any): Promise<boolean> {
  const roster = await activeRoster(admin, session.id);
  const a = roster.filter((m) => m.team === "A").length;
  const b = roster.filter((m) => m.team === "B").length;
  if (a > 0 && b > 0) return false;
  await endSession(admin, session.id, a === 0 && b === 0 ? "empty" : "walkover");
  return true;
}

/**
 * Someone left, dropped or was removed mid-game: anything that was waiting on them passes to the next teammate in
 * line, with a fresh timer, so the table never sits out a clock for a player who is gone. No strike is given.
 * Does nothing when their team has nobody left (that ends the game as a walkover).
 */
async function handOver(admin: Admin, sessionId: string, userId: string) {
  const { data: gone } = await admin.from("feud_participants").select("team, line_position").eq("session_id", sessionId).eq("user_id", userId).maybeSingle();
  if (!gone) return;
  // A few tries: an answer or a timeout may move the game on while we are writing.
  for (let attempt = 0; attempt < 3; attempt++) {
    const session = await loadSession(admin, sessionId);
    if (!session || session.status === "ended") return;
    const mates = await teamRoster(admin, sessionId, gone.team);
    if (mates.length === 0) return;
    const next = (mates.find((m) => (m.line_position ?? 0) > (gone.line_position ?? 0)) ?? mates[0]).user_id;
    const now = Date.now();

    if (session.status === "live" || session.status === "tiebreaker") {
      const round = await loadRound(admin, session);
      if (!round) return;
      const patch: Record<string, unknown> = {};
      if (round.status === "faceoff") {
        const expected = round.face_off_singleton_user_id ?? round.face_off_buzz_user_id;
        for (const field of ["face_off_active_a_user_id", "face_off_active_b_user_id", "face_off_buzz_user_id", "face_off_singleton_user_id", "face_off_provisional_user_id"]) {
          if (round[field] === userId) patch[field] = next;
        }
        if (expected === userId) patch.face_off_deadline = iso(now + ANSWER_WINDOW_MS);
        else if (!expected && Object.keys(patch).length > 0) patch.buzz_deadline = iso(now + BUZZ_WINDOW_MS);
      } else if (round.status === "faceoff_decision" && round.face_off_decision_user_id === userId) {
        patch.face_off_decision_user_id = next;
      } else if (round.status === "board" && round.current_turn_user_id === userId) {
        patch.current_turn_user_id = next;
        patch.current_turn_deadline = iso(now + ANSWER_WINDOW_MS);
      } else if (round.status === "steal" && round.opposing_team === gone.team && mates.every((m) => (m.line_position ?? 0) > (gone.line_position ?? 0))) {
        patch.current_turn_deadline = iso(now + ANSWER_WINDOW_MS); // they were the captain
      }
      if (Object.keys(patch).length === 0 || (await casRound(admin, round, patch))) return;
      continue;
    }

    if (!String(session.status).startsWith("fastmoney")) return;
    const patch: Record<string, unknown> = {};
    let restart: 1 | 2 | null = null;
    if (session.fastmoney_player1_id === userId && (session.status === "fastmoney_setup" || session.status === "fastmoney_p1")) {
      patch.fastmoney_player1_id = (mates.find((m) => m.user_id !== session.fastmoney_player2_id) ?? mates[0]).user_id;
      if (session.status === "fastmoney_p1") {
        restart = 1;
        patch.fastmoney_p1_deadline = iso(now + FM_P1_MS);
      }
    }
    if (session.fastmoney_player2_id === userId && ["fastmoney_setup", "fastmoney_p1", "fastmoney_p1_reveal", "fastmoney_p2"].includes(session.status)) {
      const p1 = (patch.fastmoney_player1_id as string | undefined) ?? session.fastmoney_player1_id;
      patch.fastmoney_player2_id = (mates.find((m) => m.user_id !== p1) ?? mates[0]).user_id;
      if (session.status === "fastmoney_p2") {
        restart = 2;
        patch.fastmoney_p2_deadline = iso(now + FM_P2_MS);
      }
    }
    if (Object.keys(patch).length === 0) return;
    if (await casSession(admin, session, patch)) {
      // The replacement starts their run from the first question.
      if (restart) await admin.from("feud_fastmoney_answers").delete().eq("session_id", sessionId).eq("player_slot", restart);
      return;
    }
  }
}

// ---- Lobby helpers ---------------------------------------------------------------------------
async function cancelCountdown(admin: Admin, sessionId: string) {
  const { data } = await admin
    .from("feud_sessions")
    .update({ status: "lobby", countdown_ends_at: null })
    .eq("id", sessionId)
    .eq("status", "starting")
    .select("id")
    .maybeSingle();
  if (data) await broadcast(admin, sessionId, "phase_changed", {});
}

/** Starts the 3-second countdown if everyone is ready and both teams have enough players. */
async function maybeStartCountdown(admin: Admin, session: any) {
  const roster = await activeRoster(admin, session.id);
  const a = roster.filter((m) => m.team === "A").length;
  const b = roster.filter((m) => m.team === "B").length;
  const ok = roster.length >= (session.min_players ?? MIN_PLAYERS) && a >= MIN_PER_TEAM && b >= MIN_PER_TEAM && roster.every((m) => m.ready);
  if (!ok) return;
  const endsAt = Date.now() + COUNTDOWN_MS;
  const { data } = await admin
    .from("feud_sessions")
    .update({ status: "starting", countdown_ends_at: iso(endsAt), last_activity_at: iso(Date.now()) })
    .eq("id", session.id)
    .eq("status", "lobby")
    .select("id")
    .maybeSingle();
  if (data) {
    await broadcast(admin, session.id, "countdown_started", { ends_at_ms: endsAt });
    await broadcast(admin, session.id, "phase_changed", {});
  }
}

/** Marks players who went quiet for 2+ minutes as having left. */
async function sweepDropped(admin: Admin, session: any) {
  const cutoff = iso(Date.now() - DROP_GRACE_MS);
  if (session.status === "lobby" || session.status === "starting") {
    const { data: gone } = await admin
      .from("feud_participants")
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
  const { data: dropped } = await admin
    .from("feud_participants")
    .update({ abandoned_at: iso(Date.now()), ready: false })
    .eq("session_id", session.id)
    .is("abandoned_at", null)
    .lt("last_seen_at", cutoff)
    .select("user_id");
  for (const d of dropped ?? []) {
    await releaseMemberSlot(admin, { userId: d.user_id, sessionId: session.id, slotKind: "active" });
    await forfeitStake(admin, session.id, d.user_id); // their buy-in stays in the pot
    await handOver(admin, session.id, d.user_id);
  }
}

// ---- Starting rounds -----------------------------------------------------------------------------
/** Opens the next board question. Returns false if the set has no more of that kind. */
async function startRound(admin: Admin, sessionId: string, tiebreaker: boolean): Promise<boolean> {
  const session = await loadSession(admin, sessionId);
  if (!session || session.status === "ended") return true; // nothing to do
  const { data: question } = await admin
    .from("feud_round_questions")
    .select("*")
    .eq("feud_set_id", session.feud_set_id)
    .eq("is_tiebreaker", tiebreaker)
    .gte("order_index", session.current_round_index + 1)
    .order("order_index", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (!question) return false;

  const [rosterA, rosterB] = await Promise.all([teamRoster(admin, sessionId, "A"), teamRoster(admin, sessionId, "B")]);
  if (rosterA.length === 0 || rosterB.length === 0) {
    await endIfTeamEmpty(admin, session);
    return true;
  }
  const activeA = rosterA[0];
  const activeB = rosterB[0];
  const now = Date.now();

  const { error } = await admin.from("feud_rounds").insert({
    session_id: sessionId,
    round_index: question.order_index,
    status: "faceoff",
    pair_index: 0,
    face_off_active_a_user_id: activeA.user_id,
    face_off_active_b_user_id: activeB.user_id,
    buzz_deadline: iso(now + BUZZ_WINDOW_MS),
  });
  if (error && error.code !== "23505") return true; // 23505: another caller already opened it
  await admin
    .from("feud_sessions")
    .update({ status: tiebreaker ? "tiebreaker" : "live", current_round_index: question.order_index, last_activity_at: iso(now) })
    .eq("id", sessionId)
    .neq("status", "ended");

  await broadcast(admin, sessionId, "round_started", {
    round_index: question.order_index,
    prompt: question.prompt,
    answer_count: (question.answers as FeudAnswer[]).length,
    active_a: { user_id: activeA.user_id, username: activeA.profiles?.username },
    active_b: { user_id: activeB.user_id, username: activeB.profiles?.username },
  });
  if (tiebreaker) await broadcast(admin, sessionId, "tiebreaker_started", {});
  return true;
}

/** The main game is over: a tiebreaker if tied (and the set has one), otherwise on to Fast Money. */
async function afterMainGame(admin: Admin, sessionId: string) {
  let session = await loadSession(admin, sessionId);
  if (!session || session.status === "ended") return;
  if (await endIfTeamEmpty(admin, session)) return;

  if (session.team_a_score === session.team_b_score) {
    if (await startRound(admin, sessionId, true)) return;
  }
  session = await loadSession(admin, sessionId);
  if (!session || session.status === "ended") return;

  // Still level with no tiebreaker left: a coin flip decides who plays Fast Money.
  const winner: "A" | "B" =
    session.team_a_score === session.team_b_score ? (Math.random() < 0.5 ? "A" : "B") : session.team_a_score > session.team_b_score ? "A" : "B";

  if ((await fastMoneyCount(admin, session.feud_set_id)) === 0) {
    const flipped = await casSession(admin, session, { status: "main_ended" });
    if (flipped) await endSession(admin, sessionId, "finished");
    return;
  }

  const won = await casSession(admin, session, {
    status: "fastmoney_pick",
    fastmoney_team: winner,
    fastmoney_player1_id: null,
    fastmoney_player2_id: null,
    fastmoney_p1_deadline: null,
    fastmoney_p2_deadline: null,
    fastmoney_total_points: 0,
    fastmoney_revealed_indices: [],
    fastmoney_p1_revealed: 0,
    fastmoney_p2_revealed: 0,
    phase_ends_at: iso(Date.now() + FM_PICK_MS),
  });
  if (won) {
    await broadcast(admin, sessionId, "main_game_ended", { team_a_score: won.team_a_score, team_b_score: won.team_b_score });
    await broadcast(admin, sessionId, "phase_changed", {});
  }
}

// ---- Finishing a round: score, then show the rest of the board ---------------------------------
async function finishRound(
  admin: Admin,
  session: any,
  round: any,
  answers: FeudAnswer[],
  opts: { outcome: "cleared" | "stolen" | "defended" | "lost_no_control"; awardedTo: "A" | "B" | null; pot: number; revealed: number[]; extra?: Record<string, unknown>; timedOut?: boolean },
) {
  const remaining = allRemainingIndices(answers.length, opts.revealed);
  const now = Date.now();
  const row = await casRound(admin, round, {
    ...(opts.extra ?? {}),
    status: remaining.length > 0 ? "reveal" : "complete",
    outcome: opts.outcome,
    awarded_to_team: opts.awardedTo,
    points_pot: opts.pot,
    revealed_indices: opts.revealed,
    reveal_next_at: remaining.length > 0 ? iso(now + REVEAL_STEP_MS) : null,
    next_round_at: remaining.length > 0 ? null : iso(now + BOARD_DISPLAY_MS + NEXT_ROUND_MS),
    face_off_deadline: null,
    current_turn_deadline: null,
    buzz_deadline: null,
  });
  if (!row) return null;

  if (opts.awardedTo && opts.pot > 0) {
    const field = opts.awardedTo === "A" ? "team_a_score" : "team_b_score";
    const { data: cur } = await admin.from("feud_sessions").select("team_a_score, team_b_score").eq("id", session.id).single();
    await admin.from("feud_sessions").update({ [field]: (cur as any)[field] + opts.pot }).eq("id", session.id);
  }
  await broadcast(admin, session.id, opts.outcome === "cleared" ? "board_cleared" : "round_complete", {
    outcome: opts.outcome,
    awarded_to_team: opts.awardedTo,
    points_pot: opts.pot,
    timed_out: !!opts.timedOut,
  });
  return row;
}

/** Shows the next hidden answer (least to most points). When the last one is up, the full-board hold starts. */
async function revealNext(admin: Admin, session: any, round: any) {
  const answers = await getRoundAnswers(admin, session.feud_set_id, round.round_index);
  const order = feudReveaLeastToMostIndices(answers).filter((i) => !(round.revealed_indices ?? []).includes(i));
  const nextIdx = order[0];
  const now = Date.now();
  if (nextIdx === undefined) {
    return await casRound(admin, round, { status: "complete", reveal_next_at: null, next_round_at: iso(now + BOARD_DISPLAY_MS + NEXT_ROUND_MS) });
  }
  const done = order.length === 1;
  const row = await casRound(admin, round, {
    revealed_indices: [...(round.revealed_indices ?? []), nextIdx],
    reveal_count: (round.reveal_count ?? 0) + 1,
    status: done ? "complete" : "reveal",
    reveal_next_at: done ? null : iso(now + REVEAL_STEP_MS),
    next_round_at: done ? iso(now + BOARD_DISPLAY_MS + NEXT_ROUND_MS) : null,
  });
  if (row) {
    await broadcast(admin, session.id, "lost_reveal_answer", { index: nextIdx, text: answers[nextIdx].text, points: answers[nextIdx].points, done });
  }
  return row;
}

// ---- Face-off ----------------------------------------------------------------------------------
type Attempt = { text: string; timedOut: boolean; noBuzz?: boolean };

/** One face-off attempt: an answer, a timeout, or nobody buzzing. Returns the JSON for the caller, or null if another caller got there first. */
async function faceoffAttempt(admin: Admin, session: any, round: any, answers: FeudAnswer[], attempt: Attempt) {
  const expectedUser = round.face_off_singleton_user_id ?? round.face_off_buzz_user_id;
  const matched = attempt.timedOut || attempt.noBuzz ? null : matchFeudAnswer(attempt.text, answers);
  const hasRebuttal = round.face_off_provisional_index !== null && round.face_off_provisional_index !== undefined;
  const now = Date.now();

  if (matched !== null && expectedUser) {
    const points = answers[matched].points;
    const isTop = matched === 0; // answers are stored highest-points-first

    if (!hasRebuttal && !isTop) {
      // Correct but not the top answer: the other rep gets one chance to beat it.
      const otherUser = expectedUser === round.face_off_active_a_user_id ? round.face_off_active_b_user_id : round.face_off_active_a_user_id;
      const deadline = iso(now + ANSWER_WINDOW_MS);
      const row = await casRound(admin, round, {
        face_off_provisional_user_id: expectedUser,
        face_off_provisional_index: matched,
        face_off_provisional_points: points,
        face_off_singleton_user_id: otherUser,
        face_off_deadline: deadline,
        revealed_indices: Array.from(new Set([...(round.revealed_indices ?? []), matched])),
      });
      if (!row) return null;
      await broadcast(admin, session.id, "faceoff_rebuttal_open", {
        user_id: expectedUser,
        team: await getMyTeam(admin, session.id, expectedUser),
        index: matched,
        text: answers[matched].text,
        points,
        next_user_id: otherUser,
        deadline_ms: Date.parse(deadline),
      });
      return { correct: true, awaiting_rebuttal: true, index: matched, points, next_user_id: otherUser };
    }

    // Control is decided now. If a rebuttal didn't beat the earlier match, the first answerer keeps control.
    let winnerUser = expectedUser;
    let winnerIndex = matched;
    let winnerPoints = points;
    if (hasRebuttal && points <= (round.face_off_provisional_points ?? 0)) {
      winnerUser = round.face_off_provisional_user_id;
      winnerIndex = round.face_off_provisional_index;
      winnerPoints = round.face_off_provisional_points;
    }
    const row = await casRound(admin, round, {
      status: "faceoff_decision",
      face_off_decision_user_id: winnerUser,
      revealed_indices: Array.from(new Set([...(round.revealed_indices ?? []), matched])),
      points_pot: winnerPoints,
      face_off_deadline: null,
      buzz_deadline: null,
    });
    if (!row) return null;
    await broadcast(admin, session.id, "faceoff_correct", {
      user_id: winnerUser,
      team: await getMyTeam(admin, session.id, winnerUser),
      index: winnerIndex,
      text: answers[winnerIndex].text,
      points: winnerPoints,
    });
    return { correct: true, index: winnerIndex, points: winnerPoints };
  }

  // Wrong, timed out, or nobody buzzed.
  if (hasRebuttal) {
    const winnerUser = round.face_off_provisional_user_id;
    const winnerIndex = round.face_off_provisional_index;
    const winnerPoints = round.face_off_provisional_points;
    const row = await casRound(admin, round, {
      status: "faceoff_decision",
      face_off_decision_user_id: winnerUser,
      points_pot: winnerPoints,
      face_off_deadline: null,
      buzz_deadline: null,
    });
    if (!row) return null;
    await broadcast(admin, session.id, "faceoff_correct", {
      user_id: winnerUser,
      team: await getMyTeam(admin, session.id, winnerUser),
      index: winnerIndex,
      text: answers[winnerIndex].text,
      points: winnerPoints,
      kept_by_default: true,
    });
    return { correct: true, index: winnerIndex, points: winnerPoints, kept_by_default: true };
  }

  if (!attempt.noBuzz && !round.face_off_singleton_user_id && expectedUser) {
    // The buzz-winner missed: the other rep gets 10 seconds.
    const otherUser = expectedUser === round.face_off_active_a_user_id ? round.face_off_active_b_user_id : round.face_off_active_a_user_id;
    const deadline = iso(now + ANSWER_WINDOW_MS);
    const row = await casRound(admin, round, { face_off_singleton_user_id: otherUser, face_off_deadline: deadline });
    if (!row) return null;
    await broadcast(admin, session.id, "faceoff_miss", { missed_user_id: expectedUser, next_user_id: otherUser, deadline_ms: Date.parse(deadline), timed_out: attempt.timedOut });
    return { correct: false, next_user_id: otherUser };
  }

  // Both reps missed (or nobody buzzed): next pair with a fresh 7 + 10 seconds, or the round is lost.
  const [rosterA, rosterB] = await Promise.all([teamRoster(admin, session.id, "A"), teamRoster(admin, session.id, "B")]);
  const nextPair = round.pair_index + 1;
  const exhausted = nextPair >= Math.max(rosterA.length, rosterB.length);

  if (exhausted || rosterA.length === 0 || rosterB.length === 0) {
    const row = await finishRound(admin, session, round, answers, {
      outcome: "lost_no_control",
      awardedTo: null,
      pot: 0,
      revealed: round.revealed_indices ?? [],
      timedOut: attempt.timedOut || !!attempt.noBuzz,
    });
    if (!row) return null;
    await broadcast(admin, session.id, "faceoff_all_missed", { timed_out: attempt.timedOut || !!attempt.noBuzz });
    return { correct: false, round_lost: true };
  }

  const nextA = rosterA[nextPair % rosterA.length];
  const nextB = rosterB[nextPair % rosterB.length];
  const row = await casRound(admin, round, {
    pair_index: nextPair,
    face_off_active_a_user_id: nextA.user_id,
    face_off_active_b_user_id: nextB.user_id,
    face_off_buzz_user_id: null,
    face_off_buzz_at: null,
    face_off_singleton_user_id: null,
    face_off_provisional_user_id: null,
    face_off_provisional_index: null,
    face_off_provisional_points: null,
    face_off_deadline: null,
    buzz_deadline: iso(now + BUZZ_WINDOW_MS),
  });
  if (!row) return null;
  await broadcast(admin, session.id, "faceoff_next_pair", {
    pair_index: nextPair,
    active_a: { user_id: nextA.user_id, username: nextA.profiles?.username },
    active_b: { user_id: nextB.user_id, username: nextB.profiles?.username },
  });
  return { correct: false, next_pair: true };
}

/** Starts the board for whichever team plays it. */
async function startBoard(admin: Admin, session: any, round: any, controllingTeam: "A" | "B") {
  const opposing = controllingTeam === "A" ? "B" : "A";
  const roster = await teamRoster(admin, session.id, controllingTeam);
  if (roster.length === 0) return null;
  const deadline = iso(Date.now() + ANSWER_WINDOW_MS);
  const row = await casRound(admin, round, {
    status: "board",
    controlling_team: controllingTeam,
    opposing_team: opposing,
    current_turn_user_id: roster[0].user_id,
    current_turn_deadline: deadline,
  });
  if (!row) return null;
  await broadcast(admin, session.id, "board_started", { controlling_team: controllingTeam, current_turn_user_id: roster[0].user_id, deadline_ms: Date.parse(deadline) });
  return row;
}

// ---- Board play ------------------------------------------------------------------------------
async function boardAttempt(admin: Admin, session: any, round: any, answers: FeudAnswer[], attempt: Attempt) {
  const matched = attempt.timedOut ? null : matchFeudAnswer(attempt.text, answers, round.revealed_indices);
  const now = Date.now();

  if (matched !== null) {
    const revealed = [...round.revealed_indices, matched];
    const pot = round.points_pot + answers[matched].points;
    if (revealed.length >= answers.length) {
      const row = await finishRound(admin, session, round, answers, { outcome: "cleared", awardedTo: round.controlling_team, pot, revealed });
      if (!row) return null;
      return { correct: true, cleared: true, points: answers[matched].points, index: matched, text: answers[matched].text };
    }
    const roster = await teamRoster(admin, session.id, round.controlling_team);
    const cur = roster.findIndex((m) => m.user_id === round.current_turn_user_id);
    const nextTurn = roster[(cur + 1) % roster.length].user_id;
    const deadline = iso(now + ANSWER_WINDOW_MS);
    const row = await casRound(admin, round, { revealed_indices: revealed, points_pot: pot, current_turn_user_id: nextTurn, current_turn_deadline: deadline });
    if (!row) return null;
    await broadcast(admin, session.id, "board_correct", {
      index: matched,
      text: answers[matched].text,
      points: answers[matched].points,
      points_pot: pot,
      next_turn_user_id: nextTurn,
      deadline_ms: Date.parse(deadline),
    });
    return { correct: true, points: answers[matched].points };
  }

  const strikes = round.strikes + 1;
  if (strikes >= 3) {
    const deadline = iso(now + ANSWER_WINDOW_MS);
    const row = await casRound(admin, round, { strikes, status: "steal", current_turn_deadline: deadline });
    if (!row) return null;
    await broadcast(admin, session.id, "steal_started", { opposing_team: round.opposing_team, points_pot: round.points_pot, deadline_ms: Date.parse(deadline), timed_out: attempt.timedOut });
    return { correct: false, strikes, steal: true };
  }
  const roster = await teamRoster(admin, session.id, round.controlling_team);
  const cur = roster.findIndex((m) => m.user_id === round.current_turn_user_id);
  const nextTurn = roster[(cur + 1) % roster.length].user_id;
  const deadline = iso(now + ANSWER_WINDOW_MS);
  const row = await casRound(admin, round, { strikes, current_turn_user_id: nextTurn, current_turn_deadline: deadline });
  if (!row) return null;
  await broadcast(admin, session.id, "board_strike", { strikes, next_turn_user_id: nextTurn, deadline_ms: Date.parse(deadline), timed_out: attempt.timedOut });
  return { correct: false, strikes };
}

// ---- Steal -----------------------------------------------------------------------------------
async function stealAttempt(admin: Admin, session: any, round: any, answers: FeudAnswer[], attempt: Attempt) {
  const matched = attempt.timedOut ? null : matchFeudAnswer(attempt.text, answers, round.revealed_indices);
  const awardedTo = matched !== null ? round.opposing_team : round.controlling_team;
  const revealed = matched !== null ? [...round.revealed_indices, matched] : round.revealed_indices;
  const row = await finishRound(admin, session, round, answers, {
    outcome: matched !== null ? "stolen" : "defended",
    awardedTo,
    pot: round.points_pot,
    revealed,
    timedOut: attempt.timedOut,
  });
  if (!row) return null;
  return { stolen: matched !== null, awarded_to_team: awardedTo };
}

/** The member who gives the steal answer: first active player on the stealing team. */
async function stealCaptain(admin: Admin, sessionId: string, team: "A" | "B") {
  const roster = await teamRoster(admin, sessionId, team);
  return roster[0]?.user_id ?? null;
}

// ---- Fast Money ------------------------------------------------------------------------------
async function setFastMoneyPlayers(admin: Admin, session: any, p1: string, p2: string) {
  const [{ data: u1 }, { data: u2 }] = await Promise.all([
    admin.from("profiles").select("username").eq("id", p1).single(),
    admin.from("profiles").select("username").eq("id", p2).single(),
  ]);
  const row = await casSession(admin, session, {
    status: "fastmoney_setup",
    fastmoney_player1_id: p1,
    fastmoney_player2_id: p2,
    fastmoney_total_points: 0,
    fastmoney_revealed_indices: [],
    fastmoney_p1_revealed: 0,
    fastmoney_p2_revealed: 0,
    phase_ends_at: iso(Date.now() + FM_INTRO_MS),
  });
  if (row) {
    await broadcast(admin, session.id, "fastmoney_setup", {
      team: session.fastmoney_team,
      player1: { user_id: p1, username: u1?.username },
      player2: { user_id: p2, username: u2?.username },
    });
  }
  return row;
}

/** One Fast Money answer is shown to everyone. Returns the new session row, or null if another caller got there first. */
async function revealFastMoney(admin: Admin, session: any, slot: 1 | 2, total: number) {
  const k = slot === 1 ? session.fastmoney_p1_revealed : session.fastmoney_p2_revealed;
  if (k >= total) {
    // Everything for this player is shown and has been up for 5 seconds: on to the next stage.
    if (slot === 1) {
      const row = await casSession(admin, session, { status: "fastmoney_p2", fastmoney_p2_deadline: iso(Date.now() + FM_P2_MS), phase_ends_at: null });
      if (row) await broadcast(admin, session.id, "fastmoney_player_started", { player_slot: 2, deadline_ms: Date.parse(row.fastmoney_p2_deadline) });
      return row;
    }
    await endSession(admin, session.id, "finished");
    return session;
  }
  const [{ data: q }, { data: a }] = await Promise.all([
    admin.from("feud_fastmoney_questions").select("prompt").eq("feud_set_id", session.feud_set_id).eq("order_index", k).maybeSingle(),
    admin.from("feud_fastmoney_answers").select("answer_text, points_awarded").eq("session_id", session.id).eq("player_slot", slot).eq("question_index", k).maybeSingle(),
  ]);
  const points = a?.points_awarded ?? 0;
  const row = await casSession(admin, session, {
    [slot === 1 ? "fastmoney_p1_revealed" : "fastmoney_p2_revealed"]: k + 1,
    fastmoney_total_points: session.fastmoney_total_points + points,
    phase_ends_at: iso(Date.now() + FM_REVEAL_STEP_MS),
  });
  if (row) {
    await broadcast(admin, session.id, "fastmoney_answer_revealed", {
      player_slot: slot,
      question_index: k,
      prompt: q?.prompt ?? null,
      answer: a?.answer_text ?? null,
      points,
      running_total: row.fastmoney_total_points,
    });
    if ((a?.answer_text ?? null) === null) await broadcast(admin, session.id, "fastmoney_blank", { player_slot: slot, question_index: k });
  }
  return row;
}

// ---- The pacer: does whatever is due, one step at a time -----------------------------------------
async function stepOnce(admin: Admin, session: any): Promise<boolean> {
  const now = Date.now();

  if (session.status === "starting") {
    if (!session.countdown_ends_at || now < Date.parse(session.countdown_ends_at)) return false;
    const roster = await activeRoster(admin, session.id);
    const a = roster.filter((m) => m.team === "A").length;
    const b = roster.filter((m) => m.team === "B").length;
    const ok = roster.length >= (session.min_players ?? MIN_PLAYERS) && a >= MIN_PER_TEAM && b >= MIN_PER_TEAM && roster.every((m) => m.ready);
    if (!ok) {
      await cancelCountdown(admin, session.id);
      return true;
    }
    const row = await casSession(admin, session, { status: "live", started_at: iso(now), countdown_ends_at: null });
    if (!row) return false;
    await broadcast(admin, session.id, "game_started", {});
    if (!(await startRound(admin, session.id, false))) await afterMainGame(admin, session.id);
    return true;
  }

  if (session.status === "live" || session.status === "tiebreaker") {
    const round = await loadRound(admin, session);
    if (!round) {
      // Started but no round yet (e.g. the opener crashed): open the first question.
      if (!(await startRound(admin, session.id, session.status === "tiebreaker"))) await afterMainGame(admin, session.id);
      return true;
    }
    const due = feudDueMs(session, round);

    if (round.status === "faceoff_decision") {
      // Play or Pass has no timer. Only if the player who must choose has left does the server choose "Play".
      const deciderTeam = round.face_off_decision_user_id ? await getMyTeam(admin, session.id, round.face_off_decision_user_id) : null;
      if (round.face_off_decision_user_id && !deciderTeam) {
        const winningTeam = (await admin.from("feud_participants").select("team").eq("session_id", session.id).eq("user_id", round.face_off_decision_user_id).maybeSingle()).data?.team as "A" | "B" | undefined;
        if (winningTeam) return !!(await startBoard(admin, session, round, winningTeam));
      }
      return false;
    }

    if (due === null || now < due) return false;
    const answers = await getRoundAnswers(admin, session.feud_set_id, round.round_index);

    switch (round.status) {
      case "faceoff": {
        const noBuzz = !round.face_off_buzz_user_id && !round.face_off_singleton_user_id;
        return !!(await faceoffAttempt(admin, session, round, answers, { text: "", timedOut: true, noBuzz }));
      }
      case "board":
        return !!(await boardAttempt(admin, session, round, answers, { text: "", timedOut: true }));
      case "steal":
        return !!(await stealAttempt(admin, session, round, answers, { text: "", timedOut: true }));
      case "reveal":
        return !!(await revealNext(admin, session, round));
      case "complete": {
        // Claim the hand-over (clears next_round_at), then open the next question or finish the main game.
        const claimed = await casRound(admin, round, { next_round_at: null });
        if (!claimed) return false;
        if (session.status === "tiebreaker") await afterMainGame(admin, session.id);
        else if (!(await startRound(admin, session.id, false))) await afterMainGame(admin, session.id);
        return true;
      }
    }
    return false;
  }

  if (session.status === "fastmoney_pick") {
    if (!session.phase_ends_at || now < Date.parse(session.phase_ends_at)) return false;
    // The team didn't decide in time: the first two in line play (one player plays both turns if only one is left).
    const roster = await teamRoster(admin, session.id, session.fastmoney_team);
    if (roster.length === 0) {
      await endSession(admin, session.id, "walkover");
      return true;
    }
    return !!(await setFastMoneyPlayers(admin, session, roster[0].user_id, (roster[1] ?? roster[0]).user_id));
  }

  if (session.status === "fastmoney_setup") {
    if (!session.phase_ends_at || now < Date.parse(session.phase_ends_at)) return false;
    const row = await casSession(admin, session, { status: "fastmoney_p1", fastmoney_p1_deadline: iso(now + FM_P1_MS), phase_ends_at: null });
    if (row) await broadcast(admin, session.id, "fastmoney_player_started", { player_slot: 1, deadline_ms: Date.parse(row.fastmoney_p1_deadline) });
    return !!row;
  }

  if (session.status === "fastmoney_p1" || session.status === "fastmoney_p2") {
    const slot = session.status === "fastmoney_p1" ? 1 : 2;
    const deadline = Date.parse(session[slot === 1 ? "fastmoney_p1_deadline" : "fastmoney_p2_deadline"] ?? "");
    if (!deadline || now < deadline + ANSWER_GRACE_MS) return false;
    const row = await casSession(admin, session, { status: slot === 1 ? "fastmoney_p1_reveal" : "fastmoney_p2_reveal", phase_ends_at: iso(now + FM_REVEAL_STEP_MS) });
    if (row) await broadcast(admin, session.id, "fastmoney_reveal_ready", { player_slot: slot });
    return !!row;
  }

  if (session.status === "fastmoney_p1_reveal" || session.status === "fastmoney_p2_reveal") {
    if (!session.phase_ends_at || now < Date.parse(session.phase_ends_at)) return false;
    const total = await fastMoneyCount(admin, session.feud_set_id);
    return !!(await revealFastMoney(admin, session, session.status === "fastmoney_p1_reveal" ? 1 : 2, total));
  }

  return false;
}

// ---- Entry point -----------------------------------------------------------------------------------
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

    // ---------------------------------------------------------------------------------------------
    // Start a game
    // ---------------------------------------------------------------------------------------------
    if (action === "start_game") {
      const made = await createLobby(admin, user.id, { feud_set_id: body.feud_set_id ?? null, pot_buyin: 0 }); // the table agrees a pot in the lobby
      if ("response" in made) return made.response;
      return jsonResponse({ session: made.session });
    }

    // Everything else is about one existing session.
    const { session_id } = body;
    if (!session_id) return jsonResponse({ error: "session_id is required" }, 400);
    const session = await loadSession(admin, session_id);
    if (!session) return jsonResponse({ error: "Game not found" }, 404);
    if (!session.server_run) return jsonResponse({ error: "This is an older game that can't be played any more" }, 409);

    const { data: me } = await admin
      .from("feud_participants")
      .select("user_id, team, ready, abandoned_at")
      .eq("session_id", session_id)
      .eq("user_id", user.id)
      .maybeSingle();
    const inGame = !!me && !me.abandoned_at;

    // Anything a player does counts as activity, so a game still being played is never closed as idle.
    const touch = () => admin.from("feud_sessions").update({ last_activity_at: iso(Date.now()) }).eq("id", session_id);

    switch (action) {
      // -------------------------------------------------------------------------------------------
      case "join_team": {
        const { team } = body as { team: "A" | "B" };
        if (team !== "A" && team !== "B") return jsonResponse({ error: "Pick Team A or Team B" }, 400);
        if (session.status === "ended") return jsonResponse({ error: "This game has ended" }, 409);
        if (me?.abandoned_at) {
          return jsonResponse({ error: "You left this game, so you can't rejoin it. You can join or start another once it ends." }, 409);
        }
        if (session.status !== "lobby") {
          return jsonResponse({ error: me ? "Teams are locked. Un-ready first to switch teams." : "This game has already started. You can watch it instead." }, 409);
        }
        if (!me && (await activeRoster(admin, session_id)).length >= MAX_PLAYERS) {
          return jsonResponse({ error: `This game is full (${MAX_PLAYERS} players max)` }, 409);
        }
        if (me && me.team === team) {
          await admin.from("feud_participants").update({ last_seen_at: iso(Date.now()) }).eq("session_id", session_id).eq("user_id", user.id);
          return jsonResponse({ ok: true });
        }
        if (!me) {
          const slotError = await claimMemberSlot(admin, { userId: user.id, game: "feud", sessionId: session_id, role: "player" });
          if (slotError) return slotError;
        }
        if (me) await releaseStake(admin, session_id, user.id); // switching teams un-readies you
        const { data: last } = await admin
          .from("feud_participants")
          .select("line_position")
          .eq("session_id", session_id)
          .eq("team", team)
          .order("line_position", { ascending: false })
          .limit(1);
        const nextPosition = (last?.[0]?.line_position ?? -1) + 1;
        const { error } = await admin
          .from("feud_participants")
          .upsert(
            { session_id, user_id: user.id, team, line_position: nextPosition, ready: false, last_seen_at: iso(Date.now()) },
            { onConflict: "session_id,user_id" },
          );
        if (error) {
          if (!me) await releaseMemberSlot(admin, { userId: user.id, sessionId: session_id, slotKind: "active" });
          return jsonResponse({ error: "Could not join that team" }, 500);
        }
        await touch();
        await broadcast(admin, session_id, "phase_changed", {});
        return jsonResponse({ ok: true });
      }

      // -------------------------------------------------------------------------------------------
      case "leave_lobby": {
        if (!["lobby", "starting"].includes(session.status)) {
          return jsonResponse({ error: "The game has started. Use Leave game instead." }, 409);
        }
        if (!me) return jsonResponse({ ok: true });
        await releaseStake(admin, session_id, user.id);
        await admin.from("feud_participants").delete().eq("session_id", session_id).eq("user_id", user.id);
        await releaseMemberSlot(admin, { userId: user.id, sessionId: session_id, slotKind: "active" });
        const left = await activeRoster(admin, session_id);
        if (left.length === 0) await endSession(admin, session_id, "empty");
        else {
          if (session.status === "starting") await cancelCountdown(admin, session_id);
          await broadcast(admin, session_id, "phase_changed", {});
        }
        return jsonResponse({ ok: true });
      }

      // -------------------------------------------------------------------------------------------
      // The starter (or a MOD) removes a player, for example someone who has to step away. From the lobby they can
      // join again. Mid-game their turn passes to a teammate, and they can't rejoin.
      case "remove_player": {
        const target = body.target_user_id;
        const check = await checkRemove(admin, { sessions: "feud_sessions", participants: "feud_participants" }, {
          sessionId: session_id, actorId: user.id, isMod: !!profile.is_mod, targetId: target,
        });
        if (!check.ok) return jsonResponse({ error: check.error }, check.code);

        if (check.status === "lobby" || check.status === "starting") {
          await releaseStake(admin, session_id, target);
          await admin.from("feud_participants").delete().eq("session_id", session_id).eq("user_id", target);
          await releaseMemberSlot(admin, { userId: target, sessionId: session_id, slotKind: "active" });
          await touch();
          await broadcast(admin, session_id, "player_removed", { user_id: target });
          if ((await activeRoster(admin, session_id)).length === 0) await endSession(admin, session_id, "empty");
          else {
            if (check.status === "starting") await cancelCountdown(admin, session_id);
            // The removed player may have been the only one not ready.
            const fresh = await loadSession(admin, session_id);
            if (fresh?.status === "lobby") await maybeStartCountdown(admin, fresh);
            await broadcast(admin, session_id, "phase_changed", {});
          }
          return jsonResponse({ ok: true });
        }

        const { data: marked } = await admin
          .from("feud_participants")
          .update({ abandoned_at: iso(Date.now()), ready: false })
          .eq("session_id", session_id)
          .eq("user_id", target)
          .is("abandoned_at", null)
          .select("user_id")
          .maybeSingle();
        if (!marked) return jsonResponse({ ok: true });
        await releaseMemberSlot(admin, { userId: target, sessionId: session_id, slotKind: "active" });
        await releaseStake(admin, session_id, target); // unlike leaving, a removed player gets their buy-in back
        await touch();
        await broadcast(admin, session_id, "player_removed", { user_id: target });
        if (!(await endIfTeamEmpty(admin, session))) {
          await handOver(admin, session_id, target);
          await broadcast(admin, session_id, "phase_changed", {});
        }
        return jsonResponse({ ok: true });
      }

      // -------------------------------------------------------------------------------------------
      case "set_ready": {
        if (!inGame) return jsonResponse({ error: "You're not in this game" }, 403);
        if (!["lobby", "starting"].includes(session.status)) return jsonResponse({ error: "The game has already started" }, 409);
        const ready = body.ready === true;
        if (ready && (session.pot_buyin ?? 0) > 0) {
          // Ready means "I accept the buy-in": it is held from the wallet until the game ends.
          const held = await holdStake(admin, "feud", session_id, user.id, session.pot_buyin);
          if (held === "insufficient") {
            return jsonResponse({ error: "You don't have enough deskbits for this buy-in. Ask the table to pick a smaller pot." }, 409);
          }
          if (held !== "held" && held !== "already_held") {
            return jsonResponse({ error: "Couldn't take the buy-in. Please try again." }, 409);
          }
          // The pot may have been changed while we were taking it: if so, give it straight back.
          const { data: fresh } = await admin.from("feud_sessions").select("pot_buyin").eq("id", session_id).single();
          if (fresh && fresh.pot_buyin !== session.pot_buyin) {
            await releaseStake(admin, session_id, user.id);
            return jsonResponse({ error: "The table pot just changed. Check it and press Ready again." }, 409);
          }
        }
        if (!ready) await releaseStake(admin, session_id, user.id);
        await admin.from("feud_participants").update({ ready, last_seen_at: iso(Date.now()) }).eq("session_id", session_id).eq("user_id", user.id);
        await touch();
        if (!ready && session.status === "starting") await cancelCountdown(admin, session_id);
        if (ready && session.status === "lobby") await maybeStartCountdown(admin, session);
        await broadcast(admin, session_id, "phase_changed", {});
        return jsonResponse({ ok: true });
      }

      // -------------------------------------------------------------------------------------------
      // The table pot. Only the member who started the game (or a MOD) sets it, and only in the lobby.
      // Changing it gives every buy-in back and un-readies everyone, so nobody is ever held to a pot they didn't accept.
      case "set_pot": {
        if (!["lobby", "starting"].includes(session.status)) {
          return jsonResponse({ error: "The pot can only be changed before the game starts" }, 409);
        }
        if (session.host_id !== user.id && !profile.is_mod) {
          return jsonResponse({ error: "Only the member who started this game can change the pot" }, 403);
        }
        const buyin = Number(body.buyin);
        if (!(POT_LADDER as readonly number[]).includes(buyin)) return jsonResponse({ error: "That buy-in isn't one of the options" }, 400);
        if (buyin === (session.pot_buyin ?? 0)) return jsonResponse({ ok: true });
        await admin
          .from("feud_sessions")
          .update({ pot_buyin: buyin, status: "lobby", countdown_ends_at: null, last_activity_at: iso(Date.now()) })
          .eq("id", session_id)
          .in("status", ["lobby", "starting"]);
        await refundAll(admin, session_id);
        await admin.from("feud_participants").update({ ready: false }).eq("session_id", session_id).is("abandoned_at", null);
        await broadcast(admin, session_id, "phase_changed", {});
        return jsonResponse({ ok: true });
      }

      // -------------------------------------------------------------------------------------------
      // After a game: open the next lobby with the same table, or join the one a friend already opened.
      // Everyone who joins starts on their old team; they can switch before they ready up.
      case "play_again": {
        if (session.status !== "ended") return jsonResponse({ error: "This game is still going" }, 409);
        if (!inGame) return jsonResponse({ error: "Only players who stayed to the end can play again" }, 403);

        const joinNext = async (nextId: string) => {
          const next = await loadSession(admin, nextId);
          if (!next || next.status !== "lobby") return jsonResponse({ error: "The next game has already started or closed. Head back to the lobby." }, 409);
          const roster = await activeRoster(admin, nextId);
          if (!roster.some((m) => m.user_id === user.id)) {
            if (roster.length >= MAX_PLAYERS) return jsonResponse({ error: "The next game is full" }, 409);
            const slotError = await claimMemberSlot(admin, { userId: user.id, game: "feud", sessionId: nextId, role: "player" });
            if (slotError) return slotError;
            const team: "A" | "B" = me!.team === "B" ? "B" : "A";
            const position = roster.filter((m) => m.team === team).reduce((m, r) => Math.max(m, r.line_position), -1) + 1;
            const { error } = await admin
              .from("feud_participants")
              .insert({ session_id: nextId, user_id: user.id, team, line_position: position });
            if (error) {
              await releaseMemberSlot(admin, { userId: user.id, sessionId: nextId, slotKind: "active" });
              return jsonResponse({ error: "Could not join the next game" }, 500);
            }
            await admin.from("feud_sessions").update({ last_activity_at: iso(Date.now()) }).eq("id", nextId);
            await broadcast(admin, nextId, "phase_changed", {});
          }
          return jsonResponse({ ok: true, session_id: nextId });
        };

        if (session.next_session_id) return await joinNext(session.next_session_id);

        const made = await createLobby(admin, user.id, { avoid_set_id: session.feud_set_id, pot_buyin: session.pot_buyin ?? 0 });
        if ("response" in made) {
          // Someone else may have just opened it: give their write a moment to land, then join theirs.
          for (let i = 0; i < 4; i++) {
            await new Promise((r) => setTimeout(r, 400));
            const again = await loadSession(admin, session_id);
            if (again?.next_session_id) return await joinNext(again.next_session_id);
          }
          return made.response;
        }
        const { data: claimed } = await admin
          .from("feud_sessions")
          .update({ next_session_id: made.session.id })
          .eq("id", session_id)
          .is("next_session_id", null)
          .select("id")
          .maybeSingle();
        if (!claimed) {
          // Lost a race (shouldn't happen: the game lock lets only one lobby exist). Back out and join the winner.
          await endSession(admin, made.session.id, "cancelled");
          const again = await loadSession(admin, session_id);
          if (again?.next_session_id) return await joinNext(again.next_session_id);
          return jsonResponse({ error: "Couldn't open the next game. Please try again." }, 409);
        }
        // The starter of the new lobby keeps Team A unless they were on Team B.
        if (me?.team === "B") {
          await admin.from("feud_participants").update({ team: "B" }).eq("session_id", made.session.id).eq("user_id", user.id);
        }
        return jsonResponse({ ok: true, session_id: made.session.id });
      }

      // -------------------------------------------------------------------------------------------
      case "cancel_game": {
        if (!["lobby", "starting"].includes(session.status)) {
          return jsonResponse({ error: "A game that has started can't be cancelled. Players can leave it instead." }, 409);
        }
        if (session.host_id !== user.id && !profile.is_mod) {
          return jsonResponse({ error: "Only the member who started this game can cancel it" }, 403);
        }
        await endSession(admin, session_id, profile.is_mod && session.host_id !== user.id ? "mod" : "cancelled");
        return jsonResponse({ ok: true });
      }

      // -------------------------------------------------------------------------------------------
      case "abandon": {
        if (["lobby", "starting"].includes(session.status)) {
          if (me) {
            await releaseStake(admin, session_id, user.id);
            await admin.from("feud_participants").delete().eq("session_id", session_id).eq("user_id", user.id);
            await releaseMemberSlot(admin, { userId: user.id, sessionId: session_id, slotKind: "active" });
            const left = await activeRoster(admin, session_id);
            if (left.length === 0) await endSession(admin, session_id, "empty");
            else if (session.status === "starting") await cancelCountdown(admin, session_id);
          }
          return jsonResponse({ ok: true });
        }
        if (session.status === "ended" || !inGame) return jsonResponse({ ok: true });
        await admin.from("feud_participants").update({ abandoned_at: iso(Date.now()), ready: false }).eq("session_id", session_id).eq("user_id", user.id);
        await releaseMemberSlot(admin, { userId: user.id, sessionId: session_id, slotKind: "active" });
        await forfeitStake(admin, session_id, user.id); // a mid-game leaver's buy-in stays in the pot
        await touch();
        if (!(await endIfTeamEmpty(admin, session))) {
          await handOver(admin, session_id, user.id);
          await broadcast(admin, session_id, "phase_changed", {});
        }
        return jsonResponse({ ok: true });
      }

      // -------------------------------------------------------------------------------------------
      // Heartbeat + pacer. Safe to call as often as you like: it only acts when something is actually
      // due, and only one caller's change takes effect. Spectators call it too (no seat, only pacing).
      case "advance": {
        if (inGame) {
          await admin.from("feud_participants").update({ last_seen_at: iso(Date.now()) }).eq("session_id", session_id).eq("user_id", user.id);
        }
        let s: any = session;
        if (s.status === "ended") {
          // A pot that wasn't settled when the game ended (a failure at that moment) is settled now.
          if ((s.pot_buyin ?? 0) > 0) await finalizePot(admin, session_id);
          return jsonResponse({ status: "ended", changed: false, due_ms: null, server_now_ms: Date.now() });
        }
        if (await closeIfIdle(admin, s)) return jsonResponse({ status: "ended", changed: true, due_ms: null, server_now_ms: Date.now() });

        await sweepDropped(admin, s);
        s = await loadSession(admin, session_id);
        if (!s || s.status === "ended") return jsonResponse({ status: "ended", changed: true, due_ms: null, server_now_ms: Date.now() });

        if (["lobby", "starting"].includes(s.status)) {
          if ((await activeRoster(admin, session_id)).length === 0) {
            await endSession(admin, session_id, "empty");
            return jsonResponse({ status: "ended", changed: true, due_ms: null, server_now_ms: Date.now() });
          }
        } else if (await endIfTeamEmpty(admin, s)) {
          return jsonResponse({ status: "ended", changed: true, due_ms: null, server_now_ms: Date.now() });
        }

        let changed = false;
        for (let i = 0; i < MAX_STEPS_PER_ADVANCE; i++) {
          s = await loadSession(admin, session_id);
          if (!s || s.status === "ended") break;
          if (!(await stepOnce(admin, s))) break;
          changed = true;
        }
        if (changed) await broadcast(admin, session_id, "phase_changed", {});

        const after = await loadSession(admin, session_id);
        const round = after ? await loadRound(admin, after) : null;
        return jsonResponse({
          status: after?.status ?? "ended",
          changed,
          due_ms: after ? feudDueMs(after, round) : null,
          server_now_ms: Date.now(),
        });
      }

      // -------------------------------------------------------------------------------------------
      // Face-off
      case "buzz": {
        const round = await loadRound(admin, session);
        if (!round || round.status !== "faceoff" || round.face_off_buzz_user_id || round.face_off_singleton_user_id) {
          return jsonResponse({ error: "The buzzer isn't open right now" }, 409);
        }
        if (!inGame || (user.id !== round.face_off_active_a_user_id && user.id !== round.face_off_active_b_user_id)) {
          return jsonResponse({ error: "It's not your turn to face off" }, 403);
        }
        if (round.buzz_deadline && Date.now() > Date.parse(round.buzz_deadline) + 1000) {
          return jsonResponse({ error: "The buzz window has closed" }, 409);
        }
        const deadline = iso(Date.now() + ANSWER_WINDOW_MS);
        // Atomic claim: only succeeds if nobody has buzzed yet and the round hasn't moved on.
        const claimed = await casRound(admin, round, { face_off_buzz_user_id: user.id, face_off_buzz_at: iso(Date.now()), face_off_deadline: deadline });
        if (!claimed) return jsonResponse({ error: "Too slow, the other rep buzzed first!" }, 409);
        await touch();
        await broadcast(admin, session_id, "buzz_locked", { winner_user_id: user.id, deadline_ms: Date.parse(deadline) });
        await broadcast(admin, session_id, "phase_changed", {});
        return jsonResponse({ ok: true, deadline_ms: Date.parse(deadline) });
      }

      case "faceoff_answer": {
        const round = await loadRound(admin, session);
        if (!round || round.status !== "faceoff") return jsonResponse({ error: "The face-off has already been decided" }, 409);
        const expectedUser = round.face_off_singleton_user_id ?? round.face_off_buzz_user_id;
        if (!expectedUser) return jsonResponse({ error: "Nobody has buzzed in yet" }, 409);
        if (user.id !== expectedUser) return jsonResponse({ error: "It's not your turn to answer" }, 403);
        if (round.face_off_deadline && Date.now() > Date.parse(round.face_off_deadline) + 1000) {
          return jsonResponse({ error: "Time's up for that attempt" }, 409);
        }
        const answers = await getRoundAnswers(admin, session.feud_set_id, round.round_index);
        const result = await faceoffAttempt(admin, session, round, answers, { text: (body.answer_text as string) ?? "", timedOut: false });
        if (!result) return jsonResponse({ error: "That moment has passed" }, 409);
        await touch();
        await broadcast(admin, session_id, "phase_changed", {});
        return jsonResponse(result);
      }

      case "pass_or_continue": {
        const { choice } = body as { choice: "pass" | "continue" };
        const round = await loadRound(admin, session);
        if (!round || round.status !== "faceoff_decision") return jsonResponse({ error: "Nothing to decide right now" }, 409);
        if (user.id !== round.face_off_decision_user_id) return jsonResponse({ error: "Only the player who won the face-off can choose" }, 403);
        const winningTeam = await getMyTeam(admin, session_id, user.id);
        if (!winningTeam) return jsonResponse({ error: "Could not determine your team" }, 500);
        const controlling = choice === "continue" ? winningTeam : winningTeam === "A" ? "B" : "A";
        const row = await startBoard(admin, session, round, controlling);
        if (!row) return jsonResponse({ error: "That moment has passed" }, 409);
        await touch();
        await broadcast(admin, session_id, "phase_changed", {});
        return jsonResponse({ ok: true, controlling_team: controlling });
      }

      // -------------------------------------------------------------------------------------------
      case "board_answer": {
        const round = await loadRound(admin, session);
        if (!round || round.status !== "board") return jsonResponse({ error: "The board isn't in play right now" }, 409);
        if (user.id !== round.current_turn_user_id) return jsonResponse({ error: "It's not your turn" }, 403);
        if (round.current_turn_deadline && Date.now() > Date.parse(round.current_turn_deadline) + 1000) {
          return jsonResponse({ error: "Time's up for your turn" }, 409);
        }
        const answers = await getRoundAnswers(admin, session.feud_set_id, round.round_index);
        const result = await boardAttempt(admin, session, round, answers, { text: (body.answer_text as string) ?? "", timedOut: false });
        if (!result) return jsonResponse({ error: "That moment has passed" }, 409);
        await touch();
        await broadcast(admin, session_id, "phase_changed", {});
        return jsonResponse(result);
      }

      // -------------------------------------------------------------------------------------------
      case "steal_answer": {
        const round = await loadRound(admin, session);
        if (!round || round.status !== "steal") return jsonResponse({ error: "Nobody's stealing right now" }, 409);
        if ((await stealCaptain(admin, session_id, round.opposing_team)) !== user.id) {
          return jsonResponse({ error: "Only your team captain can give the steal answer" }, 403);
        }
        if (round.current_turn_deadline && Date.now() > Date.parse(round.current_turn_deadline) + 1000) {
          return jsonResponse({ error: "Time's up" }, 409);
        }
        const answers = await getRoundAnswers(admin, session.feud_set_id, round.round_index);
        const result = await stealAttempt(admin, session, round, answers, { text: (body.answer_text as string) ?? "", timedOut: false });
        if (!result) return jsonResponse({ error: "That moment has passed" }, 409);
        await touch();
        await broadcast(admin, session_id, "phase_changed", {});
        return jsonResponse(result);
      }

      // -------------------------------------------------------------------------------------------
      // Fast Money
      case "fastmoney_pick": {
        const { player1_id, player2_id } = body as { player1_id: string; player2_id: string };
        if (session.status !== "fastmoney_pick") return jsonResponse({ error: "It's not time to choose Fast Money players" }, 409);
        if (!inGame || me!.team !== session.fastmoney_team) return jsonResponse({ error: "Only the Fast Money team can choose" }, 403);
        const roster = await teamRoster(admin, session_id, session.fastmoney_team);
        const ids = new Set(roster.map((m) => m.user_id));
        if (!ids.has(player1_id) || !ids.has(player2_id)) return jsonResponse({ error: "Both players must be on your team" }, 400);
        if (player1_id === player2_id && roster.length > 1) return jsonResponse({ error: "Pick two different players" }, 400);
        if (session.phase_ends_at && Date.now() > Date.parse(session.phase_ends_at) + 1000) {
          return jsonResponse({ error: "Time's up, the server has picked for you" }, 409);
        }
        const row = await setFastMoneyPlayers(admin, session, player1_id, player2_id);
        if (!row) return jsonResponse({ error: "Your teammate already chose" }, 409);
        await touch();
        await broadcast(admin, session_id, "phase_changed", {});
        return jsonResponse({ ok: true });
      }

      case "fastmoney_answer": {
        const { question_index, answer_text } = body as { question_index: number; answer_text: string };
        let playerSlot: 1 | 2;
        if (session.status === "fastmoney_p1" && session.fastmoney_player1_id === user.id) {
          playerSlot = 1;
          if (!session.fastmoney_p1_deadline || Date.now() > Date.parse(session.fastmoney_p1_deadline) + 500) return jsonResponse({ error: "Time's up!" }, 409);
        } else if (session.status === "fastmoney_p2" && session.fastmoney_player2_id === user.id) {
          playerSlot = 2;
          if (!session.fastmoney_p2_deadline || Date.now() > Date.parse(session.fastmoney_p2_deadline) + 500) return jsonResponse({ error: "Time's up!" }, 409);
        } else {
          return jsonResponse({ error: "It's not your turn to play Fast Money" }, 403);
        }
        if (typeof answer_text !== "string" || !Number.isInteger(question_index)) return jsonResponse({ error: "Bad answer" }, 400);

        const total = await fastMoneyCount(admin, session.feud_set_id);
        if (question_index < 0 || question_index >= total) return jsonResponse({ error: "No such question" }, 400);

        const { data: fmQuestion } = await admin
          .from("feud_fastmoney_questions")
          .select("answers")
          .eq("feud_set_id", session.feud_set_id)
          .eq("order_index", question_index)
          .single();
        const answers = (fmQuestion?.answers ?? []) as FeudAnswer[];

        // Player 2's rule: repeating one of Player 1's answers doesn't count and isn't saved.
        if (playerSlot === 2) {
          const { data: p1Row } = await admin
            .from("feud_fastmoney_answers")
            .select("answer_text")
            .eq("session_id", session_id)
            .eq("player_slot", 1)
            .eq("question_index", question_index)
            .maybeSingle();
          if (p1Row) {
            const norm = (s: string) => s.toLowerCase().trim().replace(/[^\w\s]/g, "").replace(/\s+/g, " ");
            if (norm(p1Row.answer_text) === norm(answer_text)) return jsonResponse({ duplicate: true });
          }
        }

        const matchedIndex = matchFeudAnswer(answer_text, answers);
        const points = matchedIndex !== null ? answers[matchedIndex].points : 0;
        const { error } = await admin.from("feud_fastmoney_answers").upsert(
          {
            session_id,
            user_id: user.id,
            player_slot: playerSlot,
            question_index,
            answer_text,
            matched_answer_index: matchedIndex,
            points_awarded: points,
            is_duplicate: false,
          },
          { onConflict: "session_id,player_slot,question_index" },
        );
        if (error) return jsonResponse({ error: "Could not save your answer" }, 500);
        await touch();

        // Everything answered? Don't make the player wait out the clock: bring the end of the run forward.
        const { count: answered } = await admin
          .from("feud_fastmoney_answers")
          .select("id", { count: "exact", head: true })
          .eq("session_id", session_id)
          .eq("player_slot", playerSlot);
        if ((answered ?? 0) >= total) {
          const fresh = await loadSession(admin, session_id);
          if (fresh && fresh.status === session.status) {
            const field = playerSlot === 1 ? "fastmoney_p1_deadline" : "fastmoney_p2_deadline";
            const row = await casSession(admin, fresh, { [field]: iso(Date.now() - ANSWER_GRACE_MS - 1) });
            if (row) await broadcast(admin, session_id, "phase_changed", {});
          }
        }
        // Points are deliberately withheld here: they're shown one answer at a time after the run.
        return jsonResponse({ saved: true, all_answered: (answered ?? 0) >= total });
      }

      default:
        return jsonResponse({ error: `Unknown action: ${action}` }, 400);
    }
  } catch (err) {
    console.error("feud-play crashed", err);
    return jsonResponse({ error: "Unexpected server error" }, 500);
  }
});

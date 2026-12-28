// rebus-play
// "Type What You See" with no human host. Any member starts a game (Solo or
// Teams), players tag themselves ready, a 3-second countdown runs, and the
// SERVER runs everything after that:
//
//   Rounds 1-3   each puzzle runs to its time limit; then the answer is shown for
//                5 seconds and the next puzzle starts by itself.
//   Sprint       the two players with the highest Rounds 1-3 score (Solo and Teams
//                alike; a tie goes to whoever answered faster) take 30 seconds each,
//                back to back, with a 5-second pause before each turn.
//   Final Round  the higher Sprint scorer plays one puzzle alone, 5 seconds after
//                the Sprint ends. A tied Sprint goes to the higher Rounds 1-3 score,
//                then whoever answered faster.
//
// A player's browser only says "this step may be due" (the `advance` action);
// the server checks its own stored deadlines and the first valid call wins, so a
// fast or slow clock can't speed the game up or hold it back. Grading happens
// here with the service-role client: answers never reach a browser before the
// reveal, and the elapsed time of an answer is measured by the server, never
// taken from the browser.
//
// Leaving mid-game (pressed Leave, or no heartbeat for 2 minutes) is
// "abandoning": no rejoining, no rewards, out of the standings, never picked
// for the Sprint or the Final. If fewer than 2 players (Teams: 2 teams) remain
// the game ends as a walkover.

import {
  jsonResponse,
  handleOptions,
  getAdminClient,
  requireMember,
  claimSessionLock,
  releaseSessionLock,
  claimMemberSlot,
  releaseMemberSlot,
  computeRebusLeaderboard,
  computeRebusTeamLeaderboard,
  resolveWrongPenalty,
  resolveTimeoutPenalty,
  pickRebusSessionPuzzles,
  pickRebusSessionSprintPuzzles,
  typedAnswerMatches,
  shuffle,
  REBUS_SPEED_BONUS,
  REBUS_SPRINT_POINTS,
  REBUS_SPRINT_SECONDS,
} from "../_shared/utils.ts";
import { payGameRewards } from "../_shared/gameRewards.ts";
import { rebusPuzzleResults } from "../_shared/rebusResults.ts";
import { POT_LADDER, POT_MIN_PLAYERS, TOP3_MIN_PLAYERS, holdStake, releaseStake, refundAll, forfeitStake, settleOrRefund, type PotPayout } from "../_shared/roomPot.ts";
import { checkRemove } from "../_shared/removePlayer.ts";

type Admin = ReturnType<typeof getAdminClient>;

// ---- Rules of the game (agreed 2 Dec 2026) ---------------------------------
const COUNTDOWN_MS = 3_000;        // after everyone is ready
const PAUSE_MS = 5_000;            // the pause after a puzzle / before the Sprint, each Sprint turn and the Final
const ANSWER_GRACE_MS = 1_500;     // latency allowance on a main-round / Final answer
const SPRINT_GRACE_MS = 500;       // latency allowance on a Sprint answer
const DROP_GRACE_MS = 2 * 60_000;  // a dropped connection counts as leaving after this
const LOBBY_IDLE_MS = 10 * 60_000;
const GAME_IDLE_MS = 5 * 60_000;
const MIN_PLAYERS = 2;             // Solo
const MIN_TEAMS = 2;               // Teams
const MAX_PLAYERS = 50;
const MAX_TEAMS = 25;

const iso = (ms: number) => new Date(ms).toISOString();
const stamp = () => ({ last_activity_at: iso(Date.now()) });

async function broadcast(admin: Admin, sessionId: string, event: string, payload: unknown) {
  const channel = admin.channel(`rebus-session-${sessionId}`);
  await channel.send({ type: "broadcast", event, payload });
}

function toPublicPuzzle(puzzle: any, totalPuzzles: number, mode: string) {
  return {
    id: puzzle.id,
    round: puzzle.round,
    puzzle_type: puzzle.puzzle_type,
    display_text: puzzle.display_text,
    points: puzzle.points,
    penalty_points: mode === "hard" ? resolveWrongPenalty(puzzle) : 0,
    time_limit_seconds: puzzle.time_limit_seconds,
    order_index: puzzle.order_index,
    total_puzzles: totalPuzzles,
  };
}

// A SESSION's own puzzle snapshot (rebus_session_puzzles), fixed once at start_game.
async function mainPuzzles(admin: Admin, sessionId: string) {
  const { data } = await admin
    .from("rebus_session_puzzles")
    .select("*")
    .eq("session_id", sessionId)
    .neq("round", "final")
    .order("order_index", { ascending: true });
  return data ?? [];
}

async function finalCandidates(admin: Admin, sessionId: string) {
  const { data } = await admin
    .from("rebus_session_puzzles")
    .select("*")
    .eq("session_id", sessionId)
    .eq("round", "final")
    .order("order_index", { ascending: true });
  return data ?? [];
}

type Member = { user_id: string; ready: boolean; team_id: string | null; last_seen_at: string };

/** Players still in the game (not abandoned). */
async function roster(admin: Admin, sessionId: string): Promise<Member[]> {
  const { data } = await admin
    .from("rebus_participants")
    .select("user_id, ready, team_id, last_seen_at")
    .eq("session_id", sessionId)
    .is("abandoned_at", null);
  return (data ?? []) as Member[];
}

async function standings(admin: Admin, session: { id: string; game_mode: string }) {
  const leaderboard = await computeRebusLeaderboard(admin, session.id);
  const team_leaderboard = session.game_mode === "team" ? await computeRebusTeamLeaderboard(admin, session.id) : null;
  return { leaderboard, team_leaderboard };
}

// --- The room around the game: pot, hall of fame, chat ---------------------------

/** Players the lobby needs before the countdown may run. A table pot raises the bar (Top 3 split needs more, Solo only). */
function neededPlayers(session: any): number {
  const base = session.game_mode === "team" ? MIN_TEAMS : session.min_players ?? MIN_PLAYERS;
  if ((session.pot_buyin ?? 0) <= 0) return base;
  return Math.max(base, session.pot_payout === "top3" && session.game_mode !== "team" ? TOP3_MIN_PLAYERS : POT_MIN_PLAYERS);
}

/** Final standings of the players who stayed to the end. In Teams everyone on a team carries the team's total. */
async function finalBoard(admin: Admin, session: { id: string; game_mode: string }): Promise<{ user_id: string; score: number }[]> {
  const individual = await computeRebusLeaderboard(admin, session.id); // players who left are already out
  if (session.game_mode !== "team") return individual.map((e: any) => ({ user_id: e.user_id as string, score: e.total_points as number }));
  const teams = await computeRebusTeamLeaderboard(admin, session.id);
  const totals = new Map(teams.map((t: any) => [t.team_id as string, t.total_points as number]));
  return individual.map((e: any) => ({ user_id: e.user_id as string, score: e.team_id ? totals.get(e.team_id as string) ?? 0 : 0 }));
}

/** Pays out or refunds the table pot (safe to repeat). Only a game played to the end pays; anything else refunds everyone. */
async function finalizePot(admin: Admin, sessionId: string) {
  const { data: s } = await admin.from("rebus_sessions").select("*").eq("id", sessionId).maybeSingle();
  if (!s || (s.pot_buyin ?? 0) <= 0) return;
  const isTeam = s.game_mode === "team";
  const board = s.end_reason === "finished" ? await finalBoard(admin, s) : null;
  await settleOrRefund(admin, sessionId, (isTeam ? "winner" : s.pot_payout ?? "winner") as PotPayout, board);
}

/** Everything that follows a game's end: the hall-of-fame record, the pot, and the chat. */
async function finalizeRoom(admin: Admin, sessionId: string) {
  try {
    const { data: s } = await admin.from("rebus_sessions").select("*").eq("id", sessionId).maybeSingle();
    if (!s) return;
    const completed = s.end_reason === "finished";
    if (completed) {
      const board = await finalBoard(admin, s);
      const top = Math.max(0, ...board.map((e) => e.score));
      if (board.length >= 2 && top > 0) {
        // Competition ranking: ties share a rank, the next rank skips.
        const ranked = board.map((e) => ({ ...e, rank: 1 + board.filter((o) => o.score > e.score).length }));
        await admin.from("game_results").upsert(
          ranked.map((e) => ({ session_id: sessionId, game: "rebus", user_id: e.user_id, rank: e.rank, is_winner: e.score === top, score: e.score, players: board.length })),
          { onConflict: "session_id,user_id", ignoreDuplicates: true }
        );
      }
    }
    await finalizePot(admin, sessionId);
    if (!completed) await admin.from("room_messages").delete().eq("game", "rebus").eq("session_id", sessionId);
  } catch (err) {
    console.error("rebus finalizeRoom failed", err);
  }
}

// --- Ending ------------------------------------------------------------------

async function endSession(admin: Admin, sessionId: string, reason: string, completed = false): Promise<void> {
  const { data: ended } = await admin
    .from("rebus_sessions")
    .update({
      status: "ended",
      ended_at: iso(Date.now()),
      spectator_id: null,
      countdown_ends_at: null,
      next_step_at: null,
      completed,
      end_reason: reason,
    })
    .eq("id", sessionId)
    .neq("status", "ended")
    .select("id, game_mode")
    .maybeSingle();
  await releaseSessionLock(admin, sessionId);
  if (!ended) return;
  await payGameRewards(admin, "rebus", sessionId); // pays for a finished game or a walkover only
  await finalizeRoom(admin, sessionId);
  const { leaderboard, team_leaderboard } = await standings(admin, ended);
  await broadcast(admin, sessionId, "session_ended", { leaderboard, team_leaderboard, completed, reason });
}

async function closeIfIdle(admin: Admin, session: any): Promise<boolean> {
  if (session.status === "ended") return false;
  const limit = session.status === "lobby" || session.status === "starting" ? LOBBY_IDLE_MS : GAME_IDLE_MS;
  const last = Date.parse(session.last_activity_at ?? session.created_at);
  if (Date.now() - last <= limit) return false;
  await endSession(admin, session.id, "idle");
  return true;
}

// --- Lobby -------------------------------------------------------------------

/** Is the lobby in a state where the countdown may run: everyone ready, and enough players (Solo) or enough teams (Teams)? */
async function lobbyIsReady(admin: Admin, session: any): Promise<boolean> {
  const players = await roster(admin, session.id);
  if (players.length === 0 || !players.every((p) => p.ready)) return false;
  if (session.game_mode === "team") {
    if (players.some((p) => !p.team_id)) return false;
    return new Set(players.map((p) => p.team_id)).size >= MIN_TEAMS && players.length >= neededPlayers(session);
  }
  return players.length >= neededPlayers(session);
}

async function cancelCountdown(admin: Admin, sessionId: string) {
  const { data } = await admin
    .from("rebus_sessions")
    .update({ status: "lobby", countdown_ends_at: null })
    .eq("id", sessionId)
    .eq("status", "starting")
    .select("id")
    .maybeSingle();
  if (data) await broadcast(admin, sessionId, "lobby_update", { started: false });
}

async function maybeStartCountdown(admin: Admin, session: any) {
  if (!(await lobbyIsReady(admin, session))) return;
  const endsAt = Date.now() + COUNTDOWN_MS;
  const { data } = await admin
    .from("rebus_sessions")
    .update({ status: "starting", countdown_ends_at: iso(endsAt), ...stamp() })
    .eq("id", session.id)
    .eq("status", "lobby")
    .select("id")
    .maybeSingle();
  if (data) await broadcast(admin, session.id, "countdown_started", { ends_at_ms: endsAt });
}

/** Takes someone out of a lobby: their seat, their member slot, and (Teams) the team too if they were its last member. */
async function removeFromLobby(admin: Admin, sessionId: string, userId: string) {
  const { data: mine } = await admin.from("rebus_participants").select("team_id").eq("session_id", sessionId).eq("user_id", userId).maybeSingle();
  await admin.from("rebus_participants").delete().eq("session_id", sessionId).eq("user_id", userId);
  await releaseMemberSlot(admin, { userId, sessionId, slotKind: "active" });
  await releaseStake(admin, sessionId, userId); // leaving a lobby gives the buy-in back
  if (!mine?.team_id) return;
  const { count } = await admin.from("rebus_participants").select("user_id", { count: "exact", head: true }).eq("team_id", mine.team_id);
  if ((count ?? 0) === 0) await admin.from("rebus_teams").delete().eq("id", mine.team_id);
}

/** After someone leaves a lobby: close it if empty, stop a running countdown, or start one if everyone left is ready. */
async function afterLobbyLeave(admin: Admin, sessionId: string) {
  const { data: s } = await admin.from("rebus_sessions").select("*").eq("id", sessionId).maybeSingle();
  if (!s || s.status === "ended") return;
  const left = await roster(admin, sessionId);
  if (left.length === 0 && s.game_mode === "solo") {
    await endSession(admin, sessionId, "cancelled");
    return;
  }
  if (s.status === "starting") await cancelCountdown(admin, sessionId);
  else if (s.status === "lobby") await maybeStartCountdown(admin, s);
}

// --- Rounds 1-3 --------------------------------------------------------------

/** Moves a session on from its current status, but only if nobody else already has (status, puzzle index and pause all still match). */
async function flip(admin: Admin, s: any, patch: Record<string, unknown>): Promise<boolean> {
  // deno-lint-ignore no-explicit-any
  let q: any = admin
    .from("rebus_sessions")
    .update({ ...patch, ...stamp() })
    .eq("id", s.id)
    .eq("status", s.status)
    .eq("current_puzzle_index", s.current_puzzle_index);
  q = s.next_step_at ? q.eq("next_step_at", s.next_step_at) : q.is("next_step_at", null);
  const { data } = await q.select("id").maybeSingle();
  return !!data;
}

/** Hard mode: anyone still in the game who never answered gets the usual timeout penalty. An answer that arrived in the last instant always wins (unique key + ignoreDuplicates). */
async function sweepNoShows(admin: Admin, sessionId: string, puzzle: any, mode: string, userIds: string[]) {
  if (mode !== "hard" || !puzzle || userIds.length === 0) return;
  const { data: answered } = await admin.from("rebus_answers").select("user_id").eq("session_id", sessionId).eq("puzzle_id", puzzle.id);
  const answeredIds = new Set((answered ?? []).map((a: any) => a.user_id));
  const noShows = userIds.filter((id) => !answeredIds.has(id));
  if (noShows.length === 0) return;
  const penalty = resolveTimeoutPenalty(puzzle);
  await admin.from("rebus_answers").upsert(
    noShows.map((userId) => ({
      session_id: sessionId,
      puzzle_id: puzzle.id,
      user_id: userId,
      answer_text: null,
      is_correct: false,
      points_awarded: -penalty,
      response_ms: puzzle.time_limit_seconds * 1000,
    })),
    { onConflict: "session_id,puzzle_id,user_id", ignoreDuplicates: true }
  );
}

/** Countdown finished: start puzzle 1. Only the first caller to flip 'starting' -> 'live' deals. */
async function dealGame(admin: Admin, session: any) {
  const puzzles = await mainPuzzles(admin, session.id);
  if (puzzles.length === 0) {
    await endSession(admin, session.id, "cancelled");
    return;
  }
  const startedAt = Date.now();
  const { data: won } = await admin
    .from("rebus_sessions")
    .update({
      status: "live",
      started_at: iso(startedAt),
      countdown_ends_at: null,
      next_step_at: null,
      current_puzzle_index: 0,
      puzzle_started_at: iso(startedAt),
      ...stamp(),
    })
    .eq("id", session.id)
    .eq("status", "starting")
    .select("id")
    .maybeSingle();
  if (!won) return;
  await admin.from("rebus_participants").update({ last_seen_at: iso(startedAt) }).eq("session_id", session.id);
  await broadcast(admin, session.id, "lobby_update", { started: true });
  await broadcast(admin, session.id, "puzzle_started", {
    puzzle: toPublicPuzzle(puzzles[0], puzzles.length, session.mode),
    deadline_ms: startedAt + puzzles[0].time_limit_seconds * 1000,
  });
}

/** Time's up for the live puzzle: mark non-answerers, show the answer, start the 5-second pause. */
async function closePuzzle(admin: Admin, s: any, puzzle: any) {
  const nextAt = Date.now() + PAUSE_MS;
  if (!(await flip(admin, s, { status: "reveal", next_step_at: iso(nextAt) }))) return;
  const live = await roster(admin, s.id);
  await sweepNoShows(admin, s.id, puzzle, s.mode, live.map((p) => p.user_id));
  const { leaderboard, team_leaderboard } = await standings(admin, s);
  const results = puzzle ? await rebusPuzzleResults(admin, s.id, puzzle.id) : [];
  await broadcast(admin, s.id, "puzzle_ended", {
    puzzle_id: puzzle?.id,
    results,
    answer_text: puzzle?.answer_text ?? null,
    accepted_answers: puzzle?.accepted_answers ?? [],
    leaderboard,
    team_leaderboard,
    next_step_ms: nextAt,
  });
}

/** The pause after a puzzle is over: the next puzzle, or the end of Rounds 1-3. */
async function openNextPuzzle(admin: Admin, s: any) {
  const puzzles = await mainPuzzles(admin, s.id);
  const index = s.current_puzzle_index + 1;
  if (index >= puzzles.length) {
    const nextAt = Date.now() + PAUSE_MS;
    if (!(await flip(admin, s, { status: "round_ended", next_step_at: iso(nextAt) }))) return;
    const { leaderboard, team_leaderboard } = await standings(admin, s);
    await broadcast(admin, s.id, "round_ended", { leaderboard, team_leaderboard, next_step_ms: nextAt });
    return;
  }
  const startedAt = Date.now();
  if (!(await flip(admin, s, { status: "live", current_puzzle_index: index, puzzle_started_at: iso(startedAt), next_step_at: null }))) return;
  await broadcast(admin, s.id, "puzzle_started", {
    puzzle: toPublicPuzzle(puzzles[index], puzzles.length, s.mode),
    deadline_ms: startedAt + puzzles[index].time_limit_seconds * 1000,
  });
}

// --- Who plays the Sprint and the Final ---------------------------------------

type Stat = { user_id: string; points: number; ms: number };

/** Rounds 1-3 score and total answering time (correct answers only) for the players still in the game. Highest score first; a tie goes to the faster. */
async function rankByRounds(admin: Admin, sessionId: string, userIds: string[]): Promise<Stat[]> {
  const { data: answers } = await admin.from("rebus_answers").select("user_id, points_awarded, is_correct, response_ms").eq("session_id", sessionId);
  const stats = new Map<string, Stat>(userIds.map((id) => [id, { user_id: id, points: 0, ms: 0 }]));
  const hadCorrect = new Set<string>();
  for (const a of answers ?? []) {
    const st = stats.get(a.user_id);
    if (!st) continue;
    st.points += a.points_awarded ?? 0;
    if (a.is_correct) {
      st.ms += a.response_ms ?? 0;
      hadCorrect.add(a.user_id);
    }
  }
  // Nobody who never got one right counts as "fast".
  for (const st of stats.values()) if (!hadCorrect.has(st.user_id)) st.ms = Number.MAX_SAFE_INTEGER;
  return [...stats.values()].sort((a, b) => b.points - a.points || a.ms - b.ms || a.user_id.localeCompare(b.user_id));
}

async function sprintPlayers(admin: Admin, s: any) {
  const ids = [s.sprint_player1_id, s.sprint_player2_id].filter(Boolean) as string[];
  const { data } = await admin.from("profiles").select("id, username").in("id", ids);
  const find = (id: string | null) => {
    const p = (data ?? []).find((x: any) => x.id === id);
    return p ? { user_id: p.id as string, username: p.username as string } : null;
  };
  return { player1: find(s.sprint_player1_id), player2: find(s.sprint_player2_id) };
}

/** Rounds 1-3 are over (after the pause): set up the Sprint with the top two players, or go straight to the Final if there is no Sprint pool. */
async function startAfterRounds(admin: Admin, s: any) {
  const { count: poolCount } = await admin
    .from("rebus_session_sprint_puzzles")
    .select("id", { count: "exact", head: true })
    .eq("session_id", s.id);
  const live = await roster(admin, s.id);
  if (!poolCount || poolCount === 0 || live.length < 2) {
    await startFinal(admin, s);
    return;
  }
  const ranked = await rankByRounds(admin, s.id, live.map((p) => p.user_id));
  const [first, second] = ranked;
  const nextAt = Date.now() + PAUSE_MS;
  if (
    !(await flip(admin, s, {
      status: "sprint_setup",
      sprint_player1_id: first.user_id,
      sprint_player2_id: second.user_id,
      sprint_p1_index: 0,
      sprint_p2_index: 0,
      sprint_p1_points: 0,
      sprint_p2_points: 0,
      sprint_p1_deadline: null,
      sprint_p2_deadline: null,
      next_step_at: iso(nextAt),
    }))
  )
    return;
  const players = await sprintPlayers(admin, { ...s, sprint_player1_id: first.user_id, sprint_player2_id: second.user_id });
  await broadcast(admin, s.id, "sprint_setup", { ...players, next_slot: 1, next_step_ms: nextAt });
}

/** The pause before a Sprint turn is over: start that player's 30 seconds (or skip them if they've left). */
async function beginSprintTurn(admin: Admin, s: any) {
  const slot: 1 | 2 = s.sprint_p1_deadline ? 2 : 1;
  const playerId = slot === 1 ? s.sprint_player1_id : s.sprint_player2_id;
  const { data: p } = await admin.from("rebus_participants").select("abandoned_at").eq("session_id", s.id).eq("user_id", playerId).maybeSingle();

  if (!p || p.abandoned_at) {
    // They left: that turn is skipped (0 points).
    const nextAt = Date.now() + (slot === 1 ? 1_000 : PAUSE_MS);
    if (slot === 1) {
      if (!(await flip(admin, s, { sprint_p1_deadline: iso(Date.now()), next_step_at: iso(nextAt) }))) return;
      const players = await sprintPlayers(admin, s);
      await broadcast(admin, s.id, "sprint_setup", { ...players, next_slot: 2, next_step_ms: nextAt });
    } else {
      if (!(await flip(admin, s, { status: "sprint_done", sprint_p2_deadline: iso(Date.now()), next_step_at: iso(nextAt) }))) return;
      await broadcast(admin, s.id, "sprint_done", { p1_points: s.sprint_p1_points, p2_points: 0, next_step_ms: nextAt });
    }
    return;
  }

  const deadline = Date.now() + REBUS_SPRINT_SECONDS * 1000;
  const patch = slot === 1
    ? { status: "sprint_p1", sprint_p1_deadline: iso(deadline), next_step_at: null }
    : { status: "sprint_p2", sprint_p2_deadline: iso(deadline), next_step_at: null };
  if (!(await flip(admin, s, patch))) return;
  await broadcast(admin, s.id, "sprint_player_started", { player_slot: slot, deadline_ms: deadline });
}

/** A Sprint turn ran out of time: pause, then the next turn (or the Final after the second). */
async function endSprintTurn(admin: Admin, s: any, slot: 1 | 2) {
  const nextAt = Date.now() + PAUSE_MS;
  if (slot === 1) {
    if (!(await flip(admin, s, { status: "sprint_setup", next_step_at: iso(nextAt) }))) return;
    const { data: fresh } = await admin.from("rebus_sessions").select("*").eq("id", s.id).single();
    const players = await sprintPlayers(admin, fresh ?? s);
    await broadcast(admin, s.id, "sprint_setup", { ...players, next_slot: 2, next_step_ms: nextAt, p1_points: fresh?.sprint_p1_points ?? 0 });
    return;
  }
  if (!(await flip(admin, s, { status: "sprint_done", next_step_at: iso(nextAt) }))) return;
  const { data: fresh } = await admin.from("rebus_sessions").select("sprint_p1_points, sprint_p2_points").eq("id", s.id).single();
  await broadcast(admin, s.id, "sprint_done", {
    p1_points: fresh?.sprint_p1_points ?? 0,
    p2_points: fresh?.sprint_p2_points ?? 0,
    next_step_ms: nextAt,
  });
}

/** Starts the Final Round: the higher Sprint scorer (tie: higher Rounds 1-3 score, then faster). Ends the game instead if there's no one or nothing to play. */
async function startFinal(admin: Admin, s: any) {
  const candidates = await finalCandidates(admin, s.id);
  const live = await roster(admin, s.id);
  const liveIds = live.map((p) => p.user_id);
  const ranked = await rankByRounds(admin, s.id, liveIds);

  let finalist: string | null = null;
  if (s.status === "sprint_done") {
    const both = [
      { id: s.sprint_player1_id as string | null, points: s.sprint_p1_points as number },
      { id: s.sprint_player2_id as string | null, points: s.sprint_p2_points as number },
    ].filter((x) => x.id && liveIds.includes(x.id));
    if (both.length === 1) finalist = both[0].id;
    else if (both.length === 2) {
      if (both[0].points !== both[1].points) finalist = both[0].points > both[1].points ? both[0].id : both[1].id;
      else finalist = ranked.find((r) => r.user_id === both[0].id || r.user_id === both[1].id)?.user_id ?? both[0].id;
    }
  }
  // No Sprint was played (or both sprinters left): the best Rounds 1-3 player still in the game.
  if (!finalist) finalist = ranked[0]?.user_id ?? null;

  if (candidates.length === 0 || !finalist) {
    await endSession(admin, s.id, "finished", true);
    return;
  }
  const finalPuzzle = shuffle(candidates)[0];
  const startedAt = Date.now();
  if (!(await flip(admin, s, { status: "final_live", final_player_id: finalist, final_puzzle_id: finalPuzzle.id, puzzle_started_at: iso(startedAt), next_step_at: null }))) return;
  const { data: prof } = await admin.from("profiles").select("username").eq("id", finalist).single();
  await broadcast(admin, s.id, "final_started", {
    finalist: { user_id: finalist, username: prof?.username ?? "Unknown" },
    puzzle: {
      id: finalPuzzle.id,
      display_text: finalPuzzle.display_text,
      points: finalPuzzle.points,
      time_limit_seconds: finalPuzzle.time_limit_seconds,
    },
    deadline_ms: startedAt + finalPuzzle.time_limit_seconds * 1000,
  });
}

/** The Final puzzle ran out of time (or the finalist left): show the answer, then close the game after the pause. */
async function closeFinal(admin: Admin, s: any) {
  const { data: puzzle } = await admin.from("rebus_session_puzzles").select("*").eq("id", s.final_puzzle_id).maybeSingle();
  const nextAt = Date.now() + PAUSE_MS;
  if (!(await flip(admin, s, { status: "final_reveal", next_step_at: iso(nextAt) }))) return;
  await sweepNoShows(admin, s.id, puzzle, s.mode, [s.final_player_id]);
  const { data: finalAnswer } = await admin
    .from("rebus_answers")
    .select("is_correct, points_awarded, answer_text")
    .eq("session_id", s.id)
    .eq("puzzle_id", s.final_puzzle_id)
    .eq("user_id", s.final_player_id)
    .maybeSingle();
  const { leaderboard, team_leaderboard } = await standings(admin, s);
  await broadcast(admin, s.id, "final_ended", {
    answer_text: puzzle?.answer_text ?? null,
    accepted_answers: puzzle?.accepted_answers ?? [],
    finalist_result: finalAnswer ?? null,
    leaderboard,
    team_leaderboard,
    next_step_ms: nextAt,
  });
}

// --- Leaving -------------------------------------------------------------------

/** Whatever is due right now, if anything. One step per call; callers retry. */
async function stepDue(admin: Admin, s: any) {
  const now = Date.now();
  const due = (iso_: string | null) => !!iso_ && now >= Date.parse(iso_);

  switch (s.status) {
    case "starting":
      if (due(s.countdown_ends_at)) {
        if (await lobbyIsReady(admin, s)) await dealGame(admin, s);
        else await cancelCountdown(admin, s.id);
      }
      return;
    case "live": {
      if (!s.puzzle_started_at) return;
      const puzzles = await mainPuzzles(admin, s.id);
      const puzzle = puzzles[s.current_puzzle_index];
      if (!puzzle) return;
      if (now >= Date.parse(s.puzzle_started_at) + puzzle.time_limit_seconds * 1000 + ANSWER_GRACE_MS) await closePuzzle(admin, s, puzzle);
      return;
    }
    case "reveal":
      if (due(s.next_step_at)) await openNextPuzzle(admin, s);
      return;
    case "round_ended":
      if (due(s.next_step_at)) await startAfterRounds(admin, s);
      return;
    case "sprint_setup":
      if (due(s.next_step_at)) await beginSprintTurn(admin, s);
      return;
    case "sprint_p1":
      if (s.sprint_p1_deadline && now >= Date.parse(s.sprint_p1_deadline) + SPRINT_GRACE_MS) await endSprintTurn(admin, s, 1);
      return;
    case "sprint_p2":
      if (s.sprint_p2_deadline && now >= Date.parse(s.sprint_p2_deadline) + SPRINT_GRACE_MS) await endSprintTurn(admin, s, 2);
      return;
    case "sprint_done":
      if (due(s.next_step_at)) await startFinal(admin, s);
      return;
    case "final_live": {
      if (!s.puzzle_started_at || !s.final_puzzle_id) return;
      const { data: puzzle } = await admin.from("rebus_session_puzzles").select("time_limit_seconds").eq("id", s.final_puzzle_id).maybeSingle();
      if (puzzle && now >= Date.parse(s.puzzle_started_at) + puzzle.time_limit_seconds * 1000 + ANSWER_GRACE_MS) await closeFinal(admin, s);
      return;
    }
    case "final_reveal":
      if (due(s.next_step_at)) await endSession(admin, s.id, "finished", true);
      return;
  }
}

async function abandonPlayer(admin: Admin, sessionId: string, userId: string, why: "left" | "dropped" | "removed") {
  const { data: marked } = await admin
    .from("rebus_participants")
    .update({ abandoned_at: iso(Date.now()), ready: false })
    .eq("session_id", sessionId)
    .eq("user_id", userId)
    .is("abandoned_at", null)
    .select("user_id")
    .maybeSingle();
  if (!marked) return;
  await releaseMemberSlot(admin, { userId, sessionId, slotKind: "active" });
  // Leaving or dropping gives up the buy-in. A player the starter removed gets theirs back.
  if (why === "removed") await releaseStake(admin, sessionId, userId);
  else await forfeitStake(admin, sessionId, userId);

  const { data: s } = await admin.from("rebus_sessions").select("*").eq("id", sessionId).single();
  if (!s || s.status === "ended") return;

  const live = await roster(admin, sessionId);
  if (live.length === 0) {
    await endSession(admin, sessionId, "empty");
    return;
  }
  const tooFew = s.game_mode === "team" ? new Set(live.map((p) => p.team_id)).size < MIN_TEAMS : live.length < MIN_PLAYERS;
  if (tooFew) {
    await endSession(admin, sessionId, "walkover");
    return;
  }

  await admin.from("rebus_sessions").update(stamp()).eq("id", sessionId);
  const { leaderboard, team_leaderboard } = await standings(admin, s);
  await broadcast(admin, sessionId, "player_left", { user_id: userId, why, leaderboard, team_leaderboard });

  // A Sprint turn or the Final that belongs to the person who left ends straight away.
  if (s.status === "sprint_p1" && s.sprint_player1_id === userId) {
    await admin.from("rebus_sessions").update({ sprint_p1_deadline: iso(Date.now() - 2_000) }).eq("id", sessionId).eq("status", "sprint_p1");
  } else if (s.status === "sprint_p2" && s.sprint_player2_id === userId) {
    await admin.from("rebus_sessions").update({ sprint_p2_deadline: iso(Date.now() - 2_000) }).eq("id", sessionId).eq("status", "sprint_p2");
  } else if (s.status === "final_live" && s.final_player_id === userId) {
    await closeFinal(admin, s);
    return;
  } else {
    return;
  }
  const { data: fresh } = await admin.from("rebus_sessions").select("*").eq("id", sessionId).single();
  if (fresh) await stepDue(admin, fresh);
}

async function sweepDropped(admin: Admin, session: any) {
  const cutoff = iso(Date.now() - DROP_GRACE_MS);
  if (session.status === "lobby" || session.status === "starting") {
    const { data: gone } = await admin.from("rebus_participants").select("user_id").eq("session_id", session.id).lt("last_seen_at", cutoff);
    if (!gone || gone.length === 0) return;
    for (const g of gone) await removeFromLobby(admin, session.id, g.user_id);
    await afterLobbyLeave(admin, session.id);
    return;
  }
  if (session.status === "ended") return;
  const { data: dropped } = await admin
    .from("rebus_participants")
    .select("user_id")
    .eq("session_id", session.id)
    .is("abandoned_at", null)
    .lt("last_seen_at", cutoff);
  for (const d of dropped ?? []) await abandonPlayer(admin, session.id, d.user_id, "dropped");
}

// --- The pacer -----------------------------------------------------------------

/** One call: "check the deadlines". Cheap and safe to repeat; only the first caller's change takes effect. */
async function runAdvance(admin: Admin, sessionId: string, userId: string): Promise<{ status: string; index: number }> {
  let { data: s } = await admin.from("rebus_sessions").select("*").eq("id", sessionId).maybeSingle();
  if (!s) return { status: "ended", index: -1 };
  if (!s.server_run) return { status: s.status, index: s.current_puzzle_index };
  await admin.from("rebus_participants").update({ last_seen_at: iso(Date.now()) }).eq("session_id", sessionId).eq("user_id", userId).is("abandoned_at", null);
  if (s.status === "ended") {
    // A pot that wasn't settled when the game ended (a dropped call) is retried here.
    if ((s.pot_buyin ?? 0) > 0) await finalizePot(admin, sessionId);
    return { status: "ended", index: s.current_puzzle_index };
  }
  if (await closeIfIdle(admin, s)) return { status: "ended", index: s.current_puzzle_index };

  await sweepDropped(admin, s);
  ({ data: s } = await admin.from("rebus_sessions").select("*").eq("id", sessionId).single());
  if (!s || s.status === "ended") return { status: "ended", index: s?.current_puzzle_index ?? -1 };

  const emptyAllowed = s.game_mode === "team" && (s.status === "lobby" || s.status === "starting");
  if (!emptyAllowed && (await roster(admin, sessionId)).length === 0) {
    await endSession(admin, sessionId, "empty");
    return { status: "ended", index: s.current_puzzle_index };
  }

  await stepDue(admin, s);

  const { data: after } = await admin.from("rebus_sessions").select("status, current_puzzle_index").eq("id", sessionId).single();
  return { status: after?.status ?? "ended", index: after?.current_puzzle_index ?? -1 };
}

/** The next free seat count: used only to cap players. */
async function playerCount(admin: Admin, sessionId: string): Promise<number> {
  return (await roster(admin, sessionId)).length;
}

/** Opens a fresh lobby for `userId`: takes the game's one lock, builds the puzzle pool and (Solo) seats the starter. Teams: the starter picks a team in the lobby like everyone else. */
async function createLobby(
  admin: Admin,
  userId: string,
  opts: { mode: "chill" | "hard"; game_mode: "solo" | "team"; pot_buyin: number; pot_payout: string }
): Promise<{ session: any } | { response: Response }> {
  const resolvedMode = opts.mode;
  const gameMode = opts.game_mode;
  const user = { id: userId };

  // A leftover idle session shouldn't block a new one.
  const { data: lock } = await admin.from("active_session_lock").select("session_id").eq("game", "rebus").maybeSingle();
  if (lock) {
    const { data: old } = await admin.from("rebus_sessions").select("*").eq("id", lock.session_id).maybeSingle();
    if (old) await closeIfIdle(admin, old);
  }
  await admin.rpc("pot_refund_stale"); // buy-ins left behind by a game closed in SQL go back

  // Mixed across every set: see 0023_rebus_mixed_sessions.sql.
  const mainPool = await pickRebusSessionPuzzles(admin);
  if (!mainPool.some((p) => p.round !== "final")) {
    return { response: jsonResponse({ error: "There are no puzzles yet, so a game can't start. A MOD can add some in Type What You See sets." }, 400) };
  }
  const sprintPool = await pickRebusSessionSprintPuzzles(admin);

  const sessionId = crypto.randomUUID();
  const lockError = await claimSessionLock(admin, { game: "rebus", sessionId, hostId: user.id });
  if (lockError) return { response: lockError };
  // Solo: the starter takes the first seat. Teams: they create or join a team like everyone else.
  if (gameMode === "solo") {
    const slotError = await claimMemberSlot(admin, { userId: user.id, game: "rebus", sessionId, role: "player" });
    if (slotError) {
      await releaseSessionLock(admin, sessionId);
      return { response: slotError };
    }
  }

  // host_id only records who started it; it gives that person no controls beyond the pot and cancelling the lobby.
  const { data: created, error } = await admin
    .from("rebus_sessions")
    .insert({
      id: sessionId,
      host_id: user.id,
      status: "lobby",
      mode: resolvedMode,
      game_mode: gameMode,
      current_puzzle_index: -1,
      server_run: true,
      min_players: gameMode === "team" ? MIN_TEAMS : MIN_PLAYERS,
      last_activity_at: iso(Date.now()),
      pot_buyin: opts.pot_buyin,
      pot_payout: gameMode === "team" ? "winner" : opts.pot_payout,
    })
    .select()
    .single();
  if (error || !created) {
    if (gameMode === "solo") await releaseMemberSlot(admin, { userId: user.id, sessionId, slotKind: "active" });
    await releaseSessionLock(admin, sessionId);
    return { response: jsonResponse({ error: "Could not create the game" }, 500) };
  }

  const { error: puzzlesError } = await admin.from("rebus_session_puzzles").insert(mainPool.map((p) => ({ ...p, session_id: sessionId })));
  const { error: sprintError } =
    sprintPool.length > 0
      ? await admin.from("rebus_session_sprint_puzzles").insert(sprintPool.map((p) => ({ ...p, session_id: sessionId })))
      : { error: null };
  if (puzzlesError || sprintError) {
    console.error("rebus session pool insert failed", puzzlesError, sprintError);
    await admin.from("rebus_sessions").delete().eq("id", sessionId);
    if (gameMode === "solo") await releaseMemberSlot(admin, { userId: user.id, sessionId, slotKind: "active" });
    await releaseSessionLock(admin, sessionId);
    return { response: jsonResponse({ error: "Could not build this game's puzzle pool" }, 500) };
  }

  if (gameMode === "solo") await admin.from("rebus_participants").insert({ session_id: sessionId, user_id: user.id });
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

    // ---------------------------------------------------------------
    // Starting a game. Nobody hosts: any member starts, players tag
    // themselves ready, a 3-second countdown deals puzzle 1.
    // ---------------------------------------------------------------
    if (action === "start_game") {
      const made = await createLobby(admin, user.id, {
        mode: body.mode === "hard" ? "hard" : "chill",
        game_mode: body.game_mode === "team" ? "team" : "solo",
        pot_buyin: 0, // the table agrees a pot in the lobby
        pot_payout: "winner",
      });
      if ("response" in made) return made.response;
      return jsonResponse({ session: made.session });
    }

    if (!session_id) return jsonResponse({ error: "session_id is required" }, 400);
    const { data: session } = await admin.from("rebus_sessions").select("*").eq("id", session_id).maybeSingle();
    if (!session) return jsonResponse({ error: "Game not found" }, 404);
    if (!session.server_run) return jsonResponse({ error: "This is an older game that can't be played any more" }, 409);

    const { data: me } = await admin
      .from("rebus_participants")
      .select("user_id, ready, abandoned_at, team_id")
      .eq("session_id", session_id)
      .eq("user_id", user.id)
      .maybeSingle();

    switch (action) {
      // ---------------------------------------------------------------
      case "join_game": {
        if (session.status === "ended") return jsonResponse({ error: "This game has ended" }, 409);
        if (session.game_mode === "team") return jsonResponse({ error: "This is a Teams game — create or join a team instead" }, 409);
        if (me?.abandoned_at) {
          return jsonResponse({ error: "You left this game, so you can't rejoin it. You can join or start another once it ends." }, 409);
        }
        if (me) {
          await admin.from("rebus_participants").update({ last_seen_at: iso(Date.now()) }).eq("session_id", session_id).eq("user_id", user.id);
          return jsonResponse({ ok: true });
        }
        if (session.status === "starting") return jsonResponse({ error: "Everyone is ready and the game is about to start. You can watch it instead." }, 409);
        if (session.status !== "lobby") return jsonResponse({ error: "This game has already started. You can watch it instead." }, 409);
        if ((await playerCount(admin, session_id)) >= MAX_PLAYERS) {
          return jsonResponse({ error: `This game is full (${MAX_PLAYERS} players max)` }, 409);
        }
        const slotError = await claimMemberSlot(admin, { userId: user.id, game: "rebus", sessionId: session_id, role: "player" });
        if (slotError) return slotError;
        const { error } = await admin.from("rebus_participants").insert({ session_id, user_id: user.id });
        if (error) {
          await releaseMemberSlot(admin, { userId: user.id, sessionId: session_id, slotKind: "active" });
          return jsonResponse({ error: "Could not join. Please try again." }, 500);
        }
        await admin.from("rebus_sessions").update(stamp()).eq("id", session_id);
        return jsonResponse({ ok: true });
      }

      case "create_team": {
        if (session.game_mode !== "team") return jsonResponse({ error: "This isn't a Teams game" }, 409);
        if (session.status === "starting") return jsonResponse({ error: "Everyone is ready and the game is about to start" }, 409);
        if (session.status !== "lobby") return jsonResponse({ error: "Can't create a team once the game has started" }, 409);
        const name = String(body.name ?? "").trim().slice(0, 40);
        if (!name) return jsonResponse({ error: "Give your team a name" }, 400);
        if (me) return jsonResponse({ error: "You're already on a team in this game" }, 409);

        const { count } = await admin.from("rebus_teams").select("id", { count: "exact", head: true }).eq("session_id", session_id);
        if ((count ?? 0) >= MAX_TEAMS) return jsonResponse({ error: `This game already has the maximum of ${MAX_TEAMS} teams` }, 409);
        if ((await playerCount(admin, session_id)) >= MAX_PLAYERS) return jsonResponse({ error: `This game is full (${MAX_PLAYERS} players max)` }, 409);

        const slotError = await claimMemberSlot(admin, { userId: user.id, game: "rebus", sessionId: session_id, role: "player" });
        if (slotError) return slotError;
        const { data: team, error: teamError } = await admin.from("rebus_teams").insert({ session_id, name }).select().single();
        if (teamError || !team) {
          await releaseMemberSlot(admin, { userId: user.id, sessionId: session_id, slotKind: "active" });
          return jsonResponse(
            { error: teamError?.code === "23505" ? "A team with that name already exists" : "Could not create that team" },
            teamError?.code === "23505" ? 409 : 500
          );
        }
        const { error: seatError } = await admin.from("rebus_participants").insert({ session_id, user_id: user.id, team_id: team.id });
        if (seatError) {
          await admin.from("rebus_teams").delete().eq("id", team.id);
          await releaseMemberSlot(admin, { userId: user.id, sessionId: session_id, slotKind: "active" });
          return jsonResponse({ error: "Could not create that team" }, 500);
        }
        await admin.from("rebus_sessions").update(stamp()).eq("id", session_id);
        return jsonResponse({ ok: true, team });
      }

      case "join_team": {
        if (session.game_mode !== "team") return jsonResponse({ error: "This isn't a Teams game" }, 409);
        if (me?.abandoned_at) {
          return jsonResponse({ error: "You left this game, so you can't rejoin it. You can join or start another once it ends." }, 409);
        }
        if (me) return jsonResponse({ error: "You're already on a team in this game" }, 409);
        if (session.status === "starting") return jsonResponse({ error: "Everyone is ready and the game is about to start. You can watch it instead." }, 409);
        if (session.status !== "lobby") return jsonResponse({ error: "This game has already started. You can watch it instead." }, 409);

        const { data: team } = await admin.from("rebus_teams").select("id").eq("id", body.team_id).eq("session_id", session_id).maybeSingle();
        if (!team) return jsonResponse({ error: "That team doesn't exist" }, 404);
        if ((await playerCount(admin, session_id)) >= MAX_PLAYERS) return jsonResponse({ error: `This game is full (${MAX_PLAYERS} players max)` }, 409);

        const slotError = await claimMemberSlot(admin, { userId: user.id, game: "rebus", sessionId: session_id, role: "player" });
        if (slotError) return slotError;
        const { error } = await admin.from("rebus_participants").insert({ session_id, user_id: user.id, team_id: team.id });
        if (error) {
          await releaseMemberSlot(admin, { userId: user.id, sessionId: session_id, slotKind: "active" });
          return jsonResponse({ error: "Could not join that team. Please try again." }, 500);
        }
        await admin.from("rebus_sessions").update(stamp()).eq("id", session_id);
        return jsonResponse({ ok: true });
      }

      case "leave_lobby": {
        if (!["lobby", "starting"].includes(session.status)) return jsonResponse({ error: "The game has started. Use Leave game instead." }, 409);
        if (!me) return jsonResponse({ ok: true });
        await removeFromLobby(admin, session_id, user.id);
        await afterLobbyLeave(admin, session_id);
        return jsonResponse({ ok: true });
      }

      // The starter (or a MOD) removes a player, for example someone who has to step away. From the lobby they can
      // join again. Mid-game they are out and can't rejoin.
      case "remove_player": {
        const target = body.target_user_id;
        const check = await checkRemove(admin, { sessions: "rebus_sessions", participants: "rebus_participants" }, {
          sessionId: session_id, actorId: user.id, isMod: !!profile.is_mod, targetId: target,
        });
        if (!check.ok) return jsonResponse({ error: check.error }, check.code);

        if (check.status === "lobby" || check.status === "starting") {
          await removeFromLobby(admin, session_id, target);
          await broadcast(admin, session_id, "player_removed", { user_id: target });
          await afterLobbyLeave(admin, session_id);
          // The removed player may have been the only one not ready.
          const { data: fresh } = await admin.from("rebus_sessions").select("*").eq("id", session_id).maybeSingle();
          if (fresh?.status === "lobby") await maybeStartCountdown(admin, fresh);
          return jsonResponse({ ok: true });
        }
        await abandonPlayer(admin, session_id, target, "removed");
        return jsonResponse({ ok: true });
      }

      case "set_ready": {
        if (!me || me.abandoned_at) return jsonResponse({ error: "You're not in this game" }, 403);
        if (!["lobby", "starting"].includes(session.status)) return jsonResponse({ error: "The game has already started" }, 409);
        const ready = body.ready === true;
        if (ready && (session.pot_buyin ?? 0) > 0) {
          // Ready means "I accept the buy-in": it is held from the wallet until the game ends.
          const held = await holdStake(admin, "rebus", session_id, user.id, session.pot_buyin);
          if (held === "insufficient") {
            return jsonResponse({ error: "You don't have enough deskbits for this buy-in. Ask the table to pick a smaller pot." }, 409);
          }
          if (held !== "held" && held !== "already_held") {
            return jsonResponse({ error: "Couldn't take the buy-in. Please try again." }, 409);
          }
          // The pot may have been changed while we were taking it: if so, give it straight back.
          const { data: fresh } = await admin.from("rebus_sessions").select("pot_buyin").eq("id", session_id).single();
          if (fresh && fresh.pot_buyin !== session.pot_buyin) {
            await releaseStake(admin, session_id, user.id);
            return jsonResponse({ error: "The table pot just changed. Check it and press Ready again." }, 409);
          }
        }
        if (!ready) await releaseStake(admin, session_id, user.id);
        await admin.from("rebus_participants").update({ ready, last_seen_at: iso(Date.now()) }).eq("session_id", session_id).eq("user_id", user.id);
        await admin.from("rebus_sessions").update(stamp()).eq("id", session_id);
        if (!ready && session.status === "starting") await cancelCountdown(admin, session_id);
        if (ready && session.status === "lobby") await maybeStartCountdown(admin, session);
        return jsonResponse({ ok: true });
      }

      // The table pot. Only the member who started the game (or a MOD) sets it, and only in the lobby.
      // Changing it gives every buy-in back and un-readies everyone, so nobody is held to a pot they didn't accept.
      case "set_pot": {
        if (!["lobby", "starting"].includes(session.status)) return jsonResponse({ error: "The pot can only be changed before the game starts" }, 409);
        if (session.host_id !== user.id && !profile.is_mod) return jsonResponse({ error: "Only the member who started this game can change the pot" }, 403);
        const buyin = Number(body.buyin);
        // Teams always pay the winning team equally, so Top 3 isn't offered there.
        const payout: PotPayout = body.payout === "top3" && session.game_mode !== "team" ? "top3" : "winner";
        if (!(POT_LADDER as readonly number[]).includes(buyin)) return jsonResponse({ error: "That buy-in isn't one of the options" }, 400);
        if (buyin === (session.pot_buyin ?? 0) && payout === session.pot_payout) return jsonResponse({ ok: true });
        await admin
          .from("rebus_sessions")
          .update({ pot_buyin: buyin, pot_payout: payout, status: "lobby", countdown_ends_at: null, ...stamp() })
          .eq("id", session_id)
          .in("status", ["lobby", "starting"]);
        await refundAll(admin, session_id);
        await admin.from("rebus_participants").update({ ready: false }).eq("session_id", session_id).is("abandoned_at", null);
        await broadcast(admin, session_id, "lobby_update", { started: false });
        return jsonResponse({ ok: true });
      }

      // After a game: open the next lobby with the same table, or join the one a friend already opened.
      // Teams games open a Teams lobby; players pick or create their team again there.
      case "play_again": {
        if (session.status !== "ended") return jsonResponse({ error: "This game is still going" }, 409);
        if (!me || me.abandoned_at) return jsonResponse({ error: "Only players who stayed to the end can play again" }, 403);

        const joinNext = async (nextId: string) => {
          const { data: next } = await admin.from("rebus_sessions").select("*").eq("id", nextId).maybeSingle();
          if (!next || next.status !== "lobby") return jsonResponse({ error: "The next game has already started or closed. Head back to the lobby." }, 409);
          if (next.game_mode === "solo") {
            const seats = await roster(admin, nextId);
            if (!seats.some((x) => x.user_id === user.id)) {
              if (seats.length >= MAX_PLAYERS) return jsonResponse({ error: "The next game is full" }, 409);
              const slotError = await claimMemberSlot(admin, { userId: user.id, game: "rebus", sessionId: nextId, role: "player" });
              if (slotError) return slotError;
              const { error } = await admin.from("rebus_participants").insert({ session_id: nextId, user_id: user.id });
              if (error) {
                await releaseMemberSlot(admin, { userId: user.id, sessionId: nextId, slotKind: "active" });
                return jsonResponse({ error: "Could not join the next game" }, 500);
              }
              await admin.from("rebus_sessions").update(stamp()).eq("id", nextId);
            }
          }
          return jsonResponse({ ok: true, session_id: nextId });
        };

        if (session.next_session_id) return await joinNext(session.next_session_id);

        const made = await createLobby(admin, user.id, {
          mode: session.mode === "hard" ? "hard" : "chill",
          game_mode: session.game_mode === "team" ? "team" : "solo",
          pot_buyin: session.pot_buyin ?? 0,
          pot_payout: session.pot_payout ?? "winner",
        });
        if ("response" in made) {
          // Someone else may have just opened it: give their write a moment to land, then join theirs.
          for (let i = 0; i < 4; i++) {
            await new Promise((r) => setTimeout(r, 400));
            const { data: again } = await admin.from("rebus_sessions").select("next_session_id").eq("id", session_id).maybeSingle();
            if (again?.next_session_id) return await joinNext(again.next_session_id);
          }
          return made.response;
        }
        const { data: claimed } = await admin
          .from("rebus_sessions")
          .update({ next_session_id: made.session.id })
          .eq("id", session_id)
          .is("next_session_id", null)
          .select("id")
          .maybeSingle();
        if (!claimed) {
          await endSession(admin, made.session.id, "cancelled");
          const { data: again } = await admin.from("rebus_sessions").select("next_session_id").eq("id", session_id).maybeSingle();
          if (again?.next_session_id) return await joinNext(again.next_session_id);
          return jsonResponse({ error: "Couldn't open the next game. Please try again." }, 409);
        }
        return jsonResponse({ ok: true, session_id: made.session.id });
      }

      case "cancel_game": {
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
        if (session.status === "ended") return jsonResponse({ ok: true });
        if (["lobby", "starting"].includes(session.status)) {
          if (me) {
            await removeFromLobby(admin, session_id, user.id);
            await afterLobbyLeave(admin, session_id);
          }
          return jsonResponse({ ok: true });
        }
        await abandonPlayer(admin, session_id, user.id, "left");
        return jsonResponse({ ok: true });
      }

      // Heartbeat + pacer: safe to call as often as you like. It only acts when
      // something is actually due, and only one caller's change takes effect.
      // Spectators call it too (they have no seat, so only the pacing runs).
      case "advance": {
        const result = await runAdvance(admin, session_id, user.id);
        return jsonResponse({ ...result, server_now_ms: Date.now() });
      }

      // ---------------------------------------------------------------
      // Answers
      // ---------------------------------------------------------------
      case "submit_answer": {
        const { puzzle_id, answer_text } = body;
        if (!puzzle_id || typeof answer_text !== "string" || !answer_text.trim()) {
          return jsonResponse({ error: "puzzle_id and answer_text are required" }, 400);
        }
        if (!me || me.abandoned_at) return jsonResponse({ error: "You're not a player in this game" }, 403);

        const isMainRound = session.status === "live";
        const isFinalRound = session.status === "final_live";
        if (!isMainRound && !isFinalRound) return jsonResponse({ error: "This puzzle isn't accepting answers right now" }, 409);

        if (isFinalRound) {
          if (puzzle_id !== session.final_puzzle_id) return jsonResponse({ error: "That's not the current puzzle" }, 400);
          if (user.id !== session.final_player_id) return jsonResponse({ error: "Only the finalist can answer this one" }, 403);
        }

        const { data: puzzle } = await admin.from("rebus_session_puzzles").select("*").eq("id", puzzle_id).eq("session_id", session_id).single();
        if (!puzzle) return jsonResponse({ error: "Puzzle not found" }, 404);

        if (isMainRound) {
          const puzzles = await mainPuzzles(admin, session_id);
          if (puzzles[session.current_puzzle_index]?.id !== puzzle_id) return jsonResponse({ error: "That's not the current puzzle" }, 400);
        }

        // The server's own clock decides how long an answer took.
        const startedMs = session.puzzle_started_at ? Date.parse(session.puzzle_started_at) : Date.now();
        const limitMs = puzzle.time_limit_seconds * 1000;
        if (Date.now() > startedMs + limitMs + ANSWER_GRACE_MS) return jsonResponse({ error: "Time's up for this puzzle" }, 409);
        const responseMs = Math.min(limitMs, Math.max(0, Date.now() - startedMs));

        const { data: existing } = await admin
          .from("rebus_answers")
          .select("id")
          .eq("session_id", session_id)
          .eq("puzzle_id", puzzle_id)
          .eq("user_id", user.id)
          .maybeSingle();
        if (existing) return jsonResponse({ error: "You already answered this puzzle" }, 409);

        const accepted = [puzzle.answer_text, ...((puzzle.accepted_answers as string[]) ?? [])];
        const isCorrect = typedAnswerMatches(answer_text, accepted);
        const pointsAwarded = isCorrect ? puzzle.points + REBUS_SPEED_BONUS : session.mode === "hard" ? -resolveWrongPenalty(puzzle) : 0;

        const { error: insertError } = await admin.from("rebus_answers").insert({
          session_id,
          puzzle_id,
          user_id: user.id,
          answer_text: answer_text.trim(),
          is_correct: isCorrect,
          points_awarded: pointsAwarded,
          response_ms: responseMs,
        });
        if (insertError) {
          // The unique key means a second tap that raced the first one lands here.
          if (insertError.code === "23505") return jsonResponse({ error: "You already answered this puzzle" }, 409);
          console.error("rebus answer insert failed", insertError);
          return jsonResponse({ error: "Could not save your answer" }, 500);
        }

        return jsonResponse({ is_correct: isCorrect, points_awarded: pointsAwarded });
      }

      case "submit_sprint_answer": {
        const { answer_text } = body;
        if (typeof answer_text !== "string" || !answer_text.trim()) return jsonResponse({ error: "answer_text is required" }, 400);
        if (!me || me.abandoned_at) return jsonResponse({ error: "You're not a player in this game" }, 403);

        let slot: 1 | 2;
        if (session.status === "sprint_p1" && user.id === session.sprint_player1_id) slot = 1;
        else if (session.status === "sprint_p2" && user.id === session.sprint_player2_id) slot = 2;
        else return jsonResponse({ error: "It's not your turn to sprint right now" }, 409);

        const deadline = slot === 1 ? session.sprint_p1_deadline : session.sprint_p2_deadline;
        if (deadline && Date.now() > Date.parse(deadline) + SPRINT_GRACE_MS) return jsonResponse({ error: "Time's up!" }, 409);

        const currentIndex = slot === 1 ? session.sprint_p1_index : session.sprint_p2_index;
        const { data: puzzle } = await admin
          .from("rebus_session_sprint_puzzles")
          .select("*")
          .eq("session_id", session_id)
          .eq("order_index", currentIndex)
          .maybeSingle();
        if (!puzzle) return jsonResponse({ done: true, message: "You've cleared the whole pool — nice work!" });

        const accepted = [puzzle.answer_text, ...((puzzle.accepted_answers as string[]) ?? [])];
        const isCorrect = typedAnswerMatches(answer_text, accepted);
        const pointsAwarded = isCorrect ? REBUS_SPRINT_POINTS : 0;

        // One answer per puzzle position: a double-tap can't count twice.
        const { error: sprintInsertError } = await admin.from("rebus_sprint_answers").insert({
          session_id,
          user_id: user.id,
          player_slot: slot,
          puzzle_index: currentIndex,
          answer_text: answer_text.trim(),
          is_correct: isCorrect,
          points_awarded: pointsAwarded,
        });
        if (sprintInsertError) {
          if (sprintInsertError.code === "23505") return jsonResponse({ error: "That one was already answered" }, 409);
          console.error("rebus sprint answer insert failed", sprintInsertError);
          return jsonResponse({ error: "Could not save your answer" }, 500);
        }

        const pointsField = slot === 1 ? "sprint_p1_points" : "sprint_p2_points";
        const indexField = slot === 1 ? "sprint_p1_index" : "sprint_p2_index";
        const newPoints = (slot === 1 ? session.sprint_p1_points : session.sprint_p2_points) + pointsAwarded;
        const newIndex = currentIndex + 1;
        await admin.from("rebus_sessions").update({ [pointsField]: newPoints, [indexField]: newIndex }).eq("id", session_id);
        await broadcast(admin, session_id, "sprint_progress", { player_slot: slot, points: newPoints, attempted: newIndex });

        const { data: nextPuzzle } = await admin
          .from("rebus_session_sprint_puzzles")
          .select("display_text")
          .eq("session_id", session_id)
          .eq("order_index", newIndex)
          .maybeSingle();
        return jsonResponse({
          is_correct: isCorrect,
          points_awarded: pointsAwarded,
          total_points: newPoints,
          next_puzzle: nextPuzzle ? { display_text: nextPuzzle.display_text } : null,
        });
      }

      default:
        return jsonResponse({ error: `Unknown action: ${action}` }, 400);
    }
  } catch (err) {
    console.error("rebus-play crashed", err);
    return jsonResponse({ error: "Unexpected server error" }, 500);
  }
});

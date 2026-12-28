// wheel-play
// Wheel of Fortune with no human host. Any member starts a game (Solo or Teams),
// players tag themselves ready, a 3-second countdown runs, and the SERVER runs
// everything after that: round pacing (a 5-second pause between rounds), the
// Do-or-Die tiebreaker, and the Bonus Round. A player's browser only says "this
// may be due"; the server checks its own stored deadlines and the first valid
// call wins. Grading and the wheel's RNG also happen here, using the
// service-role client: the real phrase text never reaches a browser before its
// letters are revealed.
//
// Room kit (13 Dec 2026): table pot (set_pot; buy-in held on Ready; paid by FINAL standings after the Bonus Round, ties
// share; Solo can pay Winner takes all or Top 3 split, Teams always pay the winning team equally), play_again, and the
// hall-of-fame record written when a game is played to the end. Walkover, cancel, idle and Mod close refund everyone.
// The pot never pays XP.
//
// Turn-phase state machine, per round (see 0017_wheel_of_fortune.sql for
// the column shapes):
//   buzz_open            -> anyone eligible can buzz; winner becomes active_user_id
//   awaiting_action      -> active player chooses: spin / buy_vowel / start_solve_attempt
//                           (shown as a countdown; WHEEL_DECISION_SAFETY_NET_MS,
//                           after which the turn passes)
//   awaiting_consonant   -> a wedge was just landed on; active player must call_consonant
//   awaiting_mystery_choice -> landed on Mystery; active player picks take vs. risk
//   awaiting_solve_guess -> active player declared a solve attempt; 15s to submit_solve
//
// A wrong consonant guess, a wrong solve, Bankrupt, a timed-out turn or Lose a
// Turn all end the active player's turn via resolveTurnEnd: they're added to
// locked_out_user_ids and the buzzer reopens for everyone else. ANY correct
// consonant guess clears locked_out_user_ids entirely. If that would lock out
// every remaining eligible player, the round auto-reveals instead.
//
// Team mode layers a second level on top: control is held by a TEAM
// (active_team_id), and WITHIN a team teammates act one at a time in line
// order. round_scores and the persisted total bank to the TEAM.
//
// Leaving mid-game (pressed Leave, or no heartbeat for 2 minutes) is
// "abandoning": no rejoining, no rewards. Their turns are skipped (Teams: their
// team carries on with the teammates who are left). If fewer than 2 players
// (Teams: 2 teams) remain, the game ends as a walkover.

import {
  jsonResponse,
  handleOptions,
  getAdminClient,
  requireMember,
  claimSessionLock,
  releaseSessionLock,
  claimMemberSlot,
  releaseMemberSlot,
  spinWheel,
  maskWheelPhrase,
  countWheelLetterOccurrences,
  isWheelPhraseFullyRevealed,
  wheelPhraseMatches,
  pickWheelCategoryAndPhrase,
  pickRandomWheelCategories,
  WHEEL_VOWELS,
  WHEEL_CONSONANTS,
  WHEEL_VOWEL_COST,
  WHEEL_MYSTERY_FACE_VALUE,
  WHEEL_MYSTERY_BONUS_VALUE,
  WHEEL_MYSTERY_RISK_WIN_CHANCE,
  WHEEL_MIN_PLAYERS,
  WHEEL_MAX_PLAYERS,
  WHEEL_MIN_TEAMS,
  WHEEL_MAX_TEAMS,
  WHEEL_MIN_TEAM_SIZE,
  WHEEL_MAX_TEAM_SIZE,
  WHEEL_MAIN_ROUNDS,
  WHEEL_BUZZ_WINDOW_MS,
  WHEEL_ACTION_WINDOW_MS,
  WHEEL_SOLVE_WINDOW_MS,
  WHEEL_BONUS_SOLVE_WINDOW_MS,
  WHEEL_DECISION_SAFETY_NET_MS,
  WHEEL_SOLVE_BONUS,
  WHEEL_SOLVE_BONUS_NO_POINTS,
  WHEEL_BONUS_GIVEN_LETTERS,
  WHEEL_BONUS_PRIZE_POOL,
  WHEEL_MAX_TIEBREAKER_ATTEMPTS,
  type WheelWedge,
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
type SessionCtx = {
  status: string;
  game_mode: string;
  tiebreak_eligible_user_ids: string[];
  tiebreak_eligible_team_ids: string[];
};

// ---- Rules of the game (agreed 2 Dec 2026) ---------------------------------
const COUNTDOWN_MS = 3_000;        // after everyone is ready
const ROUND_DELAY_MS = 5_000;      // pause after a round ends, before the next step
const BONUS_CHOICE_MS = 30_000;    // the Bonus Round player's time to pick a category / letters
const DEADLINE_GRACE_MS = 500;     // latency allowance before a timer counts as expired
const SPIN_REVEAL_MS = 4_100;      // screens show the wheel landing on Bankrupt / Lose a Turn this long (useWheelSpinHold.ts)
const DROP_GRACE_MS = 2 * 60_000;  // a dropped connection counts as leaving after this
const LOBBY_IDLE_MS = 10 * 60_000;
const GAME_IDLE_MS = 5 * 60_000;
const MIN_TEAMS_TO_CONTINUE = 2;   // fewer teams left than this = walkover

const iso = (ms: number) => new Date(ms).toISOString();
const stamp = () => ({ last_activity_at: iso(Date.now()) });

async function broadcast(admin: Admin, sessionId: string, event: string, payload: unknown) {
  const channel = admin.channel(`wheel-session-${sessionId}`);
  await channel.send({ type: "broadcast", event, payload });
}

async function getActiveRound(admin: Admin, sessionId: string) {
  const { data } = await admin
    .from("wheel_rounds")
    .select("*")
    .eq("session_id", sessionId)
    .eq("status", "active")
    .order("round_index", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data;
}

async function getRoundSecret(admin: Admin, roundId: string): Promise<string> {
  const { data } = await admin.from("wheel_round_secrets").select("phrase_text").eq("round_id", roundId).single();
  return data?.phrase_text ?? "";
}


// --- Who is still in the game -------------------------------------------------
// Players who left (abandoned_at set) stay on the roster so scores and seats don't
// shift, but they are never eligible to buzz, hold a turn or represent a team.

type Teammate = { user_id: string; line_position: number | null; abandoned_at: string | null };

/** The teammate who represents the team: the one at `index` in line order, or the next one still in the game (wrapping). */
function pickRep(members: Teammate[], index: number): { user_id: string; index: number } | null {
  const sorted = [...members].sort((a, b) => (a.line_position ?? 0) - (b.line_position ?? 0));
  const n = sorted.length;
  for (let k = 0; k < n; k++) {
    const i = (((index + k) % n) + n) % n;
    if (!sorted[i].abandoned_at) return { user_id: sorted[i].user_id, index: i };
  }
  return null;
}

async function liveUserIdsInOrder(admin: Admin, sessionId: string): Promise<string[]> {
  const { data } = await admin
    .from("wheel_participants")
    .select("user_id")
    .eq("session_id", sessionId)
    .is("abandoned_at", null)
    .order("seat_order", { ascending: true });
  return (data ?? []).map((p) => p.user_id as string);
}

/** Teams that still have at least one player in the game, in seat order. */
async function liveTeamIdsInOrder(admin: Admin, sessionId: string): Promise<string[]> {
  const { data: teams } = await admin.from("wheel_teams").select("id").eq("session_id", sessionId).order("seat_order", { ascending: true });
  const { data: live } = await admin.from("wheel_participants").select("team_id").eq("session_id", sessionId).is("abandoned_at", null);
  const withPlayers = new Set((live ?? []).map((p) => p.team_id as string | null));
  return (teams ?? []).map((t) => t.id as string).filter((id) => withPlayers.has(id));
}

// --- Solo-mode eligibility/rotation ---

async function eligibleUserIds(admin: Admin, sessionId: string, session: SessionCtx): Promise<string[]> {
  const live = await liveUserIdsInOrder(admin, sessionId);
  if (session.status === "tiebreaker") {
    const tied = new Set(session.tiebreak_eligible_user_ids);
    return live.filter((id) => tied.has(id));
  }
  return live;
}

/** The next eligible seat after `currentUserId`, in seat_order, wrapping around. Used for post-opening rotation — no buzzing involved. */
async function getNextEligibleUserId(admin: Admin, sessionId: string, currentUserId: string, session: SessionCtx): Promise<string | null> {
  const ordered = await eligibleUserIds(admin, sessionId, session);
  if (ordered.length === 0) return null;
  const { data: all } = await admin.from("wheel_participants").select("user_id").eq("session_id", sessionId).order("seat_order", { ascending: true });
  // Walk the full seating (so someone who just left still has a place in it) and take the next eligible seat.
  const seating = (all ?? []).map((p) => p.user_id as string);
  const start = seating.indexOf(currentUserId);
  if (start === -1) return ordered[0];
  const eligibleSet = new Set(ordered);
  for (let k = 1; k <= seating.length; k++) {
    const id = seating[(start + k) % seating.length];
    if (eligibleSet.has(id)) return id;
  }
  return ordered[0];
}

// --- Team-mode eligibility/rotation ---

async function eligibleTeamIds(admin: Admin, sessionId: string, session: SessionCtx): Promise<string[]> {
  const live = await liveTeamIdsInOrder(admin, sessionId);
  if (session.status === "tiebreaker") {
    const tied = new Set(session.tiebreak_eligible_team_ids);
    return live.filter((id) => tied.has(id));
  }
  return live;
}

/** The next eligible team after `currentTeamId`, in seat_order, wrapping around. Team-mode analog of getNextEligibleUserId. */
async function getNextEligibleTeamId(admin: Admin, sessionId: string, currentTeamId: string, session: SessionCtx): Promise<string | null> {
  const ordered = await eligibleTeamIds(admin, sessionId, session);
  if (ordered.length === 0) return null;
  const { data: teams } = await admin.from("wheel_teams").select("id").eq("session_id", sessionId).order("seat_order", { ascending: true });
  const seating = (teams ?? []).map((t) => t.id as string);
  const start = seating.indexOf(currentTeamId);
  if (start === -1) return ordered[0];
  const eligibleSet = new Set(ordered);
  for (let k = 1; k <= seating.length; k++) {
    const id = seating[(start + k) % seating.length];
    if (eligibleSet.has(id)) return id;
  }
  return ordered[0];
}

async function teamMembers(admin: Admin, teamId: string): Promise<Teammate[]> {
  const { data } = await admin.from("wheel_participants").select("user_id, line_position, abandoned_at").eq("team_id", teamId).order("line_position", { ascending: true });
  return (data as Teammate[]) ?? [];
}

/** Which user currently represents a team — the next player in line who is still in the game. Does NOT advance anything. */
async function getTeamRepUserId(admin: Admin, teamId: string): Promise<string | null> {
  const { data: team } = await admin.from("wheel_teams").select("current_rep_index").eq("id", teamId).single();
  if (!team) return null;
  return pickRep(await teamMembers(admin, teamId), team.current_rep_index)?.user_id ?? null;
}

/** Moves a team's line on to the next teammate still in the game (wrapping), persists it, and returns the NEW rep's user_id. Called after every fully-resolved action a team takes, hit or miss alike. */
async function advanceTeamRepAndGetNext(admin: Admin, teamId: string): Promise<string | null> {
  const members = await teamMembers(admin, teamId);
  if (members.length === 0) return null;
  const { data: team } = await admin.from("wheel_teams").select("current_rep_index").eq("id", teamId).single();
  const next = pickRep(members, (team?.current_rep_index ?? 0) + 1);
  if (!next) return null;
  await admin.from("wheel_teams").update({ current_rep_index: next.index }).eq("id", teamId);
  return next.user_id;
}

function scoreKeyFor(session: SessionCtx, round: any, userId: string): string {
  return session.game_mode === "team" && round.active_team_id ? round.active_team_id : userId;
}

/**
 * Ends the active player's/team's turn. Two different modes, depending on
 * whether this round's opening buzz-off has already been won:
 *   - Not yet opened: this WAS the opening guess and it missed — add the
 *     acting individual (solo) or their team (team mode) to the lockout
 *     list and reopen the buzzer for everyone/every-team still eligible,
 *     or reveal the phrase if that would lock out everyone.
 *   - Already opened: the buzzer is done for this round. Control passes
 *     straight to the next seat/team (wrapping), who can spin immediately
 *     — no buzzing, no lockouts, exactly like the real show's seat
 *     rotation. In team mode, the just-ended team's current_rep_index
 *     also advances here (their representative's action is complete),
 *     and the NEXT team's already-queued representative is who acts.
 */
async function resolveTurnEnd(
  admin: Admin,
  sessionId: string,
  round: any,
  endingUserId: string,
  session: SessionCtx,
  revealMs = 0 // extra turn or buzzer time while screens are still showing the wheel
): Promise<{ revealed: boolean; phrase_text?: string }> {
  const isTeamMode = session.game_mode === "team" && round.active_team_id;

  if (isTeamMode) {
    const endingTeamId = round.active_team_id as string;
    await advanceTeamRepAndGetNext(admin, endingTeamId); // this team's line advances regardless of the outcome

    if (round.is_opened) {
      const nextTeamId = await getNextEligibleTeamId(admin, sessionId, endingTeamId, session);
      if (!nextTeamId) {
        const phraseText = await getRoundSecret(admin, round.id);
        await admin
          .from("wheel_rounds")
          .update({ status: "revealed", ended_at: new Date().toISOString(), active_user_id: null, active_team_id: null, turn_phase: "buzz_open" })
          .eq("id", round.id);
        await broadcast(admin, sessionId, "round_ended", { round_index: round.round_index, solved: false, revealed_phrase: phraseText });
        return { revealed: true, phrase_text: phraseText };
      }
      const nextUserId = await getTeamRepUserId(admin, nextTeamId);
      await admin
        .from("wheel_rounds")
        .update({
          active_team_id: nextTeamId,
          active_user_id: nextUserId,
          turn_phase: "awaiting_action",
          turn_deadline: new Date(Date.now() + WHEEL_DECISION_SAFETY_NET_MS + revealMs).toISOString(),
          pending_wedge: null,
          free_play_active: false,
          locked_out_team_ids: [],
        })
        .eq("id", round.id);
      await broadcast(admin, sessionId, "turn_passed", { from_user_id: endingUserId, to_user_id: nextUserId });
      return { revealed: false };
    }

    const eligible = await eligibleTeamIds(admin, sessionId, session);
    const newLockedOut = Array.from(new Set([...round.locked_out_team_ids, endingTeamId]));

    if (eligible.every((id) => newLockedOut.includes(id))) {
      const phraseText = await getRoundSecret(admin, round.id);
      await admin
        .from("wheel_rounds")
        .update({ status: "revealed", ended_at: new Date().toISOString(), active_user_id: null, active_team_id: null, turn_phase: "buzz_open", locked_out_team_ids: newLockedOut })
        .eq("id", round.id);
      await broadcast(admin, sessionId, "round_ended", { round_index: round.round_index, solved: false, revealed_phrase: phraseText });
      return { revealed: true, phrase_text: phraseText };
    }

    const deadline = new Date(Date.now() + WHEEL_BUZZ_WINDOW_MS + revealMs).toISOString();
    await admin
      .from("wheel_rounds")
      .update({
        active_user_id: null,
        active_team_id: null,
        turn_phase: "buzz_open",
        turn_deadline: deadline,
        locked_out_team_ids: newLockedOut,
        pending_wedge: null,
        free_play_active: false,
      })
      .eq("id", round.id);
    await broadcast(admin, sessionId, "turn_ended", { ending_user_id: endingUserId, locked_out_team_ids: newLockedOut, buzz_deadline_ms: new Date(deadline).getTime() });
    return { revealed: false };
  }

  // --- Solo mode (unchanged) ---
  if (round.is_opened) {
    const nextUserId = await getNextEligibleUserId(admin, sessionId, endingUserId, session);
    if (!nextUserId) {
      const phraseText = await getRoundSecret(admin, round.id);
      await admin
        .from("wheel_rounds")
        .update({ status: "revealed", ended_at: new Date().toISOString(), active_user_id: null, turn_phase: "buzz_open" })
        .eq("id", round.id);
      await broadcast(admin, sessionId, "round_ended", { round_index: round.round_index, solved: false, revealed_phrase: phraseText });
      return { revealed: true, phrase_text: phraseText };
    }

    await admin
      .from("wheel_rounds")
      .update({
        active_user_id: nextUserId,
        turn_phase: "awaiting_action",
        turn_deadline: new Date(Date.now() + WHEEL_DECISION_SAFETY_NET_MS + revealMs).toISOString(),
        pending_wedge: null,
        free_play_active: false,
        locked_out_user_ids: [],
      })
      .eq("id", round.id);
    await broadcast(admin, sessionId, "turn_passed", { from_user_id: endingUserId, to_user_id: nextUserId });
    return { revealed: false };
  }

  const eligible = await eligibleUserIds(admin, sessionId, session);
  const newLockedOut = Array.from(new Set([...round.locked_out_user_ids, endingUserId]));

  if (eligible.every((id) => newLockedOut.includes(id))) {
    const phraseText = await getRoundSecret(admin, round.id);
    await admin
      .from("wheel_rounds")
      .update({ status: "revealed", ended_at: new Date().toISOString(), active_user_id: null, turn_phase: "buzz_open", locked_out_user_ids: newLockedOut })
      .eq("id", round.id);
    await broadcast(admin, sessionId, "round_ended", { round_index: round.round_index, solved: false, revealed_phrase: phraseText });
    return { revealed: true, phrase_text: phraseText };
  }

  const deadline = new Date(Date.now() + WHEEL_BUZZ_WINDOW_MS + revealMs).toISOString();
  await admin
    .from("wheel_rounds")
    .update({
      active_user_id: null,
      turn_phase: "buzz_open",
      turn_deadline: deadline,
      locked_out_user_ids: newLockedOut,
      pending_wedge: null,
      free_play_active: false,
    })
    .eq("id", round.id);
  await broadcast(admin, sessionId, "turn_ended", { ending_user_id: endingUserId, locked_out_user_ids: newLockedOut, buzz_deadline_ms: new Date(deadline).getTime() });
  return { revealed: false };
}

/**
 * Resolves a hit (or a Free-Play-protected miss) that keeps control with
 * the same team/player, transitioning back to awaiting_action. In solo
 * mode the same individual continues; in team mode control stays with the
 * same TEAM but advances to that team's next representative — see the
 * file header for why.
 */
async function continueControl(admin: Admin, round: any, session: SessionCtx): Promise<string> {
  if (session.game_mode === "team" && round.active_team_id) {
    const next = await advanceTeamRepAndGetNext(admin, round.active_team_id);
    return next ?? round.active_user_id;
  }
  return round.active_user_id;
}

/** Add the solve bonus, bank round_scores[scoreKey] into the team's or player's persisted total, mark the round solved, and broadcast the reveal. */
async function resolveSolve(admin: Admin, sessionId: string, round: any, solverId: string, session: SessionCtx) {
  const phraseText = await getRoundSecret(admin, round.id);
  const roundScores = (round.round_scores ?? {}) as Record<string, number>;
  const scoreKey = scoreKeyFor(session, round, solverId);
  const earned = roundScores[scoreKey] ?? 0;
  const wonPoints = earned + (earned > 0 ? WHEEL_SOLVE_BONUS : WHEEL_SOLVE_BONUS_NO_POINTS);

  await admin
    .from("wheel_rounds")
    .update({ status: "solved", round_scores: { ...roundScores, [scoreKey]: wonPoints }, solved_by_user_id: solverId, ended_at: new Date().toISOString(), active_user_id: null, active_team_id: null })
    .eq("id", round.id);

  if (session.game_mode === "team" && round.active_team_id) {
    const { data: team } = await admin.from("wheel_teams").select("total_points").eq("id", round.active_team_id).single();
    await admin.from("wheel_teams").update({ total_points: (team?.total_points ?? 0) + wonPoints }).eq("id", round.active_team_id);
  } else {
    const { data: participant } = await admin.from("wheel_participants").select("total_points").eq("session_id", sessionId).eq("user_id", solverId).single();
    await admin.from("wheel_participants").update({ total_points: (participant?.total_points ?? 0) + wonPoints }).eq("session_id", sessionId).eq("user_id", solverId);
  }

  await broadcast(admin, sessionId, "round_ended", {
    round_index: round.round_index,
    solved: true,
    solved_by_user_id: solverId,
    points_won: wonPoints,
    revealed_phrase: phraseText,
  });
}


// ---------------------------------------------------------------------------
// Server-run game flow (no human host)
// ---------------------------------------------------------------------------

async function endSession(admin: Admin, sessionId: string, reason: string): Promise<void> {
  const { data: ended } = await admin
    .from("wheel_sessions")
    .update({ status: "ended", ended_at: iso(Date.now()), spectator_id: null, countdown_ends_at: null, end_reason: reason })
    .eq("id", sessionId)
    .neq("status", "ended")
    .select("id")
    .maybeSingle();
  await releaseSessionLock(admin, sessionId);
  if (!ended) return;
  await payGameRewards(admin, "wheel", sessionId); // pays only for a walkover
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

async function lobbyPlayers(admin: Admin, sessionId: string) {
  const { data } = await admin
    .from("wheel_participants")
    .select("user_id, ready, team_id, last_seen_at")
    .eq("session_id", sessionId)
    .is("abandoned_at", null);
  return data ?? [];
}

/** Is the lobby in a state where the countdown may run: everyone ready, and enough players (Solo) or enough full teams (Teams)? */
async function lobbyIsReady(admin: Admin, session: any): Promise<boolean> {
  const players = await lobbyPlayers(admin, session.id);
  if (players.length === 0 || !players.every((p) => p.ready)) return false;
  if (players.length < neededPlayers(session)) return false;
  if (session.game_mode === "team") {
    const sizes = new Map<string, number>();
    for (const p of players) {
      if (!p.team_id) return false;
      sizes.set(p.team_id, (sizes.get(p.team_id) ?? 0) + 1);
    }
    if (sizes.size < WHEEL_MIN_TEAMS) return false;
    return [...sizes.values()].every((n) => n >= WHEEL_MIN_TEAM_SIZE);
  }
  return players.length >= WHEEL_MIN_PLAYERS;
}

async function cancelCountdown(admin: Admin, sessionId: string) {
  const { data } = await admin
    .from("wheel_sessions")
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
    .from("wheel_sessions")
    .update({ status: "starting", countdown_ends_at: iso(endsAt), ...stamp() })
    .eq("id", session.id)
    .eq("status", "lobby")
    .select("id")
    .maybeSingle();
  if (data) await broadcast(admin, session.id, "countdown_started", { ends_at_ms: endsAt });
}

/** Takes someone out of a lobby: their seat, their member slot, and (Teams) tidies the team they were on. */
async function removeFromLobby(admin: Admin, sessionId: string, userId: string) {
  const { data: mine } = await admin.from("wheel_participants").select("team_id").eq("session_id", sessionId).eq("user_id", userId).maybeSingle();
  await releaseStake(admin, sessionId, userId); // a buy-in goes back when someone leaves the lobby
  await admin.from("wheel_participants").delete().eq("session_id", sessionId).eq("user_id", userId);
  await releaseMemberSlot(admin, { userId, sessionId, slotKind: "active" });
  if (!mine?.team_id) return;
  const { data: teammates } = await admin
    .from("wheel_participants")
    .select("user_id, line_position")
    .eq("team_id", mine.team_id)
    .order("line_position", { ascending: true });
  if (!teammates || teammates.length === 0) {
    await admin.from("wheel_teams").delete().eq("id", mine.team_id);
  } else {
    await Promise.all(
      teammates.map((p, i) =>
        p.line_position === i ? null : admin.from("wheel_participants").update({ line_position: i }).eq("team_id", mine.team_id).eq("user_id", p.user_id)
      )
    );
  }
}

/** After someone leaves a lobby: close it if empty, stop a running countdown, or start one if everyone left is ready. */
async function afterLobbyLeave(admin: Admin, sessionId: string) {
  const { data: s } = await admin.from("wheel_sessions").select("*").eq("id", sessionId).maybeSingle();
  if (!s || s.status === "ended") return;
  const left = await lobbyPlayers(admin, sessionId);
  if (left.length === 0 && s.game_mode === "solo") {
    await endSession(admin, sessionId, "cancelled");
    return;
  }
  if (s.status === "starting") await cancelCountdown(admin, sessionId);
  else if (s.status === "lobby") await maybeStartCountdown(admin, s);
}

// --- Room kit: the table pot and the hall-of-fame record --------------------

/** Players needed before the countdown may start: the game's minimum, or more when a pot is on the table. */
function neededPlayers(session: any): number {
  const base = session.game_mode === "team" ? WHEEL_MIN_TEAMS * WHEEL_MIN_TEAM_SIZE : WHEEL_MIN_PLAYERS;
  if ((session.pot_buyin ?? 0) <= 0) return base;
  return Math.max(base, session.pot_payout === "top3" && session.game_mode !== "team" ? TOP3_MIN_PLAYERS : POT_MIN_PLAYERS);
}

/** Final standings of the players who stayed to the end. In Teams everyone on a team carries the team's total. */
async function finalBoard(admin: Admin, sessionId: string, isTeam: boolean): Promise<{ user_id: string; score: number }[]> {
  const { data: ps } = await admin
    .from("wheel_participants")
    .select("user_id, total_points, team_id")
    .eq("session_id", sessionId)
    .is("abandoned_at", null);
  const stayers = ps ?? [];
  if (!isTeam) return stayers.map((p) => ({ user_id: p.user_id as string, score: p.total_points as number }));
  const { data: teams } = await admin.from("wheel_teams").select("id, total_points").eq("session_id", sessionId);
  const totals = new Map((teams ?? []).map((t) => [t.id as string, t.total_points as number]));
  return stayers.map((p) => ({ user_id: p.user_id as string, score: p.team_id ? totals.get(p.team_id as string) ?? 0 : 0 }));
}

/** Pays out or refunds the table pot (safe to repeat). Only a game played to the end pays; anything else refunds everyone. */
async function finalizePot(admin: Admin, sessionId: string) {
  const { data: s } = await admin.from("wheel_sessions").select("*").eq("id", sessionId).maybeSingle();
  if (!s || (s.pot_buyin ?? 0) <= 0) return;
  const isTeam = s.game_mode === "team";
  const board = s.end_reason === "finished" ? await finalBoard(admin, sessionId, isTeam) : null;
  await settleOrRefund(admin, sessionId, (isTeam ? "winner" : s.pot_payout ?? "winner") as PotPayout, board);
}

/** Everything that follows a game's end: the hall-of-fame record, the pot, and the chat. */
async function finalizeRoom(admin: Admin, sessionId: string) {
  try {
    const { data: s } = await admin.from("wheel_sessions").select("*").eq("id", sessionId).maybeSingle();
    if (!s) return;
    const completed = s.end_reason === "finished";
    if (completed) {
      const board = await finalBoard(admin, sessionId, s.game_mode === "team");
      const top = Math.max(0, ...board.map((e) => e.score));
      if (board.length >= 2 && top > 0) {
        // Competition ranking: ties share a rank, the next rank skips.
        const ranked = board.map((e) => ({ ...e, rank: 1 + board.filter((o) => o.score > e.score).length }));
        await admin.from("game_results").upsert(
          ranked.map((e) => ({ session_id: sessionId, game: "wheel", user_id: e.user_id, rank: e.rank, is_winner: e.score === top, score: e.score, players: board.length })),
          { onConflict: "session_id,user_id", ignoreDuplicates: true }
        );
      }
    }
    await finalizePot(admin, sessionId);
    if (!completed) await admin.from("room_messages").delete().eq("game", "wheel").eq("session_id", sessionId);
  } catch (err) {
    console.error("wheel finalizeRoom failed", err);
  }
}

// --- Rounds ------------------------------------------------------------------

/** Creates the next round row + its secret phrase, and points the session at it. The (session, round_index) uniqueness means only one caller can create a given round. */
async function startRound(
  admin: Admin,
  sessionId: string,
  roundIndex: number,
  isTiebreaker: boolean,
  usedCategoryIds: string[],
  usedPhraseIds: string[]
): Promise<"started" | "exists" | "no_content" | "error"> {
  const picked = await pickWheelCategoryAndPhrase(admin, usedCategoryIds, usedPhraseIds);
  if (!picked) return "no_content";

  const deadline = iso(Date.now() + WHEEL_BUZZ_WINDOW_MS);
  const { data: round, error: roundError } = await admin
    .from("wheel_rounds")
    .insert({
      session_id: sessionId,
      round_index: roundIndex,
      is_tiebreaker: isTiebreaker,
      category_id: picked.category.id,
      category_name: picked.category.name,
      phrase_length: picked.phrase.phrase.length,
      status: "active",
      turn_phase: "buzz_open",
      turn_deadline: deadline,
    })
    .select()
    .single();
  if (roundError || !round) return roundError?.code === "23505" ? "exists" : "error";

  await admin.from("wheel_round_secrets").insert({ round_id: round.id, phrase_text: picked.phrase.phrase });
  await admin
    .from("wheel_sessions")
    .update({
      current_round_index: roundIndex,
      used_category_ids: [...usedCategoryIds, picked.category.id],
      used_phrase_ids: [...usedPhraseIds, picked.phrase.id],
      ...stamp(),
    })
    .eq("id", sessionId);

  await broadcast(admin, sessionId, "round_started", {
    round_index: roundIndex,
    is_tiebreaker: isTiebreaker,
    category_name: picked.category.name,
    masked_phrase: maskWheelPhrase(picked.phrase.phrase, []),
    buzz_deadline_ms: new Date(deadline).getTime(),
  });
  return "started";
}

/** Reveals the phrase of a round nobody solved. Only the first caller wins. */
async function revealRound(admin: Admin, sessionId: string, round: any): Promise<boolean> {
  const { data: claimed } = await admin
    .from("wheel_rounds")
    .update({ status: "revealed", ended_at: iso(Date.now()), active_user_id: null, active_team_id: null, turn_phase: "buzz_open" })
    .eq("id", round.id)
    .eq("status", "active")
    .select("id")
    .maybeSingle();
  if (!claimed) return false;
  const phraseText = await getRoundSecret(admin, round.id);
  await broadcast(admin, sessionId, "round_ended", { round_index: round.round_index, solved: false, revealed_phrase: phraseText });
  return true;
}

/** Seats are packed to 0..n-1 in join order before the game starts (people may have left the lobby). Temporary numbers first so the uniqueness never clashes. */
async function compactSeats(admin: Admin, sessionId: string) {
  const { data: players } = await admin.from("wheel_participants").select("user_id").eq("session_id", sessionId).order("seat_order", { ascending: true });
  const ids = (players ?? []).map((p) => p.user_id as string);
  for (let i = 0; i < ids.length; i++) await admin.from("wheel_participants").update({ seat_order: 100 + i }).eq("session_id", sessionId).eq("user_id", ids[i]);
  for (let i = 0; i < ids.length; i++) await admin.from("wheel_participants").update({ seat_order: i }).eq("session_id", sessionId).eq("user_id", ids[i]);

  const { data: teams } = await admin.from("wheel_teams").select("id").eq("session_id", sessionId).order("seat_order", { ascending: true });
  const teamIds = (teams ?? []).map((t) => t.id as string);
  for (let i = 0; i < teamIds.length; i++) await admin.from("wheel_teams").update({ seat_order: 100 + i }).eq("id", teamIds[i]);
  for (let i = 0; i < teamIds.length; i++) await admin.from("wheel_teams").update({ seat_order: i }).eq("id", teamIds[i]);
}

/** Countdown finished: deal the first round. Only the first caller to flip 'starting' -> 'live' deals. */
async function dealGame(admin: Admin, session: any) {
  const startedAt = Date.now();
  const { data: won } = await admin
    .from("wheel_sessions")
    .update({ status: "live", started_at: iso(startedAt), countdown_ends_at: null, ...stamp() })
    .eq("id", session.id)
    .eq("status", "starting")
    .select("id")
    .maybeSingle();
  if (!won) return;
  const sessionId = session.id as string;

  await compactSeats(admin, sessionId);
  await admin.from("wheel_participants").update({ last_seen_at: iso(startedAt) }).eq("session_id", sessionId);

  const result = await startRound(admin, sessionId, 0, false, [], []);
  if (result !== "started" && result !== "exists") {
    await endSession(admin, sessionId, "cancelled");
    return;
  }
  await broadcast(admin, sessionId, "lobby_update", { started: true });
  await broadcast(admin, sessionId, "game_started", { round_index: 0 });
}

// --- Bonus Round -------------------------------------------------------------

type Failure = { error: string; status: number };

/** Who plays the Bonus Round for a given winner: the player themselves (Solo), or that player's team's next player still in the game (Teams). null = nobody left to play it. */
async function bonusPlayerFor(admin: Admin, session: any, userId: string): Promise<{ userId: string; teamId: string | null } | null> {
  const { data: p } = await admin
    .from("wheel_participants")
    .select("team_id, abandoned_at")
    .eq("session_id", session.id)
    .eq("user_id", userId)
    .maybeSingle();
  if (session.game_mode === "team") {
    if (!p?.team_id) return null;
    const player = !p.abandoned_at ? userId : await getTeamRepUserId(admin, p.team_id);
    return player ? { userId: player, teamId: p.team_id } : null;
  }
  if (!p || p.abandoned_at) return null;
  return { userId, teamId: null };
}

async function startBonusRound(admin: Admin, session: any, winnerUserId: string): Promise<void> {
  const player = await bonusPlayerFor(admin, session, winnerUserId);
  if (!player) {
    await endSession(admin, session.id, "walkover");
    return;
  }
  const choices = await pickRandomWheelCategories(admin, 3);
  if (choices.length === 0) {
    await endSession(admin, session.id, "cancelled");
    return;
  }
  const deadline = iso(Date.now() + BONUS_CHOICE_MS);
  const { data: won } = await admin
    .from("wheel_sessions")
    .update({
      status: "bonus_category_choice",
      winner_user_id: player.userId,
      winner_team_id: player.teamId,
      bonus_category_choices: choices,
      bonus_deadline: deadline,
      ...stamp(),
    })
    .eq("id", session.id)
    .in("status", ["live", "tiebreaker"])
    .select("id")
    .maybeSingle();
  if (!won) return;
  await broadcast(admin, session.id, "bonus_setup", {
    winner_user_id: player.userId,
    winner_team_id: player.teamId,
    choices,
    deadline_ms: new Date(deadline).getTime(),
  });
}

async function chooseBonusCategory(admin: Admin, sessionId: string, categoryId: string): Promise<Failure | { ok: true; category_name: string; phrase_length: number }> {
  const { data: session } = await admin.from("wheel_sessions").select("*").eq("id", sessionId).single();
  if (!session) return { error: "Session not found", status: 404 };
  if (session.status !== "bonus_category_choice") return { error: "Not choosing a category right now", status: 409 };

  const choices = (session.bonus_category_choices ?? []) as { id: string; name: string }[];
  const picked = choices.find((c) => c.id === categoryId);
  if (!picked) return { error: "That's not one of your category choices", status: 400 };

  const { data: phrases } = await admin.from("wheel_phrases").select("id, phrase").eq("category_id", picked.id).is("archived_at", null);
  if (!phrases || phrases.length === 0) return { error: "That category has no phrases available", status: 400 };
  const phrase = phrases[Math.floor(Math.random() * phrases.length)];
  const prize = WHEEL_BONUS_PRIZE_POOL[Math.floor(Math.random() * WHEEL_BONUS_PRIZE_POOL.length)];

  const { data: claimed } = await admin
    .from("wheel_sessions")
    .update({
      status: "bonus_letter_choice",
      bonus_category_id: picked.id,
      bonus_category_name: picked.name,
      bonus_given_letters: WHEEL_BONUS_GIVEN_LETTERS,
      bonus_deadline: iso(Date.now() + BONUS_CHOICE_MS),
      ...stamp(),
    })
    .eq("id", sessionId)
    .eq("status", "bonus_category_choice")
    .select("id")
    .maybeSingle();
  if (!claimed) return { error: "Too late — the choice was already made", status: 409 };

  await admin.from("wheel_bonus_secrets").upsert({ session_id: sessionId, phrase_text: phrase.phrase, prize_points: prize }, { onConflict: "session_id" });
  await broadcast(admin, sessionId, "bonus_category_chosen", { category_name: picked.name, given_letters: WHEEL_BONUS_GIVEN_LETTERS, phrase_length: phrase.phrase.length });
  return { ok: true, category_name: picked.name, phrase_length: phrase.phrase.length };
}

async function chooseBonusLetters(
  admin: Admin,
  sessionId: string,
  consonants: string[],
  vowel: string
): Promise<Failure | { ok: true; masked_phrase: string; deadline_ms: number }> {
  const { data: session } = await admin.from("wheel_sessions").select("*").eq("id", sessionId).single();
  if (!session) return { error: "Session not found", status: 404 };
  if (session.status !== "bonus_letter_choice") return { error: "Not choosing letters right now", status: 409 };

  const upperConsonants = Array.from(new Set((consonants ?? []).map((c) => String(c).toUpperCase())));
  const upperVowel = String(vowel ?? "").toUpperCase();
  const given = new Set(session.bonus_given_letters as string[]);
  if (upperConsonants.length !== 3 || upperConsonants.some((c) => !WHEEL_CONSONANTS.includes(c) || given.has(c))) {
    return { error: "Pick exactly 3 consonants not already given", status: 400 };
  }
  if (!WHEEL_VOWELS.includes(upperVowel) || given.has(upperVowel)) return { error: "Pick 1 vowel not already given", status: 400 };

  const { data: secret } = await admin.from("wheel_bonus_secrets").select("phrase_text").eq("session_id", sessionId).single();
  const phraseText = secret?.phrase_text ?? "";
  const masked = maskWheelPhrase(phraseText, [...session.bonus_given_letters, ...upperConsonants, upperVowel]);
  const deadline = iso(Date.now() + WHEEL_BONUS_SOLVE_WINDOW_MS);

  const { data: claimed } = await admin
    .from("wheel_sessions")
    .update({ status: "bonus_solving", bonus_chosen_consonants: upperConsonants, bonus_chosen_vowel: upperVowel, bonus_deadline: deadline, ...stamp() })
    .eq("id", sessionId)
    .eq("status", "bonus_letter_choice")
    .select("id")
    .maybeSingle();
  if (!claimed) return { error: "Too late — the letters were already chosen", status: 409 };

  await broadcast(admin, sessionId, "bonus_board_revealed", { masked_phrase: masked, deadline_ms: new Date(deadline).getTime() });
  return { ok: true, masked_phrase: masked, deadline_ms: new Date(deadline).getTime() };
}

/** Ends the game after the Bonus Round. guess === null means time ran out. Only the first caller wins. */
async function finishBonus(admin: Admin, sessionId: string, guess: string | null): Promise<{ won: boolean; prize_points: number } | null> {
  const { data: session } = await admin.from("wheel_sessions").select("*").eq("id", sessionId).single();
  if (!session || session.status !== "bonus_solving") return null;
  const { data: secret } = await admin.from("wheel_bonus_secrets").select("phrase_text, prize_points").eq("session_id", sessionId).single();
  const phraseText = secret?.phrase_text ?? "";
  const won = guess !== null && wheelPhraseMatches(guess, phraseText);
  const prize = won ? secret?.prize_points ?? 0 : 0;

  const { data: claimed } = await admin
    .from("wheel_sessions")
    .update({
      status: "ended",
      ended_at: iso(Date.now()),
      bonus_won: won,
      bonus_points_awarded: prize,
      bonus_solved_phrase: phraseText,
      bonus_deadline: null,
      spectator_id: null,
      end_reason: "finished",
    })
    .eq("id", sessionId)
    .eq("status", "bonus_solving")
    .select("id")
    .maybeSingle();
  if (!claimed) return null;

  if (won) {
    if (session.winner_team_id) {
      const { data: team } = await admin.from("wheel_teams").select("total_points").eq("id", session.winner_team_id).single();
      await admin.from("wheel_teams").update({ total_points: (team?.total_points ?? 0) + prize }).eq("id", session.winner_team_id);
    } else {
      const { data: participant } = await admin.from("wheel_participants").select("total_points").eq("session_id", sessionId).eq("user_id", session.winner_user_id).single();
      await admin
        .from("wheel_participants")
        .update({ total_points: (participant?.total_points ?? 0) + prize })
        .eq("session_id", sessionId)
        .eq("user_id", session.winner_user_id);
    }
  }
  await releaseSessionLock(admin, sessionId);
  await payGameRewards(admin, "wheel", sessionId);
  await finalizeRoom(admin, sessionId);
  await broadcast(admin, sessionId, "bonus_resolved", { won, prize_points: prize, phrase: phraseText, timed_out: guess === null });
  return { won, prize_points: prize };
}

/** The Bonus Round player left and nobody on their side can take over: the game ends with the Bonus Round lost. */
async function forfeitBonus(admin: Admin, sessionId: string) {
  const { data: secret } = await admin.from("wheel_bonus_secrets").select("phrase_text").eq("session_id", sessionId).maybeSingle();
  const { data: claimed } = await admin
    .from("wheel_sessions")
    .update({
      status: "ended",
      ended_at: iso(Date.now()),
      bonus_won: false,
      bonus_points_awarded: 0,
      bonus_solved_phrase: secret?.phrase_text ?? null,
      bonus_deadline: null,
      spectator_id: null,
      end_reason: "finished",
    })
    .eq("id", sessionId)
    .in("status", ["bonus_category_choice", "bonus_letter_choice", "bonus_solving"])
    .select("id")
    .maybeSingle();
  await releaseSessionLock(admin, sessionId);
  if (!claimed) return;
  await payGameRewards(admin, "wheel", sessionId);
  await finalizeRoom(admin, sessionId);
  await broadcast(admin, sessionId, "bonus_resolved", { won: false, prize_points: 0, phrase: secret?.phrase_text ?? "", timed_out: false });
}

// --- Between rounds ----------------------------------------------------------

/** The pause after a round has ended is over: next round, tiebreaker, or Bonus Round. Safe to call from several browsers at once. */
async function nextStep(admin: Admin, session: any, round: any) {
  const sessionId = session.id as string;
  const isTeam = session.game_mode === "team";

  if (session.status === "tiebreaker") {
    if (round.status === "solved" && round.solved_by_user_id) {
      await startBonusRound(admin, session, round.solved_by_user_id);
      return;
    }
    // Nobody solved the tiebreaker — still tied. Try again, up to a cap, then pick at random.
    if (session.tiebreak_attempt >= WHEEL_MAX_TIEBREAKER_ATTEMPTS) {
      if (isTeam) {
        const eligible = await eligibleTeamIds(admin, sessionId, session);
        if (eligible.length === 0) return void (await endSession(admin, sessionId, "walkover"));
        const teamId = eligible[Math.floor(Math.random() * eligible.length)];
        const repId = await getTeamRepUserId(admin, teamId);
        if (!repId) return void (await endSession(admin, sessionId, "walkover"));
        await startBonusRound(admin, session, repId);
      } else {
        const eligible = await eligibleUserIds(admin, sessionId, session);
        if (eligible.length === 0) return void (await endSession(admin, sessionId, "walkover"));
        await startBonusRound(admin, session, eligible[Math.floor(Math.random() * eligible.length)]);
      }
      return;
    }
    const started = await startRound(admin, sessionId, round.round_index + 1, true, session.used_category_ids, session.used_phrase_ids);
    if (started === "started") {
      await admin.from("wheel_sessions").update({ tiebreak_attempt: session.tiebreak_attempt + 1 }).eq("id", sessionId);
    } else if (started !== "exists") {
      await endSession(admin, sessionId, "cancelled");
    }
    return;
  }

  // A normal main round just ended.
  if (session.current_round_index < WHEEL_MAIN_ROUNDS - 1) {
    const started = await startRound(admin, sessionId, session.current_round_index + 1, false, session.used_category_ids, session.used_phrase_ids);
    if (started !== "started" && started !== "exists") await endSession(admin, sessionId, "cancelled");
    return;
  }

  // That was the 5th and final main round — standings among the players still in the game.
  let standings: { key: string; points: number }[];
  if (isTeam) {
    const live = new Set(await liveTeamIdsInOrder(admin, sessionId));
    const { data: teams } = await admin.from("wheel_teams").select("id, total_points").eq("session_id", sessionId);
    standings = (teams ?? []).filter((t) => live.has(t.id)).map((t) => ({ key: t.id as string, points: t.total_points as number }));
  } else {
    const { data: ps } = await admin.from("wheel_participants").select("user_id, total_points").eq("session_id", sessionId).is("abandoned_at", null);
    standings = (ps ?? []).map((p) => ({ key: p.user_id as string, points: p.total_points as number }));
  }
  if (standings.length === 0) return void (await endSession(admin, sessionId, "walkover"));
  const top = Math.max(...standings.map((s) => s.points));
  const tied = standings.filter((s) => s.points === top);

  if (tied.length > 1) {
    const { data: flipped } = await admin
      .from("wheel_sessions")
      .update({
        status: "tiebreaker",
        tiebreak_eligible_user_ids: isTeam ? [] : tied.map((t) => t.key),
        tiebreak_eligible_team_ids: isTeam ? tied.map((t) => t.key) : [],
        tiebreak_attempt: 1,
        ...stamp(),
      })
      .eq("id", sessionId)
      .eq("status", "live")
      .select("id")
      .maybeSingle();
    if (!flipped) return;
    const started = await startRound(admin, sessionId, WHEEL_MAIN_ROUNDS, true, session.used_category_ids, session.used_phrase_ids);
    if (started !== "started" && started !== "exists") {
      await endSession(admin, sessionId, "cancelled");
      return;
    }
    await broadcast(admin, sessionId, "tiebreaker_started", isTeam ? { eligible_team_ids: tied.map((t) => t.key) } : { eligible_user_ids: tied.map((t) => t.key) });
    return;
  }

  if (isTeam) {
    const repId = await getTeamRepUserId(admin, tied[0].key);
    if (!repId) return void (await endSession(admin, sessionId, "walkover"));
    await startBonusRound(admin, session, repId);
  } else {
    await startBonusRound(admin, session, tied[0].key);
  }
}

// --- Leaving -----------------------------------------------------------------

/**
 * A player leaves for good (pressed Leave, or dropped for 2 minutes). No rewards, no rejoining.
 *   - their turns are skipped; if they held the turn, it passes on right away
 *   - Teams: their team carries on with the teammates who are left
 *   - fewer than 2 players (Teams: 2 teams) left: the game just ends (walkover)
 *   - the Bonus Round player leaves: a teammate takes over (Teams), otherwise the Bonus Round is lost
 */
async function abandonPlayer(admin: Admin, sessionId: string, userId: string, why: "left" | "dropped" | "removed") {
  const { data: marked } = await admin
    .from("wheel_participants")
    .update({ abandoned_at: iso(Date.now()), ready: false })
    .eq("session_id", sessionId)
    .eq("user_id", userId)
    .is("abandoned_at", null)
    .select("user_id, team_id")
    .maybeSingle();
  if (!marked) return;
  await releaseMemberSlot(admin, { userId, sessionId, slotKind: "active" });
  // Leaving or dropping leaves the buy-in in the pot. A player the starter removed gets theirs back.
  if (why === "removed") await releaseStake(admin, sessionId, userId);
  else await forfeitStake(admin, sessionId, userId);

  const { data: s } = await admin.from("wheel_sessions").select("*").eq("id", sessionId).single();
  if (!s || s.status === "ended") return;
  const isTeam = s.game_mode === "team";

  if ((await liveUserIdsInOrder(admin, sessionId)).length === 0) {
    await endSession(admin, sessionId, "empty");
    return;
  }

  if (s.status === "live" || s.status === "tiebreaker") {
    const liveTeams = isTeam ? await liveTeamIdsInOrder(admin, sessionId) : [];
    const liveUsers = isTeam ? [] : await liveUserIdsInOrder(admin, sessionId);
    const tooFew = isTeam ? liveTeams.length < MIN_TEAMS_TO_CONTINUE : liveUsers.length < WHEEL_MIN_PLAYERS;
    const noTiebreakers = s.status === "tiebreaker" && (isTeam ? await eligibleTeamIds(admin, sessionId, s) : await eligibleUserIds(admin, sessionId, s)).length === 0;
    if (tooFew || noTiebreakers) {
      await endSession(admin, sessionId, "walkover");
      return;
    }

    await admin.from("wheel_sessions").update(stamp()).eq("id", sessionId);
    await broadcast(admin, sessionId, "player_left", { user_id: userId, why });

    const round = await getActiveRound(admin, sessionId);
    if (!round) return;
    if (round.active_user_id === userId) {
      // It was their turn: it passes on straight away.
      await resolveTurnEnd(admin, sessionId, round, userId, s);
    } else if (round.turn_phase === "buzz_open" && !round.is_opened) {
      // Everyone who is still eligible may already be locked out.
      const eligible = isTeam ? await eligibleTeamIds(admin, sessionId, s) : await eligibleUserIds(admin, sessionId, s);
      const locked: string[] = isTeam ? round.locked_out_team_ids : round.locked_out_user_ids;
      if (eligible.every((id) => locked.includes(id))) await revealRound(admin, sessionId, round);
    }
    return;
  }

  if (s.status === "bonus_category_choice" || s.status === "bonus_letter_choice" || s.status === "bonus_solving") {
    await broadcast(admin, sessionId, "player_left", { user_id: userId, why });
    if (s.winner_user_id !== userId) return;
    const replacement = isTeam && s.winner_team_id ? await getTeamRepUserId(admin, s.winner_team_id) : null;
    if (replacement) {
      await admin.from("wheel_sessions").update({ winner_user_id: replacement, ...stamp() }).eq("id", sessionId).eq("winner_user_id", userId);
      await broadcast(admin, sessionId, "bonus_player_changed", { winner_user_id: replacement });
    } else {
      await forfeitBonus(admin, sessionId);
    }
  }
}

async function sweepDropped(admin: Admin, session: any) {
  const cutoff = iso(Date.now() - DROP_GRACE_MS);
  if (session.status === "lobby" || session.status === "starting") {
    const { data: gone } = await admin.from("wheel_participants").select("user_id").eq("session_id", session.id).lt("last_seen_at", cutoff);
    if (!gone || gone.length === 0) return;
    for (const g of gone) await removeFromLobby(admin, session.id, g.user_id);
    await afterLobbyLeave(admin, session.id);
    return;
  }
  if (session.status === "ended") return;
  const { data: dropped } = await admin
    .from("wheel_participants")
    .select("user_id")
    .eq("session_id", session.id)
    .is("abandoned_at", null)
    .lt("last_seen_at", cutoff);
  for (const d of dropped ?? []) await abandonPlayer(admin, session.id, d.user_id, "dropped");
}

// --- The pacer ---------------------------------------------------------------

/** One call: "check the deadlines". Cheap and safe to repeat; only the first caller's change takes effect. */
async function runAdvance(admin: Admin, sessionId: string, userId: string): Promise<string> {
  let { data: s } = await admin.from("wheel_sessions").select("*").eq("id", sessionId).maybeSingle();
  if (!s) return "ended";
  if (!s.server_run) return s.status;
  await admin.from("wheel_participants").update({ last_seen_at: iso(Date.now()) }).eq("session_id", sessionId).eq("user_id", userId).is("abandoned_at", null);
  if (s.status === "ended") {
    // A pot that wasn't settled when the game ended (a failure at that moment) is settled now.
    if ((s.pot_buyin ?? 0) > 0) await finalizePot(admin, sessionId);
    return "ended";
  }
  if (await closeIfIdle(admin, s)) return "ended";

  await sweepDropped(admin, s);
  ({ data: s } = await admin.from("wheel_sessions").select("*").eq("id", sessionId).single());
  if (!s || s.status === "ended") return "ended";

  if ((await liveUserIdsInOrder(admin, sessionId)).length === 0 && !(s.game_mode === "team" && (s.status === "lobby" || s.status === "starting"))) {
    await endSession(admin, sessionId, "empty");
    return "ended";
  }

  const now = Date.now();

  if (s.status === "starting") {
    if (s.countdown_ends_at && now >= Date.parse(s.countdown_ends_at)) {
      if (await lobbyIsReady(admin, s)) await dealGame(admin, s);
      else await cancelCountdown(admin, sessionId);
    }
  } else if (s.status === "live" || s.status === "tiebreaker") {
    const { data: round } = await admin.from("wheel_rounds").select("*").eq("session_id", sessionId).order("round_index", { ascending: false }).limit(1).maybeSingle();
    if (!round) {
      // A deal that never finished (the server stopped part-way): don't leave players stuck.
      if (s.started_at && now - Date.parse(s.started_at) > 15_000) await endSession(admin, sessionId, "cancelled");
    } else if (round.status === "active") {
      if (round.turn_deadline && now >= Date.parse(round.turn_deadline) + DEADLINE_GRACE_MS) {
        if (round.turn_phase === "buzz_open") {
          await revealRound(admin, sessionId, round);
        } else if (round.active_user_id) {
          // Take the expired deadline so only one caller handles it.
          const { data: mine } = await admin
            .from("wheel_rounds")
            .update({ turn_deadline: iso(Date.now() + WHEEL_DECISION_SAFETY_NET_MS) })
            .eq("id", round.id)
            .eq("status", "active")
            .eq("turn_phase", round.turn_phase)
            .eq("turn_deadline", round.turn_deadline)
            .select("id")
            .maybeSingle();
          if (mine) {
            if (round.turn_phase === "awaiting_solve_guess") await broadcast(admin, sessionId, "solve_missed", { user_id: round.active_user_id, timed_out: true });
            else await broadcast(admin, sessionId, "turn_timed_out", { user_id: round.active_user_id });
            await resolveTurnEnd(admin, sessionId, round, round.active_user_id, s);
            await admin.from("wheel_sessions").update(stamp()).eq("id", sessionId);
          }
        }
      }
    } else if (round.ended_at && now >= Date.parse(round.ended_at) + ROUND_DELAY_MS + DEADLINE_GRACE_MS) {
      await nextStep(admin, s, round);
    }
  } else if (s.status === "bonus_category_choice" || s.status === "bonus_letter_choice" || s.status === "bonus_solving") {
    if (s.bonus_deadline && now >= Date.parse(s.bonus_deadline) + DEADLINE_GRACE_MS) {
      if (s.status === "bonus_category_choice") {
        const choices = (s.bonus_category_choices ?? []) as { id: string }[];
        if (choices.length > 0) await chooseBonusCategory(admin, sessionId, choices[Math.floor(Math.random() * choices.length)].id);
      } else if (s.status === "bonus_letter_choice") {
        const given = new Set(s.bonus_given_letters as string[]);
        const consonants = [...WHEEL_CONSONANTS.filter((c) => !given.has(c))].sort(() => Math.random() - 0.5).slice(0, 3);
        const vowels = WHEEL_VOWELS.filter((v) => !given.has(v));
        await chooseBonusLetters(admin, sessionId, consonants, vowels[Math.floor(Math.random() * vowels.length)]);
      } else {
        await finishBonus(admin, sessionId, null);
      }
    }
  }

  const { data: after } = await admin.from("wheel_sessions").select("status").eq("id", sessionId).single();
  return after?.status ?? "ended";
}


/** The next free seat number: one past the highest taken (people leaving a lobby leave gaps, and (session, seat) must stay unique). */
async function nextSeat(admin: Admin, table: "wheel_participants" | "wheel_teams", sessionId: string): Promise<number> {
  const { data } = await admin.from(table).select("seat_order").eq("session_id", sessionId);
  return (data ?? []).reduce((m, r) => Math.max(m, r.seat_order as number), -1) + 1;
}

const GAMEPLAY_ACTIONS = new Set([
  "buzz",
  "spin",
  "mystery_choice",
  "buy_vowel",
  "call_consonant",
  "start_solve_attempt",
  "submit_solve",
  "bonus_choose_category",
  "bonus_choose_letters",
  "bonus_solve",
]);
const IN_PLAY = ["live", "tiebreaker", "bonus_category_choice", "bonus_letter_choice", "bonus_solving"];

/** Opens a fresh lobby for `userId`: takes the game's one lock and (Solo) seats the starter. Teams: the starter picks a team in the lobby like everyone else. */
async function createLobby(
  admin: Admin,
  userId: string,
  opts: { game_mode: "solo" | "team"; pot_buyin: number; pot_payout: string }
): Promise<{ session: any } | { response: Response }> {
  const gameMode = opts.game_mode;
  const { data: lock } = await admin.from("active_session_lock").select("session_id").eq("game", "wheel").maybeSingle();
  if (lock) {
    const { data: old } = await admin.from("wheel_sessions").select("*").eq("id", lock.session_id).maybeSingle();
    if (old) await closeIfIdle(admin, old);
  }
  await admin.rpc("pot_refund_stale"); // buy-ins left behind by a game closed in SQL go back

  if (!(await pickWheelCategoryAndPhrase(admin, [], []))) {
    return { response: jsonResponse({ error: "There are no phrases yet, so a game can't start. A MOD can add some in Wheel Categories." }, 400) };
  }

  const sessionId = crypto.randomUUID();
  const lockError = await claimSessionLock(admin, { game: "wheel", sessionId, hostId: userId });
  if (lockError) return { response: lockError };
  // Solo: the starter takes the first seat. Teams: they create or join a team like everyone else.
  if (gameMode === "solo") {
    const slotError = await claimMemberSlot(admin, { userId, game: "wheel", sessionId, role: "player" });
    if (slotError) {
      await releaseSessionLock(admin, sessionId);
      return { response: slotError };
    }
  }
  // host_id only records who started it; it gives that person no controls beyond the pot and cancelling the lobby.
  const { data: created, error } = await admin
    .from("wheel_sessions")
    .insert({
      id: sessionId,
      host_id: userId,
      status: "lobby",
      game_mode: gameMode,
      server_run: true,
      min_players: gameMode === "team" ? WHEEL_MIN_TEAMS : WHEEL_MIN_PLAYERS,
      last_activity_at: iso(Date.now()),
      pot_buyin: opts.pot_buyin,
      pot_payout: gameMode === "team" ? "winner" : opts.pot_payout,
    })
    .select()
    .single();
  if (error || !created) {
    await releaseSessionLock(admin, sessionId);
    if (gameMode === "solo") await releaseMemberSlot(admin, { userId, sessionId, slotKind: "active" });
    return { response: jsonResponse({ error: "Could not create the game" }, 500) };
  }
  if (gameMode === "solo") await admin.from("wheel_participants").insert({ session_id: sessionId, user_id: userId, seat_order: 0 });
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

    // Gameplay actions: the game must be running and the caller must be a player still in it.
    if (GAMEPLAY_ACTIONS.has(action)) {
      const { data: gs } = await admin.from("wheel_sessions").select("status, server_run").eq("id", session_id).maybeSingle();
      if (!gs) return jsonResponse({ error: "Session not found" }, 404);
      if (!gs.server_run) return jsonResponse({ error: "This is an older game that can't be played any more" }, 409);
      if (!IN_PLAY.includes(gs.status)) return jsonResponse({ error: "This game isn't in play right now" }, 409);
      const { data: me } = await admin.from("wheel_participants").select("abandoned_at").eq("session_id", session_id).eq("user_id", user.id).maybeSingle();
      if (!me || me.abandoned_at) return jsonResponse({ error: "You're not a player in this game" }, 403);
      await admin.from("wheel_sessions").update(stamp()).eq("id", session_id);
    }

    switch (action) {
      // ---------------------------------------------------------------
      // Starting and the lobby. Nobody hosts: any member starts a game,
      // players tag themselves ready, a 3-second countdown deals.
      // ---------------------------------------------------------------
      case "start_game": {
        const made = await createLobby(admin, user.id, { game_mode: body.game_mode === "team" ? "team" : "solo", pot_buyin: 0, pot_payout: "winner" }); // the table agrees a pot in the lobby
        if ("response" in made) return made.response;
        return jsonResponse({ session: made.session });
      }

      case "join_game": {
        const { data: session } = await admin.from("wheel_sessions").select("*").eq("id", session_id).maybeSingle();
        if (!session) return jsonResponse({ error: "Game not found" }, 404);
        if (!session.server_run) return jsonResponse({ error: "This is an older game that can't be played any more" }, 409);
        if (session.status === "ended") return jsonResponse({ error: "This game has ended" }, 409);
        if (session.game_mode === "team") return jsonResponse({ error: "This is a Teams game — create or join a team instead" }, 409);

        const { data: existing } = await admin.from("wheel_participants").select("abandoned_at").eq("session_id", session_id).eq("user_id", user.id).maybeSingle();
        if (existing?.abandoned_at) {
          return jsonResponse({ error: "You left this game, so you can't rejoin it. You can join or start another once it ends." }, 409);
        }
        if (existing) {
          await admin.from("wheel_participants").update({ last_seen_at: iso(Date.now()) }).eq("session_id", session_id).eq("user_id", user.id);
          return jsonResponse({ ok: true });
        }
        if (session.status === "starting") return jsonResponse({ error: "Everyone is ready and the game is about to start. You can watch it instead." }, 409);
        if (session.status !== "lobby") return jsonResponse({ error: "This game has already started. You can watch it instead." }, 409);

        const { count } = await admin.from("wheel_participants").select("user_id", { count: "exact", head: true }).eq("session_id", session_id);
        if ((count ?? 0) >= WHEEL_MAX_PLAYERS) return jsonResponse({ error: `This game is full (${WHEEL_MAX_PLAYERS} players max)` }, 409);

        const slotError = await claimMemberSlot(admin, { userId: user.id, game: "wheel", sessionId: session_id, role: "player" });
        if (slotError) return slotError;
        const { error } = await admin
          .from("wheel_participants")
          .insert({ session_id, user_id: user.id, seat_order: await nextSeat(admin, "wheel_participants", session_id) });
        if (error) {
          await releaseMemberSlot(admin, { userId: user.id, sessionId: session_id, slotKind: "active" });
          return jsonResponse({ error: "Could not join. Please try again." }, 500);
        }
        await admin.from("wheel_sessions").update(stamp()).eq("id", session_id);
        return jsonResponse({ ok: true });
      }

      case "leave_lobby": {
        const { data: session } = await admin.from("wheel_sessions").select("status").eq("id", session_id).maybeSingle();
        if (!session) return jsonResponse({ error: "Game not found" }, 404);
        if (!["lobby", "starting"].includes(session.status)) return jsonResponse({ error: "The game has started. Use Leave game instead." }, 409);
        await removeFromLobby(admin, session_id, user.id);
        await afterLobbyLeave(admin, session_id);
        return jsonResponse({ ok: true });
      }

      case "set_ready": {
        const { data: session } = await admin.from("wheel_sessions").select("*").eq("id", session_id).maybeSingle();
        if (!session) return jsonResponse({ error: "Game not found" }, 404);
        const { data: me } = await admin.from("wheel_participants").select("abandoned_at").eq("session_id", session_id).eq("user_id", user.id).maybeSingle();
        if (!me || me.abandoned_at) return jsonResponse({ error: "You're not in this game" }, 403);
        if (!["lobby", "starting"].includes(session.status)) return jsonResponse({ error: "The game has already started" }, 409);
        const ready = body.ready === true;
        if (ready && (session.pot_buyin ?? 0) > 0) {
          // Ready means "I accept the buy-in": it is held from the wallet until the game ends.
          const held = await holdStake(admin, "wheel", session_id, user.id, session.pot_buyin);
          if (held === "insufficient") {
            return jsonResponse({ error: "You don't have enough deskbits for this buy-in. Ask the table to pick a smaller pot." }, 409);
          }
          if (held !== "held" && held !== "already_held") {
            return jsonResponse({ error: "Couldn't take the buy-in. Please try again." }, 409);
          }
          // The pot may have been changed while we were taking it: if so, give it straight back.
          const { data: fresh } = await admin.from("wheel_sessions").select("pot_buyin").eq("id", session_id).single();
          if (fresh && fresh.pot_buyin !== session.pot_buyin) {
            await releaseStake(admin, session_id, user.id);
            return jsonResponse({ error: "The table pot just changed. Check it and press Ready again." }, 409);
          }
        }
        if (!ready) await releaseStake(admin, session_id, user.id);
        await admin.from("wheel_participants").update({ ready, last_seen_at: iso(Date.now()) }).eq("session_id", session_id).eq("user_id", user.id);
        await admin.from("wheel_sessions").update(stamp()).eq("id", session_id);
        if (!ready && session.status === "starting") await cancelCountdown(admin, session_id);
        if (ready && session.status === "lobby") await maybeStartCountdown(admin, session);
        return jsonResponse({ ok: true });
      }

      // The table pot. Only the member who started the game (or a MOD) sets it, and only in the lobby.
      // Changing it gives every buy-in back and un-readies everyone, so nobody is held to a pot they didn't accept.
      case "set_pot": {
        const { data: session } = await admin.from("wheel_sessions").select("*").eq("id", session_id).maybeSingle();
        if (!session) return jsonResponse({ error: "Game not found" }, 404);
        if (!["lobby", "starting"].includes(session.status)) return jsonResponse({ error: "The pot can only be changed before the game starts" }, 409);
        if (session.host_id !== user.id && !profile.is_mod) return jsonResponse({ error: "Only the member who started this game can change the pot" }, 403);
        const buyin = Number(body.buyin);
        // Teams always pay the winning team equally, so Top 3 isn't offered there.
        const payout: PotPayout = body.payout === "top3" && session.game_mode !== "team" ? "top3" : "winner";
        if (!(POT_LADDER as readonly number[]).includes(buyin)) return jsonResponse({ error: "That buy-in isn't one of the options" }, 400);
        if (buyin === (session.pot_buyin ?? 0) && payout === session.pot_payout) return jsonResponse({ ok: true });
        await admin
          .from("wheel_sessions")
          .update({ pot_buyin: buyin, pot_payout: payout, status: "lobby", countdown_ends_at: null, ...stamp() })
          .eq("id", session_id)
          .in("status", ["lobby", "starting"]);
        await refundAll(admin, session_id);
        await admin.from("wheel_participants").update({ ready: false }).eq("session_id", session_id).is("abandoned_at", null);
        await broadcast(admin, session_id, "lobby_update", { started: false });
        return jsonResponse({ ok: true });
      }

      // After a game: open the next lobby with the same table, or join the one a friend already opened.
      // Teams games open a Teams lobby; players pick or create their team again there.
      case "play_again": {
        const { data: session } = await admin.from("wheel_sessions").select("*").eq("id", session_id).maybeSingle();
        if (!session) return jsonResponse({ error: "Game not found" }, 404);
        if (session.status !== "ended") return jsonResponse({ error: "This game is still going" }, 409);
        const { data: mine } = await admin.from("wheel_participants").select("abandoned_at").eq("session_id", session_id).eq("user_id", user.id).maybeSingle();
        if (!mine || mine.abandoned_at) return jsonResponse({ error: "Only players who stayed to the end can play again" }, 403);

        const joinNext = async (nextId: string) => {
          const { data: next } = await admin.from("wheel_sessions").select("*").eq("id", nextId).maybeSingle();
          if (!next || next.status !== "lobby") return jsonResponse({ error: "The next game has already started or closed. Head back to the lobby." }, 409);
          if (next.game_mode === "solo") {
            const { data: seats } = await admin.from("wheel_participants").select("user_id, seat_order").eq("session_id", nextId);
            if (!(seats ?? []).some((x) => x.user_id === user.id)) {
              if ((seats ?? []).length >= WHEEL_MAX_PLAYERS) return jsonResponse({ error: "The next game is full" }, 409);
              const slotError = await claimMemberSlot(admin, { userId: user.id, game: "wheel", sessionId: nextId, role: "player" });
              if (slotError) return slotError;
              const { error } = await admin
                .from("wheel_participants")
                .insert({ session_id: nextId, user_id: user.id, seat_order: await nextSeat(admin, "wheel_participants", nextId) });
              if (error) {
                await releaseMemberSlot(admin, { userId: user.id, sessionId: nextId, slotKind: "active" });
                return jsonResponse({ error: "Could not join the next game" }, 500);
              }
              await admin.from("wheel_sessions").update(stamp()).eq("id", nextId);
            }
          }
          return jsonResponse({ ok: true, session_id: nextId });
        };

        if (session.next_session_id) return await joinNext(session.next_session_id);

        const made = await createLobby(admin, user.id, { game_mode: session.game_mode === "team" ? "team" : "solo", pot_buyin: session.pot_buyin ?? 0, pot_payout: session.pot_payout ?? "winner" });
        if ("response" in made) {
          // Someone else may have just opened it: give their write a moment to land, then join theirs.
          for (let i = 0; i < 4; i++) {
            await new Promise((r) => setTimeout(r, 400));
            const { data: again } = await admin.from("wheel_sessions").select("next_session_id").eq("id", session_id).maybeSingle();
            if (again?.next_session_id) return await joinNext(again.next_session_id);
          }
          return made.response;
        }
        const { data: claimed } = await admin
          .from("wheel_sessions")
          .update({ next_session_id: made.session.id })
          .eq("id", session_id)
          .is("next_session_id", null)
          .select("id")
          .maybeSingle();
        if (!claimed) {
          await endSession(admin, made.session.id, "cancelled");
          const { data: again } = await admin.from("wheel_sessions").select("next_session_id").eq("id", session_id).maybeSingle();
          if (again?.next_session_id) return await joinNext(again.next_session_id);
          return jsonResponse({ error: "Couldn't open the next game. Please try again." }, 409);
        }
        return jsonResponse({ ok: true, session_id: made.session.id });
      }

      case "cancel_game": {
        const { data: session } = await admin.from("wheel_sessions").select("status, host_id").eq("id", session_id).maybeSingle();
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

      // The starter (or a MOD) removes a player, for example someone who has to step away. From the lobby they can
      // join again. Mid-game their turns are skipped and they can't rejoin. Not during the Bonus Round: the main game
      // is already decided and that round runs on its own timers.
      case "remove_player": {
        const target = body.target_user_id;
        const check = await checkRemove(admin, { sessions: "wheel_sessions", participants: "wheel_participants" }, {
          sessionId: session_id, actorId: user.id, isMod: !!profile.is_mod, targetId: target,
        });
        if (!check.ok) return jsonResponse({ error: check.error }, check.code);

        if (check.status === "lobby" || check.status === "starting") {
          await removeFromLobby(admin, session_id, target);
          await broadcast(admin, session_id, "player_removed", { user_id: target });
          await afterLobbyLeave(admin, session_id);
          return jsonResponse({ ok: true });
        }
        if (check.status !== "live" && check.status !== "tiebreaker") {
          return jsonResponse({ error: "Players can't be removed during the Bonus Round" }, 409);
        }
        await abandonPlayer(admin, session_id, target, "removed");
        return jsonResponse({ ok: true });
      }

      case "abandon": {
        const { data: session } = await admin.from("wheel_sessions").select("status").eq("id", session_id).maybeSingle();
        if (!session || session.status === "ended") return jsonResponse({ ok: true });
        if (["lobby", "starting"].includes(session.status)) {
          await removeFromLobby(admin, session_id, user.id);
          await afterLobbyLeave(admin, session_id);
          return jsonResponse({ ok: true });
        }
        await abandonPlayer(admin, session_id, user.id, "left");
        return jsonResponse({ ok: true });
      }

      // Heartbeat + pacer: safe to call as often as you like. It only acts when
      // something is actually due, and only one caller's change takes effect.
      // (buzz_timeout / turn_timeout / solve_timeout / bonus_solve_timeout are the
      // old names for the same thing and now simply mean "check the deadlines".)
      case "advance":
      case "buzz_timeout":
      case "turn_timeout":
      case "solve_timeout":
      case "bonus_solve_timeout": {
        const status = await runAdvance(admin, session_id, user.id);
        return jsonResponse({ status, server_now_ms: Date.now() });
      }

      // ---------------------------------------------------------------
      // Lobby — team mode. Teams are self-picked at join time: create a
      // new one, or join an existing one with room.
      // ---------------------------------------------------------------
      case "create_team": {
        const { name } = body as { name: string };
        const { data: session } = await admin.from("wheel_sessions").select("status, game_mode, server_run").eq("id", session_id).single();
        if (!session) return jsonResponse({ error: "Session not found" }, 404);
        if (!session.server_run) return jsonResponse({ error: "This is an older game that can't be played any more" }, 409);
        if (session.status === "starting") return jsonResponse({ error: "Everyone is ready and the game is about to start" }, 409);
        if (session.status !== "lobby") return jsonResponse({ error: "Can't create a team once the game has started" }, 409);
        if (session.game_mode !== "team") return jsonResponse({ error: "This isn't a Teams game" }, 409);

        const trimmedName = (name ?? "").trim().slice(0, 40);
        if (!trimmedName) return jsonResponse({ error: "Give your team a name" }, 400);

        const { data: already } = await admin.from("wheel_participants").select("user_id").eq("session_id", session_id).eq("user_id", user.id).maybeSingle();
        if (already) return jsonResponse({ error: "You're already on a team in this game" }, 409);

        const { count } = await admin.from("wheel_teams").select("id", { count: "exact", head: true }).eq("session_id", session_id);
        if ((count ?? 0) >= WHEEL_MAX_TEAMS) {
          return jsonResponse({ error: `This game already has the maximum of ${WHEEL_MAX_TEAMS} teams` }, 409);
        }

        const slotError = await claimMemberSlot(admin, { userId: user.id, game: "wheel", sessionId: session_id, role: "player" });
        if (slotError) return slotError;
        const { data: team, error: teamError } = await admin
          .from("wheel_teams")
          .insert({ session_id, name: trimmedName, seat_order: await nextSeat(admin, "wheel_teams", session_id) })
          .select()
          .single();
        if (teamError || !team) {
          await releaseMemberSlot(admin, { userId: user.id, sessionId: session_id, slotKind: "active" });
          return jsonResponse({ error: teamError?.code === "23505" ? "A team with that name already exists" : "Could not create that team" }, teamError?.code === "23505" ? 409 : 500);
        }

        const { error: seatError } = await admin
          .from("wheel_participants")
          .insert({ session_id, user_id: user.id, seat_order: await nextSeat(admin, "wheel_participants", session_id), team_id: team.id, line_position: 0 });
        if (seatError) {
          await admin.from("wheel_teams").delete().eq("id", team.id);
          await releaseMemberSlot(admin, { userId: user.id, sessionId: session_id, slotKind: "active" });
          return jsonResponse({ error: "Could not create that team" }, 500);
        }
        await admin.from("wheel_sessions").update(stamp()).eq("id", session_id);
        return jsonResponse({ ok: true, team });
      }

      case "join_team": {
        const { team_id } = body as { team_id: string };
        const { data: session } = await admin.from("wheel_sessions").select("status, game_mode, server_run").eq("id", session_id).single();
        if (!session) return jsonResponse({ error: "Session not found" }, 404);
        if (!session.server_run) return jsonResponse({ error: "This is an older game that can't be played any more" }, 409);
        if (session.status === "starting") return jsonResponse({ error: "Everyone is ready and the game is about to start" }, 409);
        if (session.status !== "lobby") return jsonResponse({ error: "Can't join a team once the game has started" }, 409);
        if (session.game_mode !== "team") return jsonResponse({ error: "This isn't a Teams game" }, 409);

        const { data: already } = await admin.from("wheel_participants").select("user_id").eq("session_id", session_id).eq("user_id", user.id).maybeSingle();
        if (already) return jsonResponse({ error: "You're already on a team in this game" }, 409);

        const { data: team } = await admin.from("wheel_teams").select("id").eq("id", team_id).eq("session_id", session_id).maybeSingle();
        if (!team) return jsonResponse({ error: "That team doesn't exist" }, 404);

        const { count } = await admin.from("wheel_participants").select("user_id", { count: "exact", head: true }).eq("team_id", team_id);
        if ((count ?? 0) >= WHEEL_MAX_TEAM_SIZE) {
          return jsonResponse({ error: `That team is full (max ${WHEEL_MAX_TEAM_SIZE})` }, 409);
        }

        const slotError = await claimMemberSlot(admin, { userId: user.id, game: "wheel", sessionId: session_id, role: "player" });
        if (slotError) return slotError;
        const { error } = await admin
          .from("wheel_participants")
          .insert({ session_id, user_id: user.id, seat_order: await nextSeat(admin, "wheel_participants", session_id), team_id, line_position: count ?? 0 });
        if (error) {
          await releaseMemberSlot(admin, { userId: user.id, sessionId: session_id, slotKind: "active" });
          return jsonResponse({ error: "Could not join that team. Please try again." }, 500);
        }
        await admin.from("wheel_sessions").update(stamp()).eq("id", session_id);
        return jsonResponse({ ok: true });
      }

      // ---------------------------------------------------------------
      // Buzz-in — a plain floor claim, no letter attached. Winning it
      // hands you (or, in team mode, your team) the "guessing phase": you
      // must call a consonant next (handled by call_consonant below, with
      // pending_wedge left null so that first call scores no points —
      // nothing's been spun yet). Only once THAT call comes back correct
      // does "the guessing phase" end and spinning become available. A
      // wrong call there ends the turn and reopens the buzzer for
      // everyone/every-team else, same as any other miss.
      //
      // Team mode: only the CURRENT representative of a non-locked-out,
      // eligible team may buzz — teammates further back in line can't
      // jump the queue just because they're faster to click.
      // ---------------------------------------------------------------
      case "buzz": {
        const { data: session } = await admin
          .from("wheel_sessions")
          .select("status, game_mode, tiebreak_eligible_user_ids, tiebreak_eligible_team_ids")
          .eq("id", session_id)
          .single();
        if (!session) return jsonResponse({ error: "Session not found" }, 404);
        const round = await getActiveRound(admin, session_id);
        if (!round) return jsonResponse({ error: "No round in progress" }, 404);
        if (round.turn_phase !== "buzz_open") return jsonResponse({ error: "The buzzer isn't open right now" }, 409);

        if (session.game_mode === "team") {
          const { data: participant } = await admin.from("wheel_participants").select("team_id, line_position").eq("session_id", session_id).eq("user_id", user.id).maybeSingle();
          if (!participant?.team_id) return jsonResponse({ error: "You're not on a team in this game" }, 403);
          const repUserId = await getTeamRepUserId(admin, participant.team_id);
          if (repUserId !== user.id) {
            return jsonResponse({ error: "It's not your turn to represent your team right now" }, 403);
          }
          const eligible = await eligibleTeamIds(admin, session_id, session);
          if (!eligible.includes(participant.team_id)) return jsonResponse({ error: "Your team isn't eligible to buzz in this round" }, 403);
          if (round.locked_out_team_ids.includes(participant.team_id)) return jsonResponse({ error: "Your team is locked out until another team guesses correctly" }, 403);

          const { data: claimed } = await admin
            .from("wheel_rounds")
            .update({ active_user_id: user.id, active_team_id: participant.team_id, turn_phase: "awaiting_consonant", pending_wedge: null })
            .eq("id", round.id)
            .eq("turn_phase", "buzz_open")
            .is("active_user_id", null)
            .select()
            .maybeSingle();
          if (!claimed) return jsonResponse({ error: "Too slow — someone else buzzed first!" }, 409);
          return jsonResponse({ ok: true });
        }

        const eligible = await eligibleUserIds(admin, session_id, session);
        if (!eligible.includes(user.id)) return jsonResponse({ error: "You're not eligible to buzz in this round" }, 403);
        if (round.locked_out_user_ids.includes(user.id)) return jsonResponse({ error: "You're locked out until someone else guesses correctly" }, 403);

        const { data: claimed } = await admin
          .from("wheel_rounds")
          .update({ active_user_id: user.id, turn_phase: "awaiting_consonant", pending_wedge: null })
          .eq("id", round.id)
          .eq("turn_phase", "buzz_open")
          .is("active_user_id", null)
          .select()
          .maybeSingle();
        if (!claimed) return jsonResponse({ error: "Too slow — someone else buzzed first!" }, 409);
        return jsonResponse({ ok: true });
      }

      case "spin": {
        const { data: session } = await admin
          .from("wheel_sessions")
          .select("status, game_mode, tiebreak_eligible_user_ids, tiebreak_eligible_team_ids")
          .eq("id", session_id)
          .single();
        if (!session) return jsonResponse({ error: "Session not found" }, 404);
        const round = await getActiveRound(admin, session_id);
        if (!round) return jsonResponse({ error: "No round in progress" }, 404);
        if (round.active_user_id !== user.id) return jsonResponse({ error: "It's not your turn" }, 403);
        if (round.turn_phase !== "awaiting_action") return jsonResponse({ error: "You can't spin right now" }, 409);

        const { wedge } = spinWheel();

        if (wedge.type === "bankrupt") {
          const scoreKey = scoreKeyFor(session, round, user.id);
          const roundScores = { ...(round.round_scores ?? {}), [scoreKey]: 0 };
          await admin.from("wheel_rounds").update({ round_scores: roundScores }).eq("id", round.id);
          await broadcast(admin, session_id, "spin_result", { user_id: user.id, wedge });
          const updatedRound = { ...round, round_scores: roundScores };
          const result = await resolveTurnEnd(admin, session_id, updatedRound, user.id, session, SPIN_REVEAL_MS);
          return jsonResponse({ wedge, bankrupt: true, revealed: result.revealed });
        }

        if (wedge.type === "lose_turn") {
          await broadcast(admin, session_id, "spin_result", { user_id: user.id, wedge });
          const result = await resolveTurnEnd(admin, session_id, round, user.id, session, SPIN_REVEAL_MS);
          return jsonResponse({ wedge, lost_turn: true, revealed: result.revealed });
        }

        if (wedge.type === "mystery") {
          const deadline = new Date(Date.now() + WHEEL_ACTION_WINDOW_MS).toISOString();
          await admin.from("wheel_rounds").update({ turn_phase: "awaiting_mystery_choice", pending_wedge: wedge, turn_deadline: deadline }).eq("id", round.id);
          await broadcast(admin, session_id, "spin_result", { user_id: user.id, wedge, deadline_ms: new Date(deadline).getTime() });
          return jsonResponse({ wedge, deadline_ms: new Date(deadline).getTime() });
        }

        // points / free_play / wild_card — all lead into calling a consonant.
        const callsRemaining = wedge.type === "wild_card" ? 2 : 1;
        const pendingWedge = { ...wedge, calls_remaining: callsRemaining };
        const deadline = new Date(Date.now() + WHEEL_ACTION_WINDOW_MS).toISOString();
        await admin
          .from("wheel_rounds")
          .update({
            turn_phase: "awaiting_consonant",
            pending_wedge: pendingWedge,
            turn_deadline: deadline,
            free_play_active: wedge.type === "free_play",
          })
          .eq("id", round.id);
        await broadcast(admin, session_id, "spin_result", { user_id: user.id, wedge, deadline_ms: new Date(deadline).getTime() });
        return jsonResponse({ wedge, deadline_ms: new Date(deadline).getTime() });
      }

      case "mystery_choice": {
        const { choice } = body as { choice: "take" | "risk" };
        const { data: session } = await admin
          .from("wheel_sessions")
          .select("status, game_mode, tiebreak_eligible_user_ids, tiebreak_eligible_team_ids")
          .eq("id", session_id)
          .single();
        if (!session) return jsonResponse({ error: "Session not found" }, 404);
        const round = await getActiveRound(admin, session_id);
        if (!round) return jsonResponse({ error: "No round in progress" }, 404);
        if (round.active_user_id !== user.id) return jsonResponse({ error: "It's not your turn" }, 403);
        if (round.turn_phase !== "awaiting_mystery_choice") return jsonResponse({ error: "No Mystery choice pending" }, 409);
        if (round.turn_deadline && Date.now() > new Date(round.turn_deadline).getTime() + 1000) {
          return jsonResponse({ error: "Time's up for that choice" }, 409);
        }

        if (choice === "take") {
          const pendingWedge = { type: "points" as const, value: WHEEL_MYSTERY_FACE_VALUE, calls_remaining: 1 };
          const deadline = new Date(Date.now() + WHEEL_ACTION_WINDOW_MS).toISOString();
          await admin.from("wheel_rounds").update({ turn_phase: "awaiting_consonant", pending_wedge: pendingWedge, turn_deadline: deadline }).eq("id", round.id);
          await broadcast(admin, session_id, "mystery_resolved", { user_id: user.id, choice, outcome: "face_value", value: WHEEL_MYSTERY_FACE_VALUE, deadline_ms: new Date(deadline).getTime() });
          return jsonResponse({ ok: true, outcome: "face_value", value: WHEEL_MYSTERY_FACE_VALUE, deadline_ms: new Date(deadline).getTime() });
        }

        // Risk it.
        const won = Math.random() < WHEEL_MYSTERY_RISK_WIN_CHANCE;
        if (won) {
          const pendingWedge = { type: "points" as const, value: WHEEL_MYSTERY_BONUS_VALUE, calls_remaining: 1 };
          const deadline = new Date(Date.now() + WHEEL_ACTION_WINDOW_MS).toISOString();
          await admin.from("wheel_rounds").update({ turn_phase: "awaiting_consonant", pending_wedge: pendingWedge, turn_deadline: deadline }).eq("id", round.id);
          await broadcast(admin, session_id, "mystery_resolved", { user_id: user.id, choice, outcome: "big_win", value: WHEEL_MYSTERY_BONUS_VALUE, deadline_ms: new Date(deadline).getTime() });
          return jsonResponse({ ok: true, outcome: "big_win", value: WHEEL_MYSTERY_BONUS_VALUE, deadline_ms: new Date(deadline).getTime() });
        }

        const scoreKey = scoreKeyFor(session, round, user.id);
        const roundScores = { ...(round.round_scores ?? {}), [scoreKey]: 0 };
        await admin.from("wheel_rounds").update({ round_scores: roundScores }).eq("id", round.id);
        await broadcast(admin, session_id, "mystery_resolved", { user_id: user.id, choice, outcome: "bankrupt" });
        const updatedRound = { ...round, round_scores: roundScores };
        const result = await resolveTurnEnd(admin, session_id, updatedRound, user.id, session);
        return jsonResponse({ ok: true, outcome: "bankrupt", revealed: result.revealed });
      }

      case "buy_vowel": {
        const { letter } = body as { letter: string };
        const { data: session } = await admin
          .from("wheel_sessions")
          .select("status, game_mode, tiebreak_eligible_user_ids, tiebreak_eligible_team_ids")
          .eq("id", session_id)
          .single();
        if (!session) return jsonResponse({ error: "Session not found" }, 404);
        const round = await getActiveRound(admin, session_id);
        if (!round) return jsonResponse({ error: "No round in progress" }, 404);
        if (round.active_user_id !== user.id) return jsonResponse({ error: "It's not your turn" }, 403);
        if (round.turn_phase !== "awaiting_action") return jsonResponse({ error: "You can't buy a vowel right now" }, 409);

        const upper = (letter ?? "").toUpperCase();
        if (!WHEEL_VOWELS.includes(upper)) return jsonResponse({ error: "That's not a vowel" }, 400);
        if (round.guessed_letters.includes(upper)) return jsonResponse({ error: "That letter's already been called" }, 409);

        const scoreKey = scoreKeyFor(session, round, user.id);
        const roundScores = round.round_scores ?? {};
        const stake = roundScores[scoreKey] ?? 0;
        if (stake < WHEEL_VOWEL_COST) {
          return jsonResponse({ error: `You need at least ${WHEEL_VOWEL_COST} points this round to buy a vowel` }, 400);
        }

        const phraseText = await getRoundSecret(admin, round.id);
        const occurrences = countWheelLetterOccurrences(phraseText, upper);
        const newGuessed = [...round.guessed_letters, upper];
        const newScores = { ...roundScores, [scoreKey]: stake - WHEEL_VOWEL_COST };
        const masked = maskWheelPhrase(phraseText, newGuessed);

        if (isWheelPhraseFullyRevealed(phraseText, newGuessed)) {
          await admin.from("wheel_rounds").update({ guessed_letters: newGuessed, round_scores: newScores }).eq("id", round.id);
          await broadcast(admin, session_id, "vowel_bought", { user_id: user.id, letter: upper, occurrences, masked_phrase: masked, cost: WHEEL_VOWEL_COST });
          const updatedRound = { ...round, round_scores: newScores };
          await resolveSolve(admin, session_id, updatedRound, user.id, session);
          return jsonResponse({ occurrences, solved: true });
        }

        const nextUserId = await continueControl(admin, round, session);
        await admin
          .from("wheel_rounds")
          .update({ guessed_letters: newGuessed, round_scores: newScores, turn_deadline: new Date(Date.now() + WHEEL_DECISION_SAFETY_NET_MS).toISOString(), active_user_id: nextUserId })
          .eq("id", round.id);
        await broadcast(admin, session_id, "vowel_bought", { user_id: user.id, letter: upper, occurrences, masked_phrase: masked, cost: WHEEL_VOWEL_COST });
        return jsonResponse({ occurrences, solved: false });
      }

      case "call_consonant": {
        const { letter } = body as { letter: string };
        const { data: session } = await admin
          .from("wheel_sessions")
          .select("status, game_mode, tiebreak_eligible_user_ids, tiebreak_eligible_team_ids")
          .eq("id", session_id)
          .single();
        if (!session) return jsonResponse({ error: "Session not found" }, 404);
        const round = await getActiveRound(admin, session_id);
        if (!round) return jsonResponse({ error: "No round in progress" }, 404);
        if (round.active_user_id !== user.id) return jsonResponse({ error: "It's not your turn" }, 403);
        if (round.turn_phase !== "awaiting_consonant") return jsonResponse({ error: "No consonant call pending" }, 409);
        if (round.turn_deadline && Date.now() > new Date(round.turn_deadline).getTime() + 1000) {
          return jsonResponse({ error: "Time's up for that call" }, 409);
        }

        const upper = (letter ?? "").toUpperCase();
        if (!WHEEL_CONSONANTS.includes(upper)) return jsonResponse({ error: "That's not a consonant" }, 400);
        if (round.guessed_letters.includes(upper)) return jsonResponse({ error: "That letter's already been called" }, 409);

        const wedge = round.pending_wedge as (WheelWedge & { calls_remaining: number }) | null;
        if (wedge && (wedge.type === "bankrupt" || wedge.type === "lose_turn")) {
          return jsonResponse({ error: "No consonant call pending" }, 409);
        }
        // wedge === null means this is the post-buzz "guessing phase" call
        // — no spin has happened yet, so a hit earns no points. It only
        // reveals the letter and, on success, ends the guessing phase and
        // opens up the normal action menu (which includes spinning, to
        // actually start scoring subsequent letters).

        const phraseText = await getRoundSecret(admin, round.id);
        const occurrences = countWheelLetterOccurrences(phraseText, upper);
        const isHit = occurrences > 0;
        const newGuessed = [...round.guessed_letters, upper];
        const value = wedge && "value" in wedge ? wedge.value : 0;
        const scoreKey = scoreKeyFor(session, round, user.id);
        const roundScores = { ...(round.round_scores ?? {}) };
        if (isHit) roundScores[scoreKey] = (roundScores[scoreKey] ?? 0) + value * occurrences;
        const masked = maskWheelPhrase(phraseText, newGuessed);
        const fullyRevealed = isWheelPhraseFullyRevealed(phraseText, newGuessed);
        const isTeamMode = session.game_mode === "team" && round.active_team_id;
        const lockoutClearField = isTeamMode ? { locked_out_team_ids: [] } : { locked_out_user_ids: [] };

        if (isHit) {
          // Any correct guess clears the whole lockout list, regardless of whose turn it is.
          // is_opened flips permanently true here (harmless to re-set on later hits) — once
          // any guess lands, the buzzer is done for this round; see resolveTurnEnd.
          await admin.from("wheel_rounds").update({ guessed_letters: newGuessed, round_scores: roundScores, ...lockoutClearField, is_opened: true }).eq("id", round.id);
        } else {
          await admin.from("wheel_rounds").update({ guessed_letters: newGuessed }).eq("id", round.id);
        }

        await broadcast(admin, session_id, "consonant_called", { user_id: user.id, letter: upper, hit: isHit, occurrences, value, masked_phrase: masked });

        const updatedRound = {
          ...round,
          guessed_letters: newGuessed,
          round_scores: roundScores,
          locked_out_user_ids: isHit && !isTeamMode ? [] : round.locked_out_user_ids,
          locked_out_team_ids: isHit && isTeamMode ? [] : round.locked_out_team_ids,
          is_opened: isHit ? true : round.is_opened,
        };

        if (fullyRevealed) {
          await resolveSolve(admin, session_id, updatedRound, user.id, session);
          return jsonResponse({ hit: isHit, occurrences, solved: true });
        }

        const callsRemaining = wedge ? (wedge.calls_remaining ?? 1) - 1 : 0;

        if (callsRemaining > 0) {
          // Wild Card's extra call — still the SAME person's turn (this is one combined action-sequence), must call again.
          const nextWedge = { ...wedge, calls_remaining: callsRemaining };
          const deadline = new Date(Date.now() + WHEEL_ACTION_WINDOW_MS).toISOString();
          await admin.from("wheel_rounds").update({ pending_wedge: nextWedge, turn_deadline: deadline }).eq("id", round.id);
          await broadcast(admin, session_id, "extra_call_available", { user_id: user.id, deadline_ms: new Date(deadline).getTime() });
          return jsonResponse({ hit: isHit, occurrences, solved: false, extra_call: true, deadline_ms: new Date(deadline).getTime() });
        }

        if (isHit) {
          const nextUserId = await continueControl(admin, updatedRound, session);
          await admin
            .from("wheel_rounds")
            .update({ turn_phase: "awaiting_action", pending_wedge: null, turn_deadline: new Date(Date.now() + WHEEL_DECISION_SAFETY_NET_MS).toISOString(), active_user_id: nextUserId })
            .eq("id", round.id);
          return jsonResponse({ hit: true, occurrences, solved: false });
        }

        // Miss. Free Play protects this one call from ending the turn.
        if (round.free_play_active) {
          const nextUserId = await continueControl(admin, updatedRound, session);
          await admin
            .from("wheel_rounds")
            .update({ turn_phase: "awaiting_action", pending_wedge: null, turn_deadline: new Date(Date.now() + WHEEL_DECISION_SAFETY_NET_MS).toISOString(), free_play_active: false, active_user_id: nextUserId })
            .eq("id", round.id);
          await broadcast(admin, session_id, "free_play_saved", { user_id: user.id });
          return jsonResponse({ hit: false, occurrences: 0, solved: false, free_play_saved: true });
        }

        const result = await resolveTurnEnd(admin, session_id, updatedRound, user.id, session);
        return jsonResponse({ hit: false, occurrences: 0, solved: false, revealed: result.revealed });
      }

      // ---------------------------------------------------------------
      // Solve the puzzle (any point during your turn's action phase)
      // ---------------------------------------------------------------
      case "start_solve_attempt": {
        const { data: session } = await admin
          .from("wheel_sessions")
          .select("status, game_mode, tiebreak_eligible_user_ids, tiebreak_eligible_team_ids")
          .eq("id", session_id)
          .single();
        if (!session) return jsonResponse({ error: "Session not found" }, 404);
        const round = await getActiveRound(admin, session_id);
        if (!round) return jsonResponse({ error: "No round in progress" }, 404);
        if (round.active_user_id !== user.id) return jsonResponse({ error: "It's not your turn" }, 403);
        if (round.turn_phase !== "awaiting_action") return jsonResponse({ error: "You can't attempt to solve right now" }, 409);

        const deadline = new Date(Date.now() + WHEEL_SOLVE_WINDOW_MS).toISOString();
        await admin.from("wheel_rounds").update({ turn_phase: "awaiting_solve_guess", turn_deadline: deadline }).eq("id", round.id);
        await broadcast(admin, session_id, "solve_attempt_started", { user_id: user.id, deadline_ms: new Date(deadline).getTime() });
        return jsonResponse({ ok: true, deadline_ms: new Date(deadline).getTime() });
      }


      case "submit_solve": {
        const { data: session } = await admin
          .from("wheel_sessions")
          .select("status, game_mode, tiebreak_eligible_user_ids, tiebreak_eligible_team_ids")
          .eq("id", session_id)
          .single();
        if (!session) return jsonResponse({ error: "Session not found" }, 404);
        const round = await getActiveRound(admin, session_id);
        if (!round) return jsonResponse({ error: "No round in progress" }, 404);
        if (round.turn_phase !== "awaiting_solve_guess") return jsonResponse({ error: "No solve attempt pending" }, 409);
        if (round.active_user_id !== user.id) return jsonResponse({ error: "It's not your turn" }, 403);
        if (round.turn_deadline && Date.now() > new Date(round.turn_deadline).getTime() + 1000) {
          return jsonResponse({ error: "Time's up for that attempt" }, 409);
        }

        // Take the attempt so a timeout check can't also grade this same turn.
        const { data: taken } = await admin
          .from("wheel_rounds")
          .update({ turn_deadline: iso(Date.now() + WHEEL_DECISION_SAFETY_NET_MS) })
          .eq("id", round.id)
          .eq("status", "active")
          .eq("turn_phase", "awaiting_solve_guess")
          .eq("turn_deadline", round.turn_deadline)
          .select("id")
          .maybeSingle();
        if (!taken) return jsonResponse({ error: "Time's up for that attempt" }, 409);

        const phraseText = await getRoundSecret(admin, round.id);
        const correct = wheelPhraseMatches(String(body.guess ?? ""), phraseText);

        if (correct) {
          await resolveSolve(admin, session_id, round, user.id, session);
          return jsonResponse({ correct: true });
        }

        await broadcast(admin, session_id, "solve_missed", { user_id: user.id, timed_out: false });
        const result = await resolveTurnEnd(admin, session_id, round, user.id, session);
        return jsonResponse({ correct: false, revealed: result.revealed });
      }

      // ---------------------------------------------------------------
      // Bonus Round (only the main game's winner may act — in team mode,
      // that's the winning team's current representative; the whole team
      // watches, one person plays). If they run out of time, the server
      // picks for them (random category, random letters).
      // ---------------------------------------------------------------
      case "bonus_choose_category": {
        const { data: session } = await admin.from("wheel_sessions").select("status, winner_user_id, bonus_deadline").eq("id", session_id).single();
        if (!session) return jsonResponse({ error: "Session not found" }, 404);
        if (session.status !== "bonus_category_choice") return jsonResponse({ error: "Not choosing a category right now" }, 409);
        if (session.winner_user_id !== user.id) return jsonResponse({ error: "Only the winner plays the Bonus Round" }, 403);
        const result = await chooseBonusCategory(admin, session_id, String(body.category_id ?? ""));
        if ("error" in result) return jsonResponse({ error: result.error }, result.status);
        return jsonResponse(result);
      }

      case "bonus_choose_letters": {
        const { data: session } = await admin.from("wheel_sessions").select("status, winner_user_id").eq("id", session_id).single();
        if (!session) return jsonResponse({ error: "Session not found" }, 404);
        if (session.status !== "bonus_letter_choice") return jsonResponse({ error: "Not choosing letters right now" }, 409);
        if (session.winner_user_id !== user.id) return jsonResponse({ error: "Only the winner plays the Bonus Round" }, 403);
        const result = await chooseBonusLetters(admin, session_id, (body.consonants as string[]) ?? [], String(body.vowel ?? ""));
        if ("error" in result) return jsonResponse({ error: result.error }, result.status);
        return jsonResponse(result);
      }

      case "bonus_solve": {
        const { data: session } = await admin.from("wheel_sessions").select("status, winner_user_id, bonus_deadline").eq("id", session_id).single();
        if (!session) return jsonResponse({ error: "Session not found" }, 404);
        if (session.status !== "bonus_solving") return jsonResponse({ error: "Not solving the Bonus Round right now" }, 409);
        if (session.winner_user_id !== user.id) return jsonResponse({ error: "Only the winner plays the Bonus Round" }, 403);
        if (session.bonus_deadline && Date.now() > new Date(session.bonus_deadline).getTime() + 1000) {
          return jsonResponse({ error: "Time's up!" }, 409);
        }
        const result = await finishBonus(admin, session_id, String(body.guess ?? ""));
        if (!result) return jsonResponse({ error: "The Bonus Round is already over" }, 409);
        return jsonResponse(result);
      }

      default:
        return jsonResponse({ error: `Unknown action: ${action}` }, 400);
    }
  } catch (err) {
    console.error("wheel-play crashed", err);
    return jsonResponse({ error: "Unexpected server error" }, 500);
  }
});

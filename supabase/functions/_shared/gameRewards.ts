// Rewards for the seven server-run games (Trivia, UNO, Impostor WHO?, Wheel of Fortune, Type What You See, Family Feud, In Between).
//
// Each game calls payGameRewards() once, from its automatic end path, right after it has won the
// "end the session" race. The helper reads the finished session back from the database (never from
// the browser), decides who qualifies, and asks the reward ledger (grant_reward) to pay.
//
// Rules (Debbie_Server_Run_Games_Decisions_2026-12-02.md, Rewards):
//   - Took part = still in the game when it ended. A player who abandoned (left or dropped) earns nothing.
//   - Finished game: 'game_session_finished' for every player still in.
//   - Win bonus ('game_win_bonus') for the winner(s) of a game that was actually played to a result.
//     No win bonus on a walkover (everyone else left), and none when fewer than 2 players were still in.
//   - Walkover: the player(s) still in get the participation reward only.
//   - Cancelled / idle / empty / ended by a Mod: nothing for anyone.
//   - Spectators and the person who started the game earn nothing for that alone (only seated players are paid).
//   - Amounts, daily caps and the on/off switch live in reward_rules / earning_settings, not here.
//   - Idempotent: source keys are game:<game>:<session_id> and game:<game>:<session_id>:win, so a retry,
//     a second browser or a race between two "end" calls can never pay twice.
//
// A failed payout is logged and never breaks the game's end.

import { getAdminClient } from "./utils.ts";
import { computeLeaderboard, computeRebusLeaderboard, computeRebusTeamLeaderboard } from "./utils.ts";

type Admin = ReturnType<typeof getAdminClient>;
export type RewardGame = "trivia" | "uno" | "impostor" | "wheel" | "rebus" | "feud" | "in_between" | "bomb_party";

const SESSION_TABLE: Record<RewardGame, string> = {
  trivia: "trivia_sessions",
  uno: "uno_sessions",
  impostor: "impostor_sessions",
  wheel: "wheel_sessions",
  rebus: "rebus_sessions",
  feud: "feud_sessions",
  in_between: "in_between_sessions",
  bomb_party: "bomb_party_sessions",
};
const PARTICIPANT_TABLE: Record<RewardGame, string> = {
  trivia: "session_participants",
  uno: "uno_participants",
  impostor: "impostor_participants",
  wheel: "wheel_participants",
  rebus: "rebus_participants",
  feud: "feud_participants",
  in_between: "in_between_participants",
  bomb_party: "bomb_party_participants",
};

export const MIN_PLAYERS_FOR_REWARD = 2;

/**
 * Pays the participation reward and, where earned, the win bonus for one ended session.
 * `finished` is only needed for Trivia (its sessions have no end_reason): pass true only when the last question was played.
 */
export async function payGameRewards(admin: Admin, game: RewardGame, sessionId: string, opts: { finished?: boolean } = {}): Promise<void> {
  try {
    await pay(admin, game, sessionId, opts);
  } catch (err) {
    console.error(`gameRewards: ${game} ${sessionId} failed:`, err);
  }
}

async function pay(admin: Admin, game: RewardGame, sessionId: string, opts: { finished?: boolean }) {
  const { data: session } = await admin.from(SESSION_TABLE[game]).select("*").eq("id", sessionId).maybeSingle();
  if (!session || session.status !== "ended") return;
  if (session.server_run === false) return; // old host-run sessions are not paid

  // What kind of ending was it?
  let kind: "finished" | "walkover" | null = null;
  if (game === "trivia") {
    kind = opts.finished ? "finished" : null;
  } else {
    const reason: string | null = session.end_reason ?? null;
    if (reason === "walkover") kind = "walkover";
    else if ((game === "uno" || game === "in_between" || game === "bomb_party") && reason === "win") kind = "finished";
    else if (game === "impostor" && (reason === "win" || reason === "impostor_left")) kind = "finished";
    else if ((game === "wheel" || game === "rebus" || game === "feud") && reason === "finished") kind = "finished";
  }
  if (!kind) return; // cancelled, idle, empty, ended by a Mod: no rewards

  const { data: rows } = await admin.from(PARTICIPANT_TABLE[game]).select("*").eq("session_id", sessionId);
  const everyone = rows ?? [];
  if (everyone.length < MIN_PLAYERS_FOR_REWARD) return; // never a real game
  const stayed = everyone.filter((p: any) => !p.abandoned_at);
  if (stayed.length === 0) return;
  const stayedIds = new Set<string>(stayed.map((p: any) => p.user_id));

  // Win bonus: only for a game played to a result, with at least 2 players still in.
  let winners: string[] = [];
  if (kind === "finished" && stayed.length >= MIN_PLAYERS_FOR_REWARD) {
    winners = await findWinners(admin, game, session, stayed);
  }
  const winnerIds = new Set(winners.filter((id) => stayedIds.has(id)));

  const base = `game:${game}:${sessionId}`;
  await Promise.all(
    stayed.flatMap((p: any) => {
      const calls = [grant(admin, p.user_id, "game_session_finished", base, { game, kind })];
      if (winnerIds.has(p.user_id)) calls.push(grant(admin, p.user_id, "game_win_bonus", `${base}:win`, { game }));
      return calls;
    })
  );
}

async function findWinners(admin: Admin, game: RewardGame, session: any, stayed: any[]): Promise<string[]> {
  switch (game) {
    case "trivia": {
      // Top score among the players still in; a tie at the top shares the bonus. Nobody wins with 0 points.
      const board = await computeLeaderboard(admin, session.id);
      const top = board[0]?.total_points ?? 0;
      return top > 0 ? board.filter((e) => e.total_points === top).map((e) => e.user_id) : [];
    }
    case "uno":
    case "in_between":
    case "bomb_party":
      return session.winner_id ? [session.winner_id] : [];
    case "impostor": {
      const impostor: string | null = session.revealed_impostor_user_id ?? null;
      if (!impostor) return [];
      if (session.winner === "impostor") return [impostor];
      if (session.winner === "crew") return stayed.map((p) => p.user_id).filter((id) => id !== impostor);
      return [];
    }
    case "wheel": {
      if (session.winner_team_id) return stayed.filter((p) => p.team_id === session.winner_team_id).map((p) => p.user_id);
      return session.winner_user_id ? [session.winner_user_id] : [];
    }
    case "feud": {
      // The team with the higher main-game score. Fast Money is a bonus round and doesn't decide it; a tie has no winner.
      const a = session.team_a_score ?? 0;
      const b = session.team_b_score ?? 0;
      if (a === b) return [];
      const winnerTeam = a > b ? "A" : "B";
      return stayed.filter((p) => p.team === winnerTeam).map((p) => p.user_id);
    }
    case "rebus": {
      if (session.game_mode === "team") {
        const teams = await computeRebusTeamLeaderboard(admin, session.id);
        const top = teams[0]?.total_points ?? 0;
        if (top <= 0) return [];
        const winningTeams = new Set(teams.filter((t: any) => t.total_points === top).map((t: any) => t.team_id));
        return stayed.filter((p) => p.team_id && winningTeams.has(p.team_id)).map((p) => p.user_id);
      }
      const board = await computeRebusLeaderboard(admin, session.id);
      const top = board[0]?.total_points ?? 0;
      return top > 0 ? board.filter((e: any) => e.total_points === top).map((e: any) => e.user_id) : [];
    }
  }
}

async function grant(admin: Admin, userId: string, eventType: string, sourceKey: string, meta: Record<string, unknown>) {
  const { error } = await admin.rpc("grant_reward", {
    p_user_id: userId,
    p_event_type: eventType,
    p_source_key: sourceKey,
    p_meta: meta,
  });
  if (error) console.error(`gameRewards: grant_reward ${eventType} for ${sourceKey} failed:`, error);
}

// ---------------------------------------------------------------------------
// Family Feud, OLD host-run sessions only (server_run = false). Server-run Feud is paid by payGameRewards() above.
// The old game had no automatic end, so the payout sat at the host's end step.
//   - The game counts as played only if the main game was finished (the session got past the board
//     rounds: main_ended or any Fast Money stage). Ending it from the lobby or mid-board pays nothing.
//   - Only the session's own host ending it pays; a Mod ending someone else's game pays nothing.
//   - Everyone on a team gets 'game_session_finished'. The host gets the same participation reward.
//   - 'game_win_bonus' goes to the members of the team with the higher main-game score (a tie, or a
//     host with no team, gets none). Fast Money is a bonus round and does not decide the winner.
//   - At least 2 players on the teams are needed.
// ---------------------------------------------------------------------------
const FEUD_PLAYED = ["main_ended", "fastmoney_setup", "fastmoney_p1", "fastmoney_p2", "fastmoney_reveal"];

/** `session` is the feud_sessions row as it was just BEFORE the host ended it. */
export async function payFeudRewards(admin: Admin, session: any, endedByHost: boolean): Promise<void> {
  try {
    if (!endedByHost || !FEUD_PLAYED.includes(session.status)) return;
    const { data: rows } = await admin.from("feud_participants").select("user_id, team").eq("session_id", session.id);
    const players = rows ?? [];
    if (players.length < MIN_PLAYERS_FOR_REWARD) return;

    const winnerTeam =
      session.team_a_score > session.team_b_score ? "A" : session.team_b_score > session.team_a_score ? "B" : null;
    const base = `game:feud:${session.id}`;

    const paid = new Set<string>();
    const calls: Promise<void>[] = [];
    for (const p of players as any[]) {
      if (paid.has(p.user_id)) continue;
      paid.add(p.user_id);
      calls.push(grant(admin, p.user_id, "game_session_finished", base, { game: "feud", role: "player" }));
      if (winnerTeam && p.team === winnerTeam) {
        calls.push(grant(admin, p.user_id, "game_win_bonus", `${base}:win`, { game: "feud" }));
      }
    }
    if (!paid.has(session.host_id)) {
      calls.push(grant(admin, session.host_id, "game_session_finished", base, { game: "feud", role: "host" }));
    }
    await Promise.all(calls);
  } catch (err) {
    console.error(`gameRewards: feud ${session?.id} failed:`, err);
  }
}

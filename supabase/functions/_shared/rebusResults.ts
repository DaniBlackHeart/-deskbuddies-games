// Who answered what, for one Type What You See puzzle, once the answer has been revealed.
// Only outcomes and points are returned (never anyone's typed text), and only for players still in the game.
// Used by rebus-play (the puzzle_ended broadcast) and get-rebus-state (a refreshed page during the reveal).

import type { getAdminClient } from "./utils.ts";

export type RebusPuzzleResult = {
  user_id: string;
  username: string;
  avatar_url: string | null;
  outcome: "correct" | "wrong" | "none";
  /** 1 = first correct answer, 2 = second, ...; null when the answer wasn't correct. */
  speed_rank: number | null;
  points: number;
};

export async function rebusPuzzleResults(
  admin: ReturnType<typeof getAdminClient>,
  sessionId: string,
  puzzleId: string
): Promise<RebusPuzzleResult[]> {
  const { data: seats } = await admin
    .from("rebus_participants")
    .select("user_id, abandoned_at, profiles(username, avatar_url)")
    .eq("session_id", sessionId);
  const staying = (seats ?? []).filter((p: any) => !p.abandoned_at);
  const { data: answers } = await admin
    .from("rebus_answers")
    .select("user_id, is_correct, points_awarded, response_ms, answer_text")
    .eq("session_id", sessionId)
    .eq("puzzle_id", puzzleId);
  const byUser = new Map((answers ?? []).map((a: any) => [a.user_id as string, a]));

  const rows = staying.map((p: any) => {
    const a: any = byUser.get(p.user_id);
    // A hard-mode "no show" is stored as an empty answer with a penalty; it still counts as "didn't answer".
    const answered = !!a && a.answer_text !== null;
    const outcome: RebusPuzzleResult["outcome"] = !answered ? "none" : a.is_correct ? "correct" : "wrong";
    return {
      user_id: p.user_id as string,
      username: (p.profiles?.username as string | undefined) ?? "Player",
      avatar_url: (p.profiles?.avatar_url as string | null | undefined) ?? null,
      outcome,
      ms: a?.response_ms ?? 0,
      points: a?.points_awarded ?? 0,
    };
  });
  const order = { correct: 0, wrong: 1, none: 2 } as const;
  rows.sort((x, y) => order[x.outcome] - order[y.outcome] || (x.outcome === "correct" ? x.ms - y.ms : y.points - x.points));
  let n = 0;
  return rows.map(({ ms: _ms, ...r }) => ({ ...r, speed_rank: r.outcome === "correct" ? ++n : null }));
}

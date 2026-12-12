// Trivia Night result views built on the stored answers: per-question results and final standings.
// Everything is read from the database by the server. These only ever run after a question has closed
// (the reveal) or the game has ended, so they never leak an answer early.

import { getAdminClient, computeLeaderboard } from "./utils.ts";

type Admin = ReturnType<typeof getAdminClient>;

export type StandingEntry = {
  user_id: string;
  username: string;
  avatar_url: string | null;
  total_points: number;
  rank: number;
  correct: number;
};

export type QuestionResultRow = {
  user_id: string;
  username: string;
  avatar_url: string | null;
  outcome: "correct" | "wrong" | "none" | "pending";
  points: number;        // points earned or lost on this question
  total_points: number;  // running total after this question
  rank: number;
};

/** The leaderboard plus how many questions each player got right. Players who left are not listed. */
export async function computeStandings(admin: Admin, sessionId: string): Promise<StandingEntry[]> {
  const board = await computeLeaderboard(admin, sessionId);
  const { data: answers } = await admin.from("answers").select("user_id, is_correct").eq("session_id", sessionId).eq("is_correct", true);
  const correct = new Map<string, number>();
  for (const a of answers ?? []) correct.set(a.user_id, (correct.get(a.user_id) ?? 0) + 1);
  return board.map((e) => ({ ...e, correct: correct.get(e.user_id) ?? 0 }));
}

/** What every player did on one closed question, in leaderboard order. */
export async function computeQuestionResults(
  admin: Admin,
  sessionId: string,
  questionId: string,
  leaderboard: { user_id: string; username: string; avatar_url: string | null; total_points: number; rank: number }[]
): Promise<QuestionResultRow[]> {
  const { data: answers } = await admin
    .from("answers")
    .select("user_id, choice_index, answer_text, is_correct, points_awarded")
    .eq("session_id", sessionId)
    .eq("question_id", questionId);
  const byUser = new Map<string, any>((answers ?? []).map((a: any) => [a.user_id, a]));
  return leaderboard.map((e) => {
    const a = byUser.get(e.user_id);
    let outcome: QuestionResultRow["outcome"] = "none";
    if (a) {
      if (a.choice_index === null && a.answer_text === null && a.is_correct === false) outcome = "none";
      else if (a.is_correct === true) outcome = "correct";
      else if (a.is_correct === false) outcome = "wrong";
      else outcome = "pending";
    }
    return {
      user_id: e.user_id,
      username: e.username,
      avatar_url: e.avatar_url,
      outcome,
      points: a?.points_awarded ?? 0,
      total_points: e.total_points,
      rank: e.rank,
    };
  });
}

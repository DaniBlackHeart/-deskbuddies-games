// get-current-question
// Used when a member opens/refreshes the play page — hydrates them
// with the current question (answer-key stripped), the deadline,
// their own existing answer if any, and the current leaderboard.
// Realtime broadcasts handle live updates after that.

import {
  corsHeaders,
  jsonResponse,
  handleOptions,
  getAdminClient,
  requireMember,
  claimMemberSlot,
  computeLeaderboard,
  resolveWrongPenalty,
} from "../_shared/utils.ts";
import { readPot, type PotPayout } from "../_shared/roomPot.ts";
import { computeStandings, computeQuestionResults } from "../_shared/triviaResults.ts";

Deno.serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  const auth = await requireMember(req);
  if ("error" in auth) return auth.error;
  const { user } = auth;

  try {
    const body = await req.json();
    const { session_id, spectator } = body;
    if (!session_id) return jsonResponse({ error: "session_id is required" }, 400);

    const admin = getAdminClient();

    const { data: session } = await admin
      .from("trivia_sessions")
      .select("*")
      .eq("id", session_id)
      .single();

    if (!session) return jsonResponse({ error: "Session not found" }, 404);

    // Spectators watch read-only and should never show up in the
    // participant list, "who's answered," or standings.
    if (!spectator) {
      if (session.server_run) {
        // Server-run games: you get a seat in the lobby (trivia-play), never by
        // opening this page. No seat, or you left: you only get a status back.
        const { data: seat } = await admin
          .from("session_participants")
          .select("abandoned_at")
          .eq("session_id", session_id)
          .eq("user_id", user.id)
          .maybeSingle();
        if (!seat) return jsonResponse({ status: session.status, not_in_game: true, server_now_ms: Date.now() });
        if (seat.abandoned_at) {
          return jsonResponse({ status: session.status, abandoned: true, server_now_ms: Date.now() });
        }
      } else {
        const slotError = await claimMemberSlot(admin, { userId: user.id, game: "trivia", sessionId: session_id, role: "player" });
        if (slotError) return slotError;
        await admin
          .from("session_participants")
          .upsert({ session_id, user_id: user.id }, { onConflict: "session_id,user_id" });
      }
    }

    const leaderboard = await computeLeaderboard(admin, session_id);
    const pot = await readPot(admin, session_id, session.pot_buyin ?? 0, (session.pot_payout ?? "winner") as PotPayout);

    if (session.status === "ended") {
      // Same "was the whole question list actually finished" check as
      // end_session, so a reconnect after the fact still gets the right
      // results-screen sound.
      const { count: totalQuestions } = await admin
        .from("trivia_session_questions")
        .select("id", { count: "exact", head: true })
        .eq("session_id", session_id);
      const completed = (totalQuestions ?? 0) > 0 && session.current_question_index + 1 >= (totalQuestions ?? 0);
      const standings = await computeStandings(admin, session_id);
      const { data: myStake } = await admin
        .from("game_pot_stakes")
        .select("amount, status, payout")
        .eq("session_id", session_id)
        .eq("user_id", user.id)
        .maybeSingle();
      return jsonResponse({
        status: "ended",
        leaderboard: standings,
        standings,
        mode: session.mode,
        completed,
        total_questions: totalQuestions ?? 0,
        pot,
        my_stake: myStake ?? null,
        next_session_id: session.next_session_id ?? null,
        server_now_ms: Date.now(),
      });
    }

    if (session.current_question_index < 0 || !session.current_question_started_at) {
      return jsonResponse({
        status: session.status,
        question: null,
        leaderboard,
        pot,
        mode: session.mode,
        countdown_ends_ms: session.countdown_ends_at ? Date.parse(session.countdown_ends_at) : null,
        server_now_ms: Date.now(),
      });
    }

    const { data: question } = await admin
      .from("trivia_session_questions")
      .select("id, type, prompt, choices, points, penalty_points, time_limit_seconds, order_index")
      .eq("session_id", session_id)
      .eq("order_index", session.current_question_index)
      .single();

    const { count: totalQuestions } = await admin
      .from("trivia_session_questions")
      .select("id", { count: "exact", head: true })
      .eq("session_id", session_id);

    const { data: existingAnswer } = await admin
      .from("answers")
      .select("choice_index, answer_text, is_correct, points_awarded")
      .eq("session_id", session_id)
      .eq("question_id", question?.id)
      .eq("user_id", user.id)
      .maybeSingle();

    const deadline_ms =
      new Date(session.current_question_started_at).getTime() +
      (question?.time_limit_seconds ?? 0) * 1000;

    // Only while the answer is on screen (the reveal) does the key leave the server.
    let reveal: { correct_choice: number | null; accepted_answers: string[] | null; results?: unknown } | null = null;
    if (session.status === "grading" && question) {
      const { data: key } = await admin
        .from("trivia_session_questions")
        .select("correct_choice, accepted_answers")
        .eq("id", question.id)
        .eq("session_id", session_id)
        .maybeSingle();
      reveal = {
        correct_choice: key?.correct_choice ?? null,
        accepted_answers: key?.accepted_answers ?? null,
        results: await computeQuestionResults(admin, session_id, question.id, leaderboard),
      };
    }

    return jsonResponse({
      status: session.status,
      mode: session.mode,
      reveal,
      reveal_ends_ms: session.reveal_ends_at ? Date.parse(session.reveal_ends_at) : null,
      question: question
        ? {
            ...question,
            penalty_points: session.mode === "hard" ? resolveWrongPenalty(question) : 0,
            total_questions: totalQuestions ?? 0,
          }
        : null,
      deadline_ms,
      server_now_ms: Date.now(),
      existing_answer: existingAnswer
        ? {
            ...existingAnswer,
            // A no-show (auto-penalized, never actually answered) row has no
            // choice/text at all — flagged so the frontend shows "you didn't
            // answer" rather than "wrong answer" on reconnect.
            was_no_show:
              existingAnswer.choice_index === null &&
              existingAnswer.answer_text === null &&
              existingAnswer.is_correct === false,
          }
        : null,
      leaderboard,
      pot,
    });
  } catch (err) {
    console.error("get-current-question crashed", err);
    return jsonResponse({ error: "Unexpected server error" }, 500);
  }
});

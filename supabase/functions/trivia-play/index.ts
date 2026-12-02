// trivia-play
// Trivia Night with no human host. Any member starts a game, players tag
// themselves "ready", a 3-second countdown runs, and the SERVER paces every
// question. Nothing here trusts the browser: a player's browser only says
// "this is due" (the `advance` action) and the server checks its own stored
// deadlines before doing anything, so it can't be rushed or stalled by a
// client. The first valid call wins; later calls are harmless no-ops.
//
// Actions:
//   start_game    - open a lobby (picks the questions, takes the game's one lock)
//   join_lobby    - take a seat while the lobby is open
//   leave_lobby   - leave before the game starts (seat is freed)
//   set_ready     - tag / untag yourself; all ready + enough players = countdown
//   cancel_game   - the starter (or a MOD) cancels while still in the lobby
//   advance       - heartbeat + the pacer (countdown, end of question, reveal, next)
//   abandon       - leave mid-game: no rewards, can't rejoin
//
// Answers are graded in trivia-answer, and the correct answers only leave the
// server when a question closes (the reveal), exactly as before.

import {
  jsonResponse,
  handleOptions,
  getAdminClient,
  requireMember,
  computeLeaderboard,
  resolveWrongPenalty,
  resolveTimeoutPenalty,
  claimSessionLock,
  releaseSessionLock,
  claimMemberSlot,
  releaseMemberSlot,
  pickTriviaSessionQuestions,
  pickTriviaSessionQuestionsForSet,
} from "../_shared/utils.ts";
import { payGameRewards } from "../_shared/gameRewards.ts";

type Admin = ReturnType<typeof getAdminClient>;

// ---- Rules of the game (agreed 2 Dec 2026) ---------------------------------
const MIN_PLAYERS = 2;            // lobby stays locked until this many are in
const MAX_PLAYERS = 50;
const COUNTDOWN_MS = 3_000;       // after everyone is ready
const REVEAL_MS = 5_000;          // answer + standings shown before the next question
const ANSWER_GRACE_MS = 1_500;    // same latency allowance trivia-answer gives
const DROP_GRACE_MS = 2 * 60_000; // a dropped connection counts as leaving after this
const LOBBY_IDLE_MS = 10 * 60_000;
const GAME_IDLE_MS = 5 * 60_000;

function randomJoinCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no ambiguous chars
  return Array.from({ length: 6 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
}

async function broadcast(admin: Admin, sessionId: string, event: string, payload: unknown) {
  const channel = admin.channel(`trivia-session-${sessionId}`);
  await channel.send({ type: "broadcast", event, payload });
}

function toPublicQuestion(question: any, totalQuestions: number, mode: string) {
  return {
    id: question.id,
    type: question.type,
    prompt: question.prompt,
    choices: question.choices,
    points: question.points,
    penalty_points: mode === "hard" ? resolveWrongPenalty(question) : 0,
    time_limit_seconds: question.time_limit_seconds,
    order_index: question.order_index,
    total_questions: totalQuestions,
  };
}

const iso = (ms: number) => new Date(ms).toISOString();

async function activeRoster(admin: Admin, sessionId: string) {
  const { data } = await admin
    .from("session_participants")
    .select("user_id, ready, last_seen_at, abandoned_at")
    .eq("session_id", sessionId)
    .is("abandoned_at", null);
  return data ?? [];
}

/** Ends a session (finished or cancelled), frees the game's lock and everyone's seat. */
async function endSession(admin: Admin, sessionId: string, completed: boolean) {
  const { data: ended } = await admin
    .from("trivia_sessions")
    .update({ status: "ended", ended_at: iso(Date.now()), spectator_id: null })
    .eq("id", sessionId)
    .neq("status", "ended")
    .select("id")
    .maybeSingle();
  await releaseSessionLock(admin, sessionId);
  if (!ended) return; // somebody else already ended it
  if (completed) await payGameRewards(admin, "trivia", sessionId, { finished: true }); // played to the last question
  const leaderboard = await computeLeaderboard(admin, sessionId);
  await broadcast(admin, sessionId, "session_ended", { leaderboard, completed });
}

/** Closes the session if nobody has done anything for too long. Returns true if it closed. */
async function closeIfIdle(admin: Admin, session: any): Promise<boolean> {
  if (session.status === "ended") return false;
  const limit = session.status === "lobby" || session.status === "starting" ? LOBBY_IDLE_MS : GAME_IDLE_MS;
  const last = Date.parse(session.last_activity_at ?? session.created_at);
  if (Date.now() - last <= limit) return false;
  await endSession(admin, session.id, false);
  return true;
}

/** Puts a session back to an open lobby (someone un-readied, left, or dropped). */
async function cancelCountdown(admin: Admin, sessionId: string) {
  const { data } = await admin
    .from("trivia_sessions")
    .update({ status: "lobby", countdown_ends_at: null })
    .eq("id", sessionId)
    .eq("status", "starting")
    .select("id")
    .maybeSingle();
  if (data) await broadcast(admin, sessionId, "lobby_update", { started: false });
}

/** Starts the 3-second countdown if everyone is ready and enough players are in. */
async function maybeStartCountdown(admin: Admin, session: any) {
  const roster = await activeRoster(admin, session.id);
  const allReady = roster.length >= (session.min_players ?? MIN_PLAYERS) && roster.every((p) => p.ready);
  if (!allReady) return;
  const endsAt = Date.now() + COUNTDOWN_MS;
  const { data } = await admin
    .from("trivia_sessions")
    .update({ status: "starting", countdown_ends_at: iso(endsAt), last_activity_at: iso(Date.now()) })
    .eq("id", session.id)
    .eq("status", "lobby")
    .select("id")
    .maybeSingle();
  if (data) await broadcast(admin, session.id, "countdown_started", { ends_at_ms: endsAt });
}

/** Opens question `index`. `from` is the status we expect to be leaving (so only one caller wins). */
async function openQuestion(admin: Admin, session: any, index: number, from: "starting" | "grading") {
  const { data: questions } = await admin
    .from("trivia_session_questions")
    .select("*")
    .eq("session_id", session.id)
    .order("order_index", { ascending: true });
  if (!questions || index >= questions.length) {
    await endSession(admin, session.id, true);
    return;
  }
  const question = questions[index];
  const startedAt = Date.now();
  const patch: Record<string, unknown> = {
    current_question_index: index,
    current_question_started_at: iso(startedAt),
    status: "live",
    reveal_ends_at: null,
    last_activity_at: iso(startedAt),
  };
  if (from === "starting") {
    patch.started_at = iso(startedAt);
    patch.countdown_ends_at = null;
  }
  const { data: won } = await admin
    .from("trivia_sessions")
    .update(patch)
    .eq("id", session.id)
    .eq("status", from)
    .select("id")
    .maybeSingle();
  if (!won) return; // another player's browser got there first

  if (from === "starting") await broadcast(admin, session.id, "lobby_update", { started: true });
  await broadcast(admin, session.id, "question_started", {
    question: toPublicQuestion(question, questions.length, session.mode),
    deadline_ms: startedAt + question.time_limit_seconds * 1000,
  });
}

/** Time's up for the live question: mark non-answerers, show the answer, start the 5-second reveal. */
async function closeQuestion(admin: Admin, session: any, question: any) {
  const revealEnds = Date.now() + REVEAL_MS;
  const { data: won } = await admin
    .from("trivia_sessions")
    .update({ status: "grading", reveal_ends_at: iso(revealEnds), last_activity_at: iso(Date.now()) })
    .eq("id", session.id)
    .eq("status", "live")
    .select("id")
    .maybeSingle();
  if (!won) return;

  // Anyone still in the game who didn't answer is marked as not answering.
  // Chill mode: 0 points. Hard mode: the usual timeout penalty. An answer that
  // arrived in the last instant always wins over this (unique key + ignoreDuplicates).
  const [roster, { data: answered }] = await Promise.all([
    activeRoster(admin, session.id),
    admin.from("answers").select("user_id").eq("session_id", session.id).eq("question_id", question.id),
  ]);
  const answeredIds = new Set((answered ?? []).map((a: any) => a.user_id));
  const noShows = roster.filter((p) => !answeredIds.has(p.user_id));
  if (noShows.length > 0) {
    const penalty = session.mode === "hard" ? resolveTimeoutPenalty(question) : 0;
    await admin.from("answers").upsert(
      noShows.map((p) => ({
        session_id: session.id,
        question_id: question.id,
        user_id: p.user_id,
        choice_index: null,
        answer_text: null,
        is_correct: false,
        points_awarded: penalty ? -penalty : 0,
        response_ms: question.time_limit_seconds * 1000,
      })),
      { onConflict: "session_id,question_id,user_id", ignoreDuplicates: true }
    );
  }

  const leaderboard = await computeLeaderboard(admin, session.id);
  await broadcast(admin, session.id, "question_ended", {
    question_id: question.id,
    correct_choice: question.correct_choice ?? null,
    accepted_answers: question.accepted_answers ?? null,
    leaderboard,
    pending_manual_grades: 0,
    reveal_ends_ms: revealEnds,
  });
}

/** Marks players who went quiet for 2+ minutes as having left. */
async function sweepDropped(admin: Admin, session: any) {
  const cutoff = iso(Date.now() - DROP_GRACE_MS);
  if (session.status === "lobby" || session.status === "starting") {
    // Before the game starts a dropped player just loses their seat.
    const { data: gone } = await admin
      .from("session_participants")
      .delete()
      .eq("session_id", session.id)
      .lt("last_seen_at", cutoff)
      .select("user_id");
    for (const g of gone ?? []) {
      await releaseMemberSlot(admin, { userId: g.user_id, sessionId: session.id, slotKind: "active" });
    }
    if ((gone ?? []).length > 0 && session.status === "starting") await cancelCountdown(admin, session.id);
    return;
  }
  // In a game they're counted as having left: out of the standings, no rewards, can't rejoin.
  const { data: dropped } = await admin
    .from("session_participants")
    .update({ abandoned_at: iso(Date.now()), ready: false })
    .eq("session_id", session.id)
    .is("abandoned_at", null)
    .lt("last_seen_at", cutoff)
    .select("user_id");
  for (const d of dropped ?? []) {
    await releaseMemberSlot(admin, { userId: d.user_id, sessionId: session.id, slotKind: "active" });
  }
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
    const { action } = body;

    // ---------------------------------------------------------------------
    // Start a game
    // ---------------------------------------------------------------------
    if (action === "start_game") {
      const { question_set_id, mode } = body;
      const resolvedMode = mode === "hard" ? "hard" : "chill";

      // A leftover idle session shouldn't block a new one.
      const { data: lock } = await admin.from("active_session_lock").select("session_id").eq("game", "trivia").maybeSingle();
      if (lock) {
        const { data: old } = await admin.from("trivia_sessions").select("*").eq("id", lock.session_id).maybeSingle();
        if (old) await closeIfIdle(admin, old);
      }

      const picked = question_set_id
        ? await pickTriviaSessionQuestionsForSet(admin, question_set_id)
        : await pickTriviaSessionQuestions(admin);
      if (picked.length === 0) {
        return jsonResponse(
          { error: question_set_id ? "This question set has no questions yet" : "No questions available yet" },
          400
        );
      }

      const sessionId = crypto.randomUUID();
      const lockError = await claimSessionLock(admin, { game: "trivia", sessionId, hostId: user.id });
      if (lockError) return lockError;
      const slotError = await claimMemberSlot(admin, { userId: user.id, game: "trivia", sessionId, role: "player" });
      if (slotError) {
        await releaseSessionLock(admin, sessionId);
        return slotError;
      }

      let joinCode = randomJoinCode();
      for (let i = 0; i < 5; i++) {
        const { data: clash } = await admin.from("trivia_sessions").select("id").eq("join_code", joinCode).maybeSingle();
        if (!clash) break;
        joinCode = randomJoinCode();
      }

      // host_id keeps its old meaning in the table (who started it) but gives
      // that person no controls: every pacing action is the server's.
      const { data: session, error } = await admin
        .from("trivia_sessions")
        .insert({
          id: sessionId,
          question_set_id: question_set_id ?? null,
          host_id: user.id,
          status: "lobby",
          mode: resolvedMode,
          current_question_index: -1,
          join_code: joinCode,
          server_run: true,
          min_players: MIN_PLAYERS,
          last_activity_at: iso(Date.now()),
        })
        .select()
        .single();
      if (error) {
        await releaseSessionLock(admin, sessionId);
        return jsonResponse({ error: "Could not create the game" }, 500);
      }

      const { error: qError } = await admin
        .from("trivia_session_questions")
        .insert(picked.map((q: any) => ({ ...q, session_id: sessionId })));
      if (qError) {
        await admin.from("trivia_sessions").delete().eq("id", sessionId);
        await releaseSessionLock(admin, sessionId);
        return jsonResponse({ error: "Could not assemble the question list" }, 500);
      }

      await admin.from("session_participants").insert({ session_id: sessionId, user_id: user.id });
      return jsonResponse({ session });
    }

    // Everything else is about one existing session.
    const { session_id } = body;
    if (!session_id) return jsonResponse({ error: "session_id is required" }, 400);
    const { data: session } = await admin.from("trivia_sessions").select("*").eq("id", session_id).maybeSingle();
    if (!session) return jsonResponse({ error: "Game not found" }, 404);
    if (!session.server_run) return jsonResponse({ error: "This is an older game that can't be played any more" }, 409);

    const { data: me } = await admin
      .from("session_participants")
      .select("user_id, ready, abandoned_at")
      .eq("session_id", session_id)
      .eq("user_id", user.id)
      .maybeSingle();

    switch (action) {
      // -------------------------------------------------------------------
      case "join_lobby": {
        if (session.status === "ended") return jsonResponse({ error: "This game has ended" }, 409);
        if (me?.abandoned_at) {
          return jsonResponse({ error: "You left this game, so you can't rejoin it. You can join or start another once it ends." }, 409);
        }
        if (me) {
          await admin.from("session_participants").update({ last_seen_at: iso(Date.now()) }).eq("session_id", session_id).eq("user_id", user.id);
          return jsonResponse({ ok: true });
        }
        if (session.status !== "lobby") {
          return jsonResponse({ error: "This game has already started. You can watch it instead." }, 409);
        }
        if ((await activeRoster(admin, session_id)).length >= MAX_PLAYERS) {
          return jsonResponse({ error: `This game is full (${MAX_PLAYERS} players max)` }, 409);
        }
        const slotError = await claimMemberSlot(admin, { userId: user.id, game: "trivia", sessionId: session_id, role: "player" });
        if (slotError) return slotError;
        const { error } = await admin.from("session_participants").insert({ session_id, user_id: user.id });
        if (error) {
          await releaseMemberSlot(admin, { userId: user.id, sessionId: session_id, slotKind: "active" });
          return jsonResponse({ error: "Could not join" }, 500);
        }
        await admin.from("trivia_sessions").update({ last_activity_at: iso(Date.now()) }).eq("id", session_id);
        return jsonResponse({ ok: true });
      }

      // -------------------------------------------------------------------
      case "leave_lobby": {
        if (!["lobby", "starting"].includes(session.status)) {
          return jsonResponse({ error: "The game has started. Use Leave game instead." }, 409);
        }
        if (!me) return jsonResponse({ ok: true });
        await admin.from("session_participants").delete().eq("session_id", session_id).eq("user_id", user.id);
        await releaseMemberSlot(admin, { userId: user.id, sessionId: session_id, slotKind: "active" });
        const left = await activeRoster(admin, session_id);
        if (left.length === 0) {
          await endSession(admin, session_id, false);
        } else if (session.status === "starting") {
          await cancelCountdown(admin, session_id);
        }
        return jsonResponse({ ok: true });
      }

      // -------------------------------------------------------------------
      case "set_ready": {
        if (!me || me.abandoned_at) return jsonResponse({ error: "You're not in this game" }, 403);
        if (!["lobby", "starting"].includes(session.status)) {
          return jsonResponse({ error: "The game has already started" }, 409);
        }
        const ready = body.ready === true;
        await admin
          .from("session_participants")
          .update({ ready, last_seen_at: iso(Date.now()) })
          .eq("session_id", session_id)
          .eq("user_id", user.id);
        await admin.from("trivia_sessions").update({ last_activity_at: iso(Date.now()) }).eq("id", session_id);
        if (!ready && session.status === "starting") await cancelCountdown(admin, session_id);
        if (ready && session.status === "lobby") await maybeStartCountdown(admin, session);
        return jsonResponse({ ok: true });
      }

      // -------------------------------------------------------------------
      case "cancel_game": {
        if (!["lobby", "starting"].includes(session.status)) {
          return jsonResponse({ error: "A game that has started can't be cancelled. Players can leave it instead." }, 409);
        }
        if (session.host_id !== user.id && !profile.is_mod) {
          return jsonResponse({ error: "Only the member who started this game can cancel it" }, 403);
        }
        await endSession(admin, session_id, false);
        return jsonResponse({ ok: true });
      }

      // -------------------------------------------------------------------
      case "abandon": {
        if (["lobby", "starting"].includes(session.status)) {
          // Nothing to lose yet: same as leaving the lobby.
          if (me) {
            await admin.from("session_participants").delete().eq("session_id", session_id).eq("user_id", user.id);
            await releaseMemberSlot(admin, { userId: user.id, sessionId: session_id, slotKind: "active" });
            const left = await activeRoster(admin, session_id);
            if (left.length === 0) await endSession(admin, session_id, false);
            else if (session.status === "starting") await cancelCountdown(admin, session_id);
          }
          return jsonResponse({ ok: true });
        }
        if (session.status === "ended" || !me || me.abandoned_at) return jsonResponse({ ok: true });
        await admin
          .from("session_participants")
          .update({ abandoned_at: iso(Date.now()), ready: false })
          .eq("session_id", session_id)
          .eq("user_id", user.id);
        await releaseMemberSlot(admin, { userId: user.id, sessionId: session_id, slotKind: "active" });
        await admin.from("trivia_sessions").update({ last_activity_at: iso(Date.now()) }).eq("id", session_id);
        if ((await activeRoster(admin, session_id)).length === 0) {
          await endSession(admin, session_id, false);
        } else {
          const leaderboard = await computeLeaderboard(admin, session_id);
          await broadcast(admin, session_id, "leaderboard_update", { leaderboard });
        }
        return jsonResponse({ ok: true });
      }

      // -------------------------------------------------------------------
      // Heartbeat + pacer. Safe to call as often as you like: it only acts when
      // something is actually due, and only one caller's change takes effect.
      // Spectators call it too (they have no seat, so only the pacing runs).
      case "advance": {
        let s = session;
        if (me && !me.abandoned_at) {
          await admin
            .from("session_participants")
            .update({ last_seen_at: iso(Date.now()) })
            .eq("session_id", session_id)
            .eq("user_id", user.id);
        }
        if (s.status === "ended") return jsonResponse({ status: "ended", index: s.current_question_index });
        if (await closeIfIdle(admin, s)) return jsonResponse({ status: "ended", index: s.current_question_index });

        await sweepDropped(admin, s);
        ({ data: s } = await admin.from("trivia_sessions").select("*").eq("id", session_id).single());
        if (s.status === "ended") return jsonResponse({ status: "ended", index: s.current_question_index });

        if ((s.status === "live" || s.status === "grading") && (await activeRoster(admin, session_id)).length === 0) {
          await endSession(admin, session_id, false);
          return jsonResponse({ status: "ended", index: s.current_question_index });
        }
        if ((s.status === "lobby" || s.status === "starting") && (await activeRoster(admin, session_id)).length === 0) {
          await endSession(admin, session_id, false);
          return jsonResponse({ status: "ended", index: s.current_question_index });
        }

        const now = Date.now();
        if (s.status === "starting" && s.countdown_ends_at && now >= Date.parse(s.countdown_ends_at)) {
          const roster = await activeRoster(admin, session_id);
          if (roster.length >= (s.min_players ?? MIN_PLAYERS) && roster.every((p) => p.ready)) {
            await openQuestion(admin, s, 0, "starting");
          } else {
            await cancelCountdown(admin, session_id);
          }
        } else if (s.status === "live" && s.current_question_started_at) {
          const { data: question } = await admin
            .from("trivia_session_questions")
            .select("*")
            .eq("session_id", session_id)
            .eq("order_index", s.current_question_index)
            .maybeSingle();
          if (question) {
            const deadline = Date.parse(s.current_question_started_at) + question.time_limit_seconds * 1000;
            if (now >= deadline + ANSWER_GRACE_MS) await closeQuestion(admin, s, question);
          }
        } else if (s.status === "grading" && s.reveal_ends_at && now >= Date.parse(s.reveal_ends_at)) {
          await openQuestion(admin, s, s.current_question_index + 1, "grading");
        }

        const { data: after } = await admin.from("trivia_sessions").select("status, current_question_index").eq("id", session_id).single();
        return jsonResponse({ status: after?.status ?? "ended", index: after?.current_question_index ?? -1, server_now_ms: Date.now() });
      }

      default:
        return jsonResponse({ error: `Unknown action: ${action}` }, 400);
    }
  } catch (err) {
    console.error("trivia-play crashed", err);
    return jsonResponse({ error: "Unexpected server error" }, 500);
  }
});

import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { supabase, invokeFunction } from "../../lib/supabaseClient";
import { useTriviaPacer } from "../../lib/useTriviaPacer";
import { useAuth } from "../../contexts/AuthContext";
import Timer from "../../components/Timer";
import { recordServerTime, correctedNow } from "../../lib/clockSync";
import Leaderboard from "../../components/Leaderboard";
import AnswerInput from "../../components/AnswerInput";
import TriviaRulesModal from "../../components/TriviaRulesModal";
import AppHeader from "../../components/AppHeader";
import BuddySprite from "../../components/BuddySprite";
import GameRail, { Face, type RailPlayer } from "../../components/GameRail";
import PotPanel from "../../components/PotPanel";
import RoomChat from "../../components/RoomChat";
import GameHallOfFame from "../../components/GameHallOfFame";
import { useRoomPresence } from "../../lib/useRoomPresence";
import { formatDeskbits } from "../../lib/roomPot";
import { lobbyMusic, sounds } from "../../lib/sounds";
import type { LeaderboardEntry, PublicQuestion, RoomPot, SessionEvent, TriviaQuestionResult, TriviaStanding } from "../../types";

type Phase = "loading" | "waiting" | "question" | "ended" | "left";

export default function TriviaPlayPage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const { profile } = useAuth();
  // "Watch the game" from the lobby opens this page as a spectator: read-only, no answers, never in the standings.
  const [searchParams] = useSearchParams();
  const spectator = searchParams.get("watch") === "1";

  const [phase, setPhase] = useState<Phase>("loading");
  const [hostId, setHostId] = useState<string | null>(null); // who started the game
  const [question, setQuestion] = useState<PublicQuestion | null>(null);
  const [deadlineMs, setDeadlineMs] = useState<number | null>(null);
  const [revealed, setRevealed] = useState<{
    correctChoice: number | null;
    acceptedAnswers: string[] | null;
  } | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [myChoice, setMyChoice] = useState<number | undefined>(undefined);
  const [myText, setMyText] = useState<string | undefined>(undefined);
  const [myResult, setMyResult] = useState<{ isCorrect: boolean | null; points: number } | null>(
    null
  );
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [timeExpired, setTimeExpired] = useState(false);
  const [mode, setMode] = useState<"chill" | "hard">("chill");
  const [wasNoShow, setWasNoShow] = useState(false);
  const [sessionCompleted, setSessionCompleted] = useState(false);
  const [showRules, setShowRules] = useState(false);
  const [revealEndsMs, setRevealEndsMs] = useState<number | null>(null);
  const [countdownMs, setCountdownMs] = useState<number | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [results, setResults] = useState<TriviaQuestionResult[] | null>(null);
  const [standings, setStandings] = useState<TriviaStanding[]>([]);
  const [pot, setPot] = useState<RoomPot | null>(null);
  const [totalQuestions, setTotalQuestions] = useState(0);
  const [myStake, setMyStake] = useState<{ amount: number; status: string; payout: number } | null>(null);
  const [playAgainBusy, setPlayAgainBusy] = useState(false);
  const [playAgainError, setPlayAgainError] = useState<string | null>(null);
  const revealedRef = useRef(false);
  const indexRef = useRef(-1);
  const questionStartRef = useRef<number>(0);
  const currentQuestionIdRef = useRef<string | null>(null);

  async function hydrate() {
    const { data, error } = await supabase.functions.invoke("get-current-question", {
      body: { session_id: sessionId, spectator },
    });
    if (error) {
      console.error(error);
      return;
    }
    recordServerTime(data.server_now_ms);
    if (data.pot) setPot(data.pot);
    if (data.abandoned) {
      setPhase("left");
      return;
    }
    if (data.not_in_game) {
      // No seat in this game: back to the lobby page, which explains why.
      navigate("/trivia", { replace: true });
      return;
    }
    setMode(data.mode === "hard" ? "hard" : "chill");
    if (data.status === "ended") {
      setLeaderboard(data.leaderboard ?? []);
      setStandings(data.standings ?? []);
      setTotalQuestions(data.total_questions ?? 0);
      setMyStake(data.my_stake ?? null);
      setSessionCompleted(Boolean(data.completed));
      setPhase("ended");
      return;
    }
    setLeaderboard(data.leaderboard ?? []);
    if (!data.question) {
      if (data.status === "lobby") {
        navigate("/trivia", { replace: true });
        return;
      }
      setCountdownMs(data.countdown_ends_ms ?? null);
      setPhase("waiting");
      return;
    }
    setCountdownMs(null);
    setQuestion(data.question);
    currentQuestionIdRef.current = data.question.id;
    setDeadlineMs(data.deadline_ms);
    questionStartRef.current = data.deadline_ms - data.question.time_limit_seconds * 1000;
    if (data.existing_answer) {
      setMyChoice(data.existing_answer.choice_index ?? undefined);
      setMyText(data.existing_answer.answer_text ?? undefined);
      setMyResult({
        isCorrect: data.existing_answer.is_correct,
        points: data.existing_answer.points_awarded,
      });
      setWasNoShow(Boolean(data.existing_answer.was_no_show));
    } else {
      setMyChoice(undefined);
      setMyText(undefined);
      setMyResult(null);
      setWasNoShow(false);
    }
    setTimeExpired(data.status === "grading" || (data.deadline_ms ? correctedNow() > data.deadline_ms : false));
    indexRef.current = data.question.order_index;
    setPhase("question");
    if (data.status === "grading") {
      // Reconnected during the reveal: the server hands back the answer for it.
      setRevealed({
        correctChoice: data.reveal?.correct_choice ?? null,
        acceptedAnswers: data.reveal?.accepted_answers ?? null,
      });
      revealedRef.current = true;
      setRevealEndsMs(data.reveal_ends_ms ?? null);
      setResults(data.reveal?.results ?? null);
    } else {
      setRevealed(null);
      setResults(null);
      revealedRef.current = false;
      setRevealEndsMs(null);
    }
  }

  useEffect(() => {
    if (!sessionId) return;
    hydrate();
    supabase
      .from("trivia_sessions")
      .select("host_id")
      .eq("id", sessionId)
      .maybeSingle()
      .then(({ data }) => setHostId((data?.host_id as string | undefined) ?? null));

    const channel = supabase
      .channel(`trivia-session-${sessionId}`)
      .on("broadcast", { event: "question_started" }, ({ payload }: { payload: SessionEvent & { type: "question_started" } }) => {
        setQuestion(payload.question);
        currentQuestionIdRef.current = payload.question.id;
        indexRef.current = payload.question.order_index;
        revealedRef.current = false;
        setRevealEndsMs(null);
        setCountdownMs(null);
        setDeadlineMs(payload.deadline_ms);
        questionStartRef.current = payload.deadline_ms - payload.question.time_limit_seconds * 1000;
        setMyChoice(undefined);
        setMyText(undefined);
        setMyResult(null);
        setWasNoShow(false);
        setRevealed(null);
        setSubmitError(null);
        setTimeExpired(false);
        setResults(null);
        setPhase("question");
        sounds.questionFlash();
      })
      .on("broadcast", { event: "question_ended" }, ({ payload }: { payload: SessionEvent & { type: "question_ended" } }) => {
        setRevealed({ correctChoice: payload.correct_choice, acceptedAnswers: payload.accepted_answers });
        revealedRef.current = true;
        setRevealEndsMs(payload.reveal_ends_ms ?? null);
        setLeaderboard(payload.leaderboard);
        setResults(payload.results ?? null);
      })
      .on("broadcast", { event: "leaderboard_update" }, ({ payload }: { payload: SessionEvent & { type: "leaderboard_update" } }) => {
        setLeaderboard(payload.leaderboard);
      })
      .on("broadcast", { event: "player_removed" }, ({ payload }: { payload: { user_id: string } }) => {
        if (payload.user_id === profile?.id) hydrate(); // the server now answers "you're out"
      })
      .on("broadcast", { event: "answer_graded" }, ({ payload }: { payload: SessionEvent & { type: "answer_graded" } }) => {
        // Only react if this is a verdict on OUR OWN answer to the question
        // currently on screen — a MOD grading someone else's answer, or an
        // old question's pending answer, shouldn't touch our current state.
        // Uses a ref (not the `question` state) because this listener closure
        // is set up once and would otherwise only ever see its initial value.
        if (payload.user_id === profile?.id && payload.question_id === currentQuestionIdRef.current) {
          setMyResult({ isCorrect: payload.is_correct, points: payload.points_awarded });
        }
      })
      .on("broadcast", { event: "session_ended" }, ({ payload }: { payload: SessionEvent & { type: "session_ended" } }) => {
        setLeaderboard(payload.leaderboard);
        if (payload.standings) setStandings(payload.standings);
        if (payload.pot) setPot(payload.pot);
        setTotalQuestions(payload.total_questions ?? 0);
        setSessionCompleted(payload.completed);
        setPhase("ended");
        hydrate(); // picks up your own stake and the "play again" state
      })
      .on("broadcast", { event: "lobby_update" }, ({ payload }: { payload: SessionEvent & { type: "lobby_update" } }) => {
        if (payload.started) sounds.sessionStart();
        hydrate();
      })
      .on("broadcast", { event: "countdown_started" }, ({ payload }: { payload: SessionEvent & { type: "countdown_started" } }) => {
        setCountdownMs(payload.ends_at_ms);
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  // Lobby BGM — plays only while sitting on the "waiting for the host"
  // screen, stops the instant the first question starts (or on unmount).
  useEffect(() => {
    if (phase === "waiting") {
      lobbyMusic.start();
    } else {
      lobbyMusic.stop();
    }
    return () => lobbyMusic.stop();
  }, [phase]);

  // The server runs the game; this page just says when a step is due. Time's
  // up -> (brief grace for slow connections) -> the answer is shown for 5
  // seconds -> the next question. Anyone's browser can trigger it.
  const dueMs: number | null =
    phase === "waiting" && countdownMs
      ? countdownMs
      : phase === "question" && !revealed && deadlineMs
      ? deadlineMs + 1600
      : phase === "question" && revealed && revealEndsMs
      ? revealEndsMs
      : null;
  useTriviaPacer(phase === "loading" || phase === "ended" || phase === "left" ? undefined : sessionId, dueMs, (r) => {
    if (r.status === "ended") {
      hydrate();
    } else if (r.status === "grading" && !revealedRef.current) {
      hydrate();
    } else if (r.status === "live" && (revealedRef.current || r.index !== indexRef.current)) {
      hydrate();
    }
  });

  async function handlePlayAgain() {
    if (!sessionId) return;
    setPlayAgainBusy(true);
    setPlayAgainError(null);
    const { error: err } = await invokeFunction("trivia-play", { action: "play_again", session_id: sessionId });
    setPlayAgainBusy(false);
    if (err) {
      setPlayAgainError(err);
      return;
    }
    navigate("/trivia");
  }

  async function handleLeave() {
    if (spectator) {
      navigate("/games");
      return;
    }
    if (!sessionId) return;
    if (!window.confirm("Leave this game? You won't be able to rejoin it, and you won't earn rewards for it.")) return;
    setLeaving(true);
    await invokeFunction("trivia-play", { action: "abandon", session_id: sessionId });
    navigate("/games");
  }

  // Correct/wrong/no-answer sound — fires once per question, right as the
  // reveal (correct answer + standings) appears. A typed answer still
  // pending a MOD's manual grade has isCorrect === null and gets no sound
  // until it's actually graded.
  const playedResultForRef = useRef<string | null>(null);
  useEffect(() => {
    if (!revealed || !question || spectator) return;
    if (playedResultForRef.current === question.id) return;
    if (wasNoShow || myResult == null) {
      playedResultForRef.current = question.id;
      sounds.noAnswer();
      return;
    }
    if (myResult.isCorrect === null) return; // pending manual grade — no sound yet
    playedResultForRef.current = question.id;
    if (myResult.isCorrect) sounds.correct();
    else sounds.wrong();
  }, [revealed, myResult, question, wasNoShow, spectator]);

  // Session-end sound on the final results screen — a "set finished" or
  // "ended early" intro, then top 3 get the winner sound, everyone else
  // gets the loser sound.
  const playedEndSoundRef = useRef(false);
  const latestEndDataRef = useRef({ leaderboard, myId: profile?.id });
  latestEndDataRef.current = { leaderboard, myId: profile?.id };
  useEffect(() => {
    if (phase !== "ended" || playedEndSoundRef.current || spectator) return;
    playedEndSoundRef.current = true;
    // The intro (finished vs. cut short) always plays. The winner/loser
    // follow-up only plays if we can actually tell — read from a ref
    // rather than closing over `leaderboard` directly, since this runs
    // after playSessionEnd's delay and the leaderboard may have arrived
    // after this effect fired.
    sounds.playSessionEnd(sessionCompleted, () => {
      const { leaderboard: lb, myId } = latestEndDataRef.current;
      const mine = lb.find((e) => e.user_id === myId);
      if (!mine) return; // no scored answers — no personal outcome to announce
      if (mine.rank <= 3) sounds.winner();
      else sounds.loser();
    });
  }, [phase, sessionCompleted, spectator]);

  async function handleSubmit(payload: { choiceIndex?: number; answerText?: string }) {
    if (!question || !sessionId) return;
    setSubmitError(null);
    setMyChoice(payload.choiceIndex);
    setMyText(payload.answerText);
    setWasNoShow(false);

    const responseMs = Math.max(0, Date.now() - questionStartRef.current);

    const { data, error } = await supabase.functions.invoke("trivia-answer", {
      body: {
        session_id: sessionId,
        question_id: question.id,
        choice_index: payload.choiceIndex,
        answer_text: payload.answerText,
        response_ms: responseMs,
      },
    });

    if (error || data?.error) {
      setSubmitError(data?.error ?? "Couldn't submit your answer. It may be too late.");
      return;
    }

    setMyResult({ isCorrect: data.is_correct, points: data.points_awarded });
  }

  const present = useRoomPresence(
    "trivia",
    sessionId,
    profile ? { id: profile.id, name: profile.username, avatar: profile.avatar_url ?? null, role: spectator ? "watcher" : "player" } : null
  );
  const watchers = present.filter((u) => u.role === "watcher").map((u) => ({ id: u.id, name: u.name, avatar: u.avatar }));

  if (phase === "loading") {
    return (
      <div className="center-screen">
        <div className="spinner" />
      </div>
    );
  }

  if (phase === "waiting") {
    return (
      <div className="center-screen">
        <div className="card container--narrow text-center">
          <div style={{ fontSize: "2.5rem" }}>🍿</div>
          <h1>Get comfy!</h1>
          <p className="text-muted">The first question is about to start…</p>
        </div>
      </div>
    );
  }

  if (phase === "left") {
    return (
      <div className="center-screen">
        <div className="card container--narrow text-center">
          <h1>You&apos;re out of this game</h1>
          <p className="text-muted">
            You can't rejoin it, and it won't earn you rewards. You can join or start another game once it ends.
          </p>
          <button className="btn btn-primary" onClick={() => navigate("/games")}>
            Back to games
          </button>
        </div>
      </div>
    );
  }

  // Same score = same place (a tie), so "1st" is never given to one of two players who finished level.
  const placeOf = (e: { total_points: number }) => 1 + leaderboard.filter((o) => o.total_points > e.total_points).length;
  // The starter (while still playing) or a MOD can remove people during the game.
  const canRemove = phase === "question" && (!!profile?.is_mod || (!spectator && !!hostId && hostId === profile?.id));

  async function handleRemove(id: string, name: string) {
    if (!window.confirm(`Remove ${name} from this game? They can't rejoin it. Any buy-in goes back to them.`)) return;
    const { error: err } = await invokeFunction("trivia-play", { action: "remove_player", session_id: sessionId, target_user_id: id });
    if (err) window.alert(err);
  }

  const railPlayers: RailPlayer[] = leaderboard.map((e) => ({
    removable: canRemove && e.user_id !== profile?.id,
    id: e.user_id,
    name: e.user_id === profile?.id ? `${e.username} (you)` : e.username,
    avatar: e.avatar_url,
    status: phase === "ended" ? (placeOf(e) === 1 && e.total_points > 0 ? "1st · winner" : ordinal(placeOf(e))) : `${e.total_points} pts`,
    tone: placeOf(e) === 1 && e.total_points > 0 ? "win" : "muted",
  }));
  const top = leaderboard[0]?.total_points ?? 0;
  const leaders = top > 0 ? leaderboard.filter((e) => e.total_points === top) : [];
  const leader = leaders[0];
  const names: Record<string, string> = Object.fromEntries(leaderboard.map((e) => [e.user_id, e.username]));
  const buyin = pot?.buyin ?? 0;
  const lockedChat = phase === "question" && !revealed;

  const rail = (
    <GameRail game="trivia" players={railPlayers} sessionId={sessionId} canReport={!spectator} watchers={watchers} onRemove={handleRemove}>
      <PotPanel
        phase={phase === "ended" ? "over" : "play"}
        buyin={buyin}
        payout={pot?.payout ?? "winner"}
        pot={pot}
        names={names}
        myId={profile?.id}
        myStake={myStake}
      />
      {sessionId && (
        <RoomChat
          game="trivia"
          sessionId={sessionId}
          locked={lockedChat}
          clearNote={phase === "ended" ? "Clears in 2 min" : "Clears when the game ends"}
        />
      )}
    </GameRail>
  );

  if (phase === "ended") {
    const rows: (TriviaStanding | (LeaderboardEntry & { correct?: undefined }))[] = standings.length > 0 ? standings : leaderboard;
    const potToWinner = !!pot?.settled && leaders.some((w) => pot.paid_out.some((p) => p.user_id === w.user_id));
    const lead = sessionCompleted && totalQuestions > 0 ? `after ${totalQuestions} questions` : "when the game ended";
    const winnerLine =
      leaders.length > 1
        ? `Tied for the lead ${lead} with ${top} points${potToWinner ? " and share the table pot" : ""}.`
        : `Led ${lead} with ${top} points${potToWinner ? (pot?.payout === "top3" ? " and takes the biggest share of the table pot" : " and takes the table pot") : ""}.`;
    return (
      <div className="app-shell">
        <AppHeader />
        <div className="container">
          <div className="ur-grid">
            <div className="ur-main">
              <div className="up-bar">
                <div className="up-chips">
                  <button className="btn btn-secondary btn-sm" onClick={() => setShowRules(true)}>
                    ❓ Rules
                  </button>
                </div>
                <span className="up-chip">Game over</span>
              </div>
              {showRules && <TriviaRulesModal onClose={() => setShowRules(false)} />}
              <section className="ug-win" aria-live="polite">
                <span className="ug-win__chip">{leader ? "Game winner" : "Game over"}</span>
                {leader ? (
                  <>
                    <h1 className="ug-win__name">{leaders.map((w) => w.username).join(" & ")}</h1>
                    <p className="text-muted" style={{ margin: 0 }}>{winnerLine}</p>
                  </>
                ) : (
                  <>
                    <h1 className="ug-win__name">Game over</h1>
                    <p className="text-muted" style={{ margin: 0 }}>
                      Nobody scored in this game.{pot?.refunded ? " The table pot was refunded." : ""}
                    </p>
                  </>
                )}
                <p className="text-muted t-body-sm" style={{ margin: 0 }}>This chat clears in 2 minutes</p>
              </section>
              <div className="ul-pair">
                <section className="ul-card" aria-labelledby="tg-standings">
                  <h2 className="t-h2" id="tg-standings" style={{ margin: 0 }}>Final standings</h2>
                  {rows.length === 0 ? (
                    <p className="text-muted" style={{ margin: 0 }}>No scores yet.</p>
                  ) : (
                    <ol className="ug-rows">
                      {rows.map((e) => (
                        <li key={e.user_id} className={"ug-row" + (placeOf(e) === 1 && e.total_points > 0 ? " ug-row--win" : "")}>
                          <Face name={e.username} avatar={e.avatar_url} />
                          <span className="ug-row__name">{e.user_id === profile?.id ? `${e.username} (you)` : e.username}</span>
                          <span className="text-muted">{e.correct !== undefined ? `${e.correct} correct · ` : ""}{e.total_points} pts</span>
                          <span className="ug-row__rank" style={{ textAlign: "right" }}>{ordinal(placeOf(e))}</span>
                        </li>
                      ))}
                    </ol>
                  )}
                  <p className="text-muted t-body-sm" style={{ margin: 0 }}>Everyone who stayed until the end took part. Leaving early earns nothing.</p>
                  <div className="ul-actions">
                    {!spectator && (
                      <button className="btn btn-primary" disabled={playAgainBusy} onClick={handlePlayAgain}>
                        {playAgainBusy ? <span className="spinner" /> : "Play again"}
                      </button>
                    )}
                    <button className="btn btn-ghost btn-sm" onClick={() => navigate("/trivia")}>Back to the lobby</button>
                    <button className="btn btn-ghost btn-sm" onClick={() => navigate("/games")}>Back to Reality Break</button>
                  </div>
                  {playAgainError && <p className="error-text" role="alert" style={{ margin: 0 }}>{playAgainError}</p>}
                  {!spectator && myStake?.status === "paid" && myStake.payout > 0 && (
                    <p className="text-muted t-body-sm" style={{ margin: 0 }}>You received {formatDeskbits(myStake.payout)} deskbits from the table pot.</p>
                  )}
                </section>
                <GameHallOfFame game="trivia" gameName="Trivia Night" myId={profile?.id} refreshKey={`${sessionId}-over`} />
              </div>
            </div>
            {rail}
          </div>
        </div>
      </div>
    );
  }

  if (!question) return null;

  const answered = myChoice !== undefined || myText !== undefined;
  const typeLabel = question.type === "multiple_choice" ? "Multiple choice" : "Typed answer";

  return (
    <div className="app-shell">
      <AppHeader />
      <div className="container">
        <div className="ur-grid">
          <div className="ur-main">
            <div className="up-bar">
              <div className="up-chips">
                <button className="btn btn-ghost btn-sm" disabled={leaving} onClick={handleLeave}>
                  {spectator ? "Stop watching" : "Leave game"}
                </button>
                <button className="btn btn-secondary btn-sm" onClick={() => setShowRules(true)}>
                  ❓ Rules
                </button>
              </div>
              <span className="up-chip">Question {question.order_index + 1} of {question.total_questions}</span>
            </div>

            <div className="up-chips">
              <span className="up-chip">{typeLabel}</span>
              {!revealed && deadlineMs && <Timer deadline={deadlineMs} onExpire={() => setTimeExpired(true)} />}
              {mode === "hard" && (
                <span className="up-chip">+{question.points} right · −{question.penalty_points} wrong · −{Math.round(question.points * 0.25)} no answer</span>
              )}
            </div>

            {showRules && <TriviaRulesModal onClose={() => setShowRules(false)} />}

            {!revealed && (
              <section className="tq-card" aria-label="Question">
                <div className="tq-host">
                  <BuddySprite id="foundie" found size={64} />
                  <p className="tq-host__bubble" style={{ margin: 0 }}>
                    {question.type === "multiple_choice"
                      ? "Pick before the timer runs out. Your answer locks when you tap it."
                      : "Type your answer before the timer runs out. It locks when you submit."}
                  </p>
                </div>
                <h2 className="tq-prompt">{question.prompt}</h2>
                {spectator ? (
                  <p className="text-muted" role="status" style={{ margin: 0 }}>
                    You're watching this game. {timeExpired ? "Time's up!" : "Players are answering now."}
                  </p>
                ) : (
                  <>
                    <AnswerInput
                      question={question}
                      disabled={timeExpired}
                      onSubmit={handleSubmit}
                      submittedChoice={myChoice}
                      submittedText={myText}
                    />
                    {answered && !submitError && (
                      <p className="text-muted" role="status" style={{ margin: 0 }}>Answer locked in! Waiting for the reveal…</p>
                    )}
                    {timeExpired && !answered && <p className="text-muted" role="status" style={{ margin: 0 }}>Time's up!</p>}
                    {submitError && <p className="error-text" role="alert" style={{ margin: 0 }}>{submitError}</p>}
                  </>
                )}
              </section>
            )}

            {revealed && (
              <>
                <section className="ug-win" aria-live="polite">
                  <span className="ug-win__chip">Question {question.order_index + 1} leader</span>
                  {leader ? (
                    <>
                      <h2 className="ug-win__name">{leaders.map((w) => w.username).join(" & ")}</h2>
                      <p className="text-muted" style={{ margin: 0 }}>
                        {results?.find((r) => r.user_id === leader.user_id)?.outcome === "correct" ? "Answered right and now leads" : leaders.length > 1 ? "Level at the top" : "Leads"} with {leader.total_points} points.
                      </p>
                    </>
                  ) : (
                    <p className="text-muted" style={{ margin: 0 }}>No scores yet.</p>
                  )}
                  {revealEndsMs && <NextIn endsMs={revealEndsMs} label="Next question" />}
                </section>

                <section className="ul-card" aria-labelledby="tr-h">
                  <h2 className="t-h2" id="tr-h" style={{ margin: 0 }}>Question {question.order_index + 1} results</h2>
                  <p style={{ margin: 0, fontWeight: 700 }}>{question.prompt}</p>
                  {results && results.length > 0 ? (
                    <ol className="ug-rows">
                      {results.map((r) => {
                        const mine = r.user_id === profile?.id;
                        const lead = r.total_points === top && top > 0;
                        const delta = mode === "hard" && r.points !== 0 ? ` (${r.points > 0 ? "+" : "−"}${Math.abs(r.points)})` : "";
                        const what =
                          r.outcome === "correct" ? "Right answer"
                          : r.outcome === "wrong" ? "Wrong answer"
                          : r.outcome === "pending" ? "Waiting for a manual check"
                          : mine ? "You didn't answer in time" : "Didn't answer in time";
                        return (
                          <li key={r.user_id} className={"ug-row" + (lead ? " ug-row--win" : "")}>
                            <Face name={r.username} avatar={r.avatar_url} />
                            <span className="ug-row__name">{mine ? `${r.username} (you)` : r.username}</span>
                            <span className="text-muted">{what}{delta}</span>
                            <span className="ug-row__rank" style={{ textAlign: "right", minWidth: 72 }}>{lead ? "Leader" : `${r.total_points} pts`}</span>
                          </li>
                        );
                      })}
                    </ol>
                  ) : (
                    <Leaderboard entries={leaderboard} highlightUserId={profile?.id} />
                  )}
                  {question.type === "multiple_choice" && revealed.correctChoice !== null && question.choices && (
                    <p className="text-muted" style={{ margin: 0 }}>The correct answer was <strong>{question.choices[revealed.correctChoice]}</strong>.</p>
                  )}
                  {question.type === "typed" && revealed.acceptedAnswers && (
                    <p className="text-muted" style={{ margin: 0 }}>Accepted answers: <strong>{revealed.acceptedAnswers.join(", ")}</strong></p>
                  )}
                </section>
              </>
            )}

            <div className="up-how">
              <span className="up-how__title">How it works</span>
              <span className="up-how__text">Pick an answer or type it in before the timer ends. Typed answers must match exactly.</span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowRules(true)}>Full rules</button>
            </div>
          </div>
          {rail}
        </div>
      </div>
    </div>
  );
}

function ordinal(n: number) {
  const v = n % 100;
  return `${n}${["th", "st", "nd", "rd"][v >= 11 && v <= 13 ? 0 : n % 10 > 3 ? 0 : n % 10]}`;
}

/** "Next question in 5 seconds" with a bar that drains. Server time, so everyone sees the same count. */
function NextIn({ endsMs, label }: { endsMs: number; label: string }) {
  const [now, setNow] = useState(() => correctedNow());
  useEffect(() => {
    const t = window.setInterval(() => setNow(correctedNow()), 250);
    return () => window.clearInterval(t);
  }, []);
  const left = Math.max(0, endsMs - now);
  const secs = Math.ceil(left / 1000);
  return (
    <div style={{ width: "100%", maxWidth: 360 }}>
      <p style={{ margin: "0 0 4px", fontWeight: 700, fontSize: "0.875rem" }}>{label} in {secs} second{secs === 1 ? "" : "s"}</p>
      <div className="tq-bar" aria-hidden="true"><div className="tq-bar__fill" style={{ width: `${Math.min(100, (left / 5000) * 100)}%` }} /></div>
    </div>
  );
}

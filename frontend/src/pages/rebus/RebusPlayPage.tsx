import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { supabase, invokeFunction } from "../../lib/supabaseClient";
import { useAuth } from "../../contexts/AuthContext";
import Timer from "../../components/Timer";
import TypedAnswerBox from "../../components/TypedAnswerBox";
import AppHeader from "../../components/AppHeader";
import BuddySprite from "../../components/BuddySprite";
import GameRail, { Face, type RailPlayer } from "../../components/GameRail";
import RebusTeamLeaderboard from "../../components/RebusTeamLeaderboard";
import RebusRulesModal from "../../components/RebusRulesModal";
import PotPanel from "../../components/PotPanel";
import RoomChat from "../../components/RoomChat";
import GameHallOfFame from "../../components/GameHallOfFame";
import { useRoomPresence } from "../../lib/useRoomPresence";
import { formatDeskbits } from "../../lib/roomPot";
import { recordServerTime, correctedNow } from "../../lib/clockSync";
import { sounds } from "../../lib/sounds";
import { useRebusPacer } from "../../lib/useRebusPacer";
import type {
  RebusPuzzleResult,
  RoomPot,
  PublicRebusPuzzle,
  RebusLeaderboardEntry,
  RebusSessionEvent,
  RebusSessionStatus,
  RebusTeamLeaderboardEntry,
} from "../../types";

type SprintPlayerInfo = { user_id: string; username: string } | null;

// "Next puzzle in 3…" — re-renders four times a second until the pause is over.
function NextIn({ at, label }: { at: number | null; label: string }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (at === null) return;
    const t = window.setInterval(() => setTick((n) => n + 1), 250);
    return () => window.clearInterval(t);
  }, [at]);
  if (at === null) return <p className="text-muted text-center">{label}…</p>;
  const secs = Math.max(0, Math.ceil((at - correctedNow()) / 1000));
  return (
    <p className="text-muted text-center" role="status" aria-live="polite">
      {label} in {secs}…
    </p>
  );
}

const SPEED_WORDS = ["first", "second", "third"];

/** The short note beside a player's name on the "Puzzle N results" card. */
function resultNote(r: RebusPuzzleResult): string {
  if (r.outcome === "none") return "Didn't answer in time";
  if (r.outcome === "wrong") return "Wrong answer";
  const n = r.speed_rank ?? 0;
  return `Answered ${SPEED_WORDS[n - 1] ?? `${n}th`}`;
}

export default function RebusPlayPage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const { profile } = useAuth();

  const [status, setStatus] = useState<RebusSessionStatus | "loading">("loading");
  const [isPlaying, setIsPlaying] = useState(false);
  const [iLeft, setILeft] = useState(false);
  const [wasRemoved, setWasRemoved] = useState(false);
  const [hostId, setHostId] = useState<string | null>(null); // who started the game
  const [myTeamIdState, setMyTeamIdState] = useState<string | null>(null);
  const [dueMs, setDueMs] = useState<number | null>(null);
  const [nextStepMs, setNextStepMs] = useState<number | null>(null);
  const [nextSlot, setNextSlot] = useState<1 | 2 | null>(null);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"chill" | "hard">("chill");
  const [gameMode, setGameMode] = useState<"solo" | "team">("solo");
  const [leaderboard, setLeaderboard] = useState<RebusLeaderboardEntry[]>([]);
  const [teamLeaderboard, setTeamLeaderboard] = useState<RebusTeamLeaderboardEntry[] | null>(null);
  const [pot, setPot] = useState<RoomPot | null>(null);
  const [myStake, setMyStake] = useState<{ amount: number; status: string; payout: number } | null>(null);
  const [potBuyin, setPotBuyin] = useState(0);
  const [potPayout, setPotPayout] = useState<"winner" | "top3">("winner");
  const [results, setResults] = useState<RebusPuzzleResult[] | null>(null);
  const [playAgainBusy, setPlayAgainBusy] = useState(false);
  const [playAgainError, setPlayAgainError] = useState<string | null>(null);

  // Rounds 1-3
  const [puzzle, setPuzzle] = useState<PublicRebusPuzzle | null>(null);
  const [deadlineMs, setDeadlineMs] = useState<number | null>(null);
  const [existingAnswer, setExistingAnswer] = useState<{ answer_text: string | null; is_correct: boolean; points_awarded: number } | null>(null);
  const [revealed, setRevealed] = useState<{ answer_text: string; accepted_answers: string[] } | null>(null);
  const [timeExpired, setTimeExpired] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [showRules, setShowRules] = useState(false);

  // Sprint (Round 4)
  const [sprintPlayer1, setSprintPlayer1] = useState<SprintPlayerInfo>(null);
  const [sprintPlayer2, setSprintPlayer2] = useState<SprintPlayerInfo>(null);
  const [sprintP1Points, setSprintP1Points] = useState(0);
  const [sprintP2Points, setSprintP2Points] = useState(0);
  const [mySlot, setMySlot] = useState<1 | 2 | null>(null);
  const [activeSlot, setActiveSlot] = useState<1 | 2 | null>(null);
  const [sprintDeadlineMs, setSprintDeadlineMs] = useState<number | null>(null);
  const [mySprintPuzzle, setMySprintPuzzle] = useState<{ display_text: string } | null>(null);
  const [myAttempted, setMyAttempted] = useState(0);
  const [sprintFlash, setSprintFlash] = useState<{ is_correct: boolean; points_awarded: number } | null>(null);
  const [sprintExpired, setSprintExpired] = useState(false);

  // Final Round
  const [finalist, setFinalist] = useState<{ user_id: string; username: string } | null>(null);
  const [finalPuzzle, setFinalPuzzle] = useState<{ id: string; display_text: string; points: number; time_limit_seconds: number } | null>(null);
  const [finalDeadlineMs, setFinalDeadlineMs] = useState<number | null>(null);
  const [finalExistingAnswer, setFinalExistingAnswer] = useState<{ answer_text: string | null; is_correct: boolean; points_awarded: number } | null>(null);
  const [finalRevealed, setFinalRevealed] = useState<{ answer_text: string; accepted_answers: string[] } | null>(null);
  const [finalTimeExpired, setFinalTimeExpired] = useState(false);

  const [sessionCompleted, setSessionCompleted] = useState(false);

  const currentPuzzleIdRef = useRef<string | null>(null);
  const statusRef = useRef<string>("loading");
  const indexRef = useRef<number>(-1);

  async function hydrate() {
    const { data, error } = await supabase.functions.invoke("get-rebus-state", { body: { session_id: sessionId } });
    if (error) {
      console.error(error);
      return;
    }
    if (data?.error) {
      console.error(data.error);
      return;
    }
    recordServerTime(data.server_now_ms);
    setIsPlaying(Boolean(data.is_playing));
    setILeft(Boolean(data.i_left));
    setMyTeamIdState(data.my_team_id ?? null);
    setDueMs(data.status === "ended" ? null : data.due_ms ?? null);
    setNextStepMs(data.next_step_ms ?? null);
    statusRef.current = data.status;
    setMode(data.mode === "hard" ? "hard" : "chill");
    setGameMode(data.game_mode === "team" ? "team" : "solo");
    setLeaderboard(data.leaderboard ?? []);
    setTeamLeaderboard(data.team_leaderboard ?? null);
    setPot(data.pot ?? null);
    setMyStake(data.my_stake ?? null);
    setPotBuyin(data.pot_buyin ?? 0);
    setPotPayout(data.pot_payout === "top3" ? "top3" : "winner");
    setStatus(data.status);

    if (data.status === "ended") {
      setSessionCompleted(Boolean(data.completed));
      return;
    }

    if (data.status === "live" || data.status === "reveal") {
      setPuzzle(data.puzzle ?? null);
      currentPuzzleIdRef.current = data.puzzle?.id ?? null;
      setDeadlineMs(data.deadline_ms ?? null);
      indexRef.current = data.puzzle?.order_index ?? -1;
      setExistingAnswer(data.existing_answer ?? null);
      setRevealed(data.revealed ?? null);
      setResults(data.results ?? null);
      setTimeExpired(data.status === "reveal" || (data.deadline_ms ? correctedNow() > data.deadline_ms : false));
      setSubmitError(null);
    }

    if (["sprint_setup", "sprint_p1", "sprint_p2", "sprint_done"].includes(data.status)) {
      setSprintPlayer1(data.sprint_player1 ?? null);
      setSprintPlayer2(data.sprint_player2 ?? null);
      setSprintP1Points(data.sprint_p1_points ?? 0);
      setSprintP2Points(data.sprint_p2_points ?? 0);
      setActiveSlot(data.active_slot ?? null);
      setMySlot(data.my_slot ?? null);
      setSprintDeadlineMs(data.deadline_ms ?? null);
      setNextSlot(data.next_slot ?? null);
      setSprintExpired(data.deadline_ms ? correctedNow() > data.deadline_ms : false);
      // The server only ever includes puzzle content when it's genuinely
      // this caller's active turn (see get-rebus-state's anti-cheat note)
      // — explicitly clear it otherwise rather than leaving stale state
      // from a previous turn on screen.
      if (data.my_slot && data.my_slot === data.active_slot) {
        setMySprintPuzzle(data.my_current_puzzle ?? null);
        setMyAttempted(data.my_attempted ?? 0);
      } else {
        setMySprintPuzzle(null);
        setMyAttempted(0);
      }
    }

    if (data.status === "final_live" || data.status === "final_reveal") {
      setFinalist(data.finalist ?? null);
      setFinalPuzzle(data.puzzle ?? null);
      setFinalDeadlineMs(data.deadline_ms ?? null);
      setFinalExistingAnswer(data.existing_answer ?? null);
      setFinalRevealed(data.revealed ?? null);
      setFinalTimeExpired(data.status === "final_reveal" || (data.deadline_ms ? correctedNow() > data.deadline_ms : false));
    }
  }

  useEffect(() => {
    if (!sessionId) return;
    supabase
      .from("rebus_sessions")
      .select("host_id")
      .eq("id", sessionId)
      .maybeSingle()
      .then(({ data }) => setHostId((data?.host_id as string | undefined) ?? null));
  }, [sessionId]);

  useEffect(() => {
    if (!sessionId) return;
    hydrate();

    const channel = supabase
      .channel(`rebus-session-${sessionId}`)
      .on("broadcast", { event: "lobby_update" }, () => hydrate())
      .on("broadcast", { event: "player_left" }, ({ payload }: { payload: RebusSessionEvent & { type: "player_left" } }) => {
        setLeaderboard(payload.leaderboard);
        setTeamLeaderboard(payload.team_leaderboard);
        const { why } = payload as { why?: string };
        if (why === "removed" && payload.user_id === profile?.id) {
          setWasRemoved(true);
          hydrate();
        }
      })
      .on("broadcast", { event: "puzzle_started" }, ({ payload }: { payload: RebusSessionEvent & { type: "puzzle_started" } }) => {
        setStatus("live");
        statusRef.current = "live";
        indexRef.current = payload.puzzle.order_index;
        setDueMs(payload.deadline_ms + 1500);
        setNextStepMs(null);
        setPuzzle(payload.puzzle);
        currentPuzzleIdRef.current = payload.puzzle.id;
        setDeadlineMs(payload.deadline_ms);
        setExistingAnswer(null);
        setRevealed(null);
        setResults(null);
        setSubmitError(null);
        setTimeExpired(false);
        sounds.questionFlash();
      })
      .on("broadcast", { event: "puzzle_ended" }, ({ payload }: { payload: RebusSessionEvent & { type: "puzzle_ended" } }) => {
        setStatus("reveal");
        statusRef.current = "reveal";
        setDueMs(payload.next_step_ms);
        setNextStepMs(payload.next_step_ms);
        setRevealed({ answer_text: payload.answer_text ?? "", accepted_answers: payload.accepted_answers });
        setResults(payload.results ?? null);
        setLeaderboard(payload.leaderboard);
        setTeamLeaderboard(payload.team_leaderboard);
      })
      .on("broadcast", { event: "round_ended" }, ({ payload }: { payload: RebusSessionEvent & { type: "round_ended" } }) => {
        setStatus("round_ended");
        statusRef.current = "round_ended";
        setDueMs(payload.next_step_ms);
        setNextStepMs(payload.next_step_ms);
        setPuzzle(null);
        setLeaderboard(payload.leaderboard);
        setTeamLeaderboard(payload.team_leaderboard);
        sounds.roundSolved();
      })
      .on("broadcast", { event: "sprint_setup" }, ({ payload }: { payload: RebusSessionEvent & { type: "sprint_setup" } }) => {
        setStatus("sprint_setup");
        statusRef.current = "sprint_setup";
        setDueMs(payload.next_step_ms);
        setNextStepMs(payload.next_step_ms);
        setNextSlot(payload.next_slot);
        setSprintPlayer1(payload.player1);
        setSprintPlayer2(payload.player2);
        if (payload.next_slot === 1) {
          setSprintP1Points(0);
          setSprintP2Points(0);
        } else if (payload.p1_points !== undefined) {
          setSprintP1Points(payload.p1_points);
        }
        setMySlot(profile?.id === payload.player1?.user_id ? 1 : profile?.id === payload.player2?.user_id ? 2 : null);
        setActiveSlot(null);
        setMySprintPuzzle(null);
      })
      .on("broadcast", { event: "sprint_player_started" }, ({ payload }: { payload: RebusSessionEvent & { type: "sprint_player_started" } }) => {
        setStatus(payload.player_slot === 1 ? "sprint_p1" : "sprint_p2");
        statusRef.current = payload.player_slot === 1 ? "sprint_p1" : "sprint_p2";
        setDueMs(payload.deadline_ms + 500);
        setNextStepMs(null);
        setActiveSlot(payload.player_slot);
        setSprintDeadlineMs(payload.deadline_ms);
        setSprintExpired(false);
        setSprintFlash(null);
        setMyAttempted(0);
        sounds.buzzer();
        hydrate(); // only the acting player's own next call gets puzzle content — re-hydrate to fetch it
      })
      .on("broadcast", { event: "sprint_progress" }, ({ payload }: { payload: RebusSessionEvent & { type: "sprint_progress" } }) => {
        if (payload.player_slot === 1) setSprintP1Points(payload.points);
        else setSprintP2Points(payload.points);
      })
      .on("broadcast", { event: "sprint_done" }, ({ payload }: { payload: RebusSessionEvent & { type: "sprint_done" } }) => {
        setStatus("sprint_done");
        statusRef.current = "sprint_done";
        setDueMs(payload.next_step_ms);
        setNextStepMs(payload.next_step_ms);
        setSprintP1Points(payload.p1_points);
        setSprintP2Points(payload.p2_points);
        setActiveSlot(null);
        setMySprintPuzzle(null);
        sounds.roundSolved();
      })
      .on("broadcast", { event: "final_started" }, ({ payload }: { payload: RebusSessionEvent & { type: "final_started" } }) => {
        setStatus("final_live");
        statusRef.current = "final_live";
        setDueMs(payload.deadline_ms + 1500);
        setNextStepMs(null);
        setFinalist(payload.finalist);
        setFinalPuzzle(payload.puzzle);
        setFinalDeadlineMs(payload.deadline_ms);
        setFinalExistingAnswer(null);
        setFinalRevealed(null);
        setFinalTimeExpired(false);
        sounds.sessionStart();
      })
      .on("broadcast", { event: "final_ended" }, ({ payload }: { payload: RebusSessionEvent & { type: "final_ended" } }) => {
        setStatus("final_reveal");
        statusRef.current = "final_reveal";
        setDueMs(payload.next_step_ms);
        setNextStepMs(payload.next_step_ms);
        setFinalRevealed({ answer_text: payload.answer_text ?? "", accepted_answers: payload.accepted_answers });
        setLeaderboard(payload.leaderboard);
        setTeamLeaderboard(payload.team_leaderboard);
        if (payload.finalist_result) {
          setFinalExistingAnswer(payload.finalist_result);
          if (payload.finalist_result.is_correct) sounds.winner();
          else sounds.wrong();
        } else {
          sounds.noAnswer();
        }
      })
      .on("broadcast", { event: "session_ended" }, ({ payload }: { payload: RebusSessionEvent & { type: "session_ended" } }) => {
        setStatus("ended");
        statusRef.current = "ended";
        setDueMs(null);
        setNextStepMs(null);
        setLeaderboard(payload.leaderboard);
        setTeamLeaderboard(payload.team_leaderboard);
        setSessionCompleted(payload.completed);
        hydrate(); // the pot has been paid or refunded by now: fetch it, and the Play again pointer
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  // Still in the lobby: that's where the countdown and the ready button live.
  useEffect(() => {
    if (status === "lobby" || status === "starting") navigate("/rebus/lobby", { replace: true });
  }, [status, navigate]);

  // The server keeps time. This only tells it "something may be due" (a puzzle's time limit, the
  // 5-second pause, a Sprint turn) and that this player is still here. If the game moved on without
  // us (a missed broadcast, a sleeping tab) it also refreshes the page.
  useRebusPacer(sessionId, status !== "loading" && status !== "ended" ? dueMs : null, (r) => {
    if (r.status !== statusRef.current || (r.index !== undefined && r.index !== indexRef.current && (r.status === "live" || r.status === "reveal"))) hydrate();
  });

  // Correct/wrong sound on reveal, once per puzzle.
  const playedResultForRef = useRef<string | null>(null);
  useEffect(() => {
    if (!revealed || !puzzle) return;
    if (playedResultForRef.current === puzzle.id) return;
    playedResultForRef.current = puzzle.id;
    if (!existingAnswer) {
      sounds.noAnswer();
    } else if (existingAnswer.is_correct) {
      sounds.correct();
    } else {
      sounds.wrong();
    }
  }, [revealed, existingAnswer, puzzle]);

  // Session-end sound + personal winner/loser cue.
  const playedEndSoundRef = useRef(false);
  const latestEndDataRef = useRef({ leaderboard, myId: profile?.id });
  latestEndDataRef.current = { leaderboard, myId: profile?.id };
  useEffect(() => {
    if (status !== "ended" || playedEndSoundRef.current) return;
    playedEndSoundRef.current = true;
    sounds.playSessionEnd(sessionCompleted, () => {
      const { leaderboard: lb, myId } = latestEndDataRef.current;
      const mine = lb.find((e) => e.user_id === myId);
      if (!mine) return;
      if (mine.rank <= 3) sounds.winner();
      else sounds.loser();
    });
  }, [status, sessionCompleted]);

  // Each of these three used to invoke() with no try/catch around it —
  // fine as long as the call resolved with a normal {data, error} pair,
  // but a thrown exception (a dropped connection, an edge function cold
  // start timing out, anything short of a clean HTTP response) went
  // completely unhandled: no setSubmitError, no state change of any kind,
  // just a silent rejection while the TypedAnswerBox above sat locked and
  // the reveal timer kept counting down. Found via a live playtest,
  // 2026-08-28 — a member's submit visibly "stuck" until they reloaded.
  // TypedAnswerBox itself now unlocks on any outcome (see that file), but
  // these still need to actually surface the failure rather than swallow
  // it.
  async function handleSubmitAnswer(text: string) {
    if (!puzzle || !sessionId) return;
    setSubmitError(null);
    try {
      const { data, error } = await supabase.functions.invoke("rebus-play", {
        body: { action: "submit_answer", session_id: sessionId, puzzle_id: puzzle.id, answer_text: text },
      });
      if (error || data?.error) {
        setSubmitError(data?.error ?? "Couldn't submit your answer. It may be too late.");
        return;
      }
      setExistingAnswer({ answer_text: text, is_correct: data.is_correct, points_awarded: data.points_awarded });
    } catch (err) {
      console.error("submit_answer failed", err);
      setSubmitError("Couldn't reach the server — check your connection and try again.");
    }
  }

  async function handleSubmitFinalAnswer(text: string) {
    if (!finalPuzzle || !sessionId) return;
    setSubmitError(null);
    try {
      const { data, error } = await supabase.functions.invoke("rebus-play", {
        body: { action: "submit_answer", session_id: sessionId, puzzle_id: finalPuzzle.id, answer_text: text },
      });
      if (error || data?.error) {
        setSubmitError(data?.error ?? "Couldn't submit your answer. It may be too late.");
        return;
      }
      setFinalExistingAnswer({ answer_text: text, is_correct: data.is_correct, points_awarded: data.points_awarded });
    } catch (err) {
      console.error("submit_answer (final) failed", err);
      setSubmitError("Couldn't reach the server — check your connection and try again.");
    }
  }

  async function handleSubmitSprintAnswer(text: string) {
    if (!sessionId) return;
    try {
      const { data, error } = await supabase.functions.invoke("rebus-play", {
        body: { action: "submit_sprint_answer", session_id: sessionId, answer_text: text },
      });
      if (error || data?.error) {
        setSprintFlash(null);
        return;
      }
      if (data.done) {
        setMySprintPuzzle(null);
        return;
      }
      setSprintFlash({ is_correct: data.is_correct, points_awarded: data.points_awarded });
      if (data.is_correct) sounds.correct();
      else sounds.wrong();
      setMySprintPuzzle(data.next_puzzle ?? null);
      setMyAttempted((a) => a + 1);
    } catch (err) {
      console.error("submit_sprint_answer failed", err);
      setSprintFlash(null);
    }
  }

  async function handlePlayAgain() {
    if (!sessionId) return;
    setPlayAgainBusy(true);
    setPlayAgainError(null);
    const { error: err } = await invokeFunction("rebus-play", { action: "play_again", session_id: sessionId });
    setPlayAgainBusy(false);
    if (err) {
      setPlayAgainError(String(err));
      return;
    }
    navigate("/rebus/lobby");
  }

  const myTeamId = leaderboard.find((e) => e.user_id === profile?.id)?.team_id ?? myTeamIdState;

  async function handleLeaveGame() {
    if (!sessionId) return;
    if (!window.confirm("Leave this game? You'll earn nothing from it and can't rejoin. The game carries on without you.")) return;
    setBusy(true);
    const { data, error } = await supabase.functions.invoke("rebus-play", { body: { action: "abandon", session_id: sessionId } });
    setBusy(false);
    if (error || data?.error) {
      setSubmitError(data?.error ?? "Couldn't leave the game. Please try again.");
      return;
    }
    navigate("/games");
  }

  const leaveButton =
    isPlaying && status !== "ended" ? (
      <button className="btn btn-ghost btn-sm" disabled={busy} onClick={handleLeaveGame}>
        Leave game
      </button>
    ) : null;

  // The starter (while still playing) or a MOD can remove people during the game.
  const canRemove =
    !["loading", "lobby", "starting", "ended"].includes(status) &&
    (!!profile?.is_mod || (!!hostId && hostId === profile?.id && isPlaying && !iLeft));

  async function handleRemove(id: string, name: string) {
    if (!sessionId) return;
    if (!window.confirm(`Remove ${name} from this game? They can't rejoin it. Any buy-in goes back to them, and the game carries on without them.`)) return;
    setSubmitError(null);
    const { error: err } = await invokeFunction("rebus-play", { action: "remove_player", session_id: sessionId, target_user_id: id });
    if (err) window.alert(String(err));
    hydrate();
  }

  // Room rail: every player with their points so far, leader highlighted.
  const railPlayers: RailPlayer[] = leaderboard.map((e) => ({
    id: e.user_id,
    name: e.user_id === profile?.id ? `${e.username} (you)` : e.username,
    avatar: e.avatar_url,
    status: status === "ended" ? (e.rank === 1 ? "1st · winner" : `${e.rank}${e.rank === 2 ? "nd" : e.rank === 3 ? "rd" : "th"}`) : `${e.total_points} pts`,
    tone: e.rank === 1 && e.total_points > 0 ? ("turn" as const) : ("muted" as const),
    removable: canRemove && e.user_id !== profile?.id,
  }));

  const standings = (title: string) => (
    <section className="ul-card" aria-label={title}>
      <h2 className="t-h2" style={{ margin: 0 }}>{title}</h2>
      {gameMode === "team" && teamLeaderboard && <RebusTeamLeaderboard entries={teamLeaderboard} highlightTeamId={myTeamId} />}
      <ol className="ug-rows">
        {leaderboard.map((e) => (
          <li key={e.user_id} className={"ug-row" + (e.rank === 1 && e.total_points > 0 ? " ug-row--win" : "")}>
            <Face name={e.username} avatar={e.avatar_url} />
            <span className="ug-row__name">{e.user_id === profile?.id ? `${e.username} (you)` : e.username}</span>
            <span className="text-muted">{e.total_points} pts</span>
            <span className="ug-row__rank" style={{ textAlign: "right" }}>{e.rank === 1 ? "1st" : e.rank === 2 ? "2nd" : e.rank === 3 ? "3rd" : `${e.rank}th`}</span>
          </li>
        ))}
      </ol>
    </section>
  );

  // Who has the room open without a seat in it: the Watching list. Display only.
  const present = useRoomPresence(
    "rebus",
    sessionId,
    profile && status !== "loading" ? { id: profile.id, name: profile.username, avatar: profile.avatar_url ?? null, role: isPlaying ? "player" : "watcher" } : null
  );
  const watchers = present.filter((u) => u.role === "watcher").map((u) => ({ id: u.id, name: u.name, avatar: u.avatar }));
  const answering = status === "live" || status === "sprint_p1" || status === "sprint_p2" || status === "final_live";
  const potNames: Record<string, string> = Object.fromEntries(leaderboard.map((e) => [e.user_id, e.username]));

  // The shared room layout: top bar, the screen's own content, and the players rail on the right.
  const shell = (chip: string, children: React.ReactNode) => (
    <div className="app-shell">
      <AppHeader />
      <div className="container">
        <div className="ur-grid">
          <div className="ur-main">
            <div className="up-bar">
              <div className="up-chips">
                {leaveButton}
                <button className="btn btn-secondary btn-sm" onClick={() => setShowRules(true)}>
                  ❓ Rules
                </button>
              </div>
              <div className="up-chips">
                {potBuyin > 0 && <span className="up-chip">Pot {formatDeskbits(pot?.total ?? 0)}</span>}
                <span className="up-chip">{chip}</span>
              </div>
            </div>
            {showRules && <RebusRulesModal onClose={() => setShowRules(false)} />}
            {children}
            <div className="up-how">
              <span className="up-how__title">How it works</span>
              <span className="up-how__text">Decode the picture puzzle and type the answer before time runs out. Answers must match exactly.</span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowRules(true)}>Full rules</button>
            </div>
          </div>
          <GameRail game="rebus" players={railPlayers} sessionId={sessionId} canReport={isPlaying} watchers={watchers} onRemove={handleRemove}>
            <PotPanel
              phase={status === "ended" ? "over" : "play"}
              team={gameMode === "team"}
              buyin={potBuyin}
              payout={gameMode === "team" ? "winner" : potPayout}
              pot={pot}
              names={potNames}
              myId={profile?.id}
              myStake={myStake}
            />
            {sessionId && (
              <RoomChat
                game="rebus"
                sessionId={sessionId}
                locked={answering}
                lockNote="Chat is paused while a puzzle is being answered, so nobody gives the answer away. It opens again between puzzles."
                clearNote={status === "ended" ? "Clears in 2 min" : "Clears when the game ends"}
              />
            )}
          </GameRail>
        </div>
      </div>
    </div>
  );

  if (status === "loading") {
    return (
      <div className="center-screen">
        <div className="spinner" />
      </div>
    );
  }

  if (status === "lobby" || status === "starting") {
    return (
      <div className="center-screen">
        <div className="spinner" />
      </div>
    );
  }

  // Left the game: it carries on without them.
  if (iLeft && status !== "ended") {
    return (
      <div className="center-screen">
        <div className="card container--narrow text-center">
          <h2 style={{ marginTop: 0 }}>{wasRemoved ? "You were removed from this game" : "You're out of this game"}</h2>
          <p className="text-muted">It carries on without you, and you can't rejoin this one. You can join or start another once it ends.</p>
          <button className="btn btn-secondary" onClick={() => navigate("/games")}>
            Back to games
          </button>
        </div>
      </div>
    );
  }

  if (status === "ended") {
    const winner = leaderboard[0];
    const potLine =
      potBuyin <= 0
        ? null
        : pot?.refunded
          ? "The table pot was refunded."
          : pot?.settled
            ? `The table pot of ${formatDeskbits(pot.total)} deskbits was paid out.`
            : null;
    return shell(
      "Game over",
      <>
        <section className="ug-win" aria-live="polite">
          <span className="ug-win__chip">{winner && winner.total_points > 0 ? "Game winner" : "Game over"}</span>
          <h1 className="ug-win__name">{winner && winner.total_points > 0 ? winner.username : "Game over"}</h1>
          <p className="text-muted" style={{ margin: 0 }}>
            {winner && winner.total_points > 0 ? (sessionCompleted ? `Finished first with ${winner.total_points} points.` : `Led with ${winner.total_points} points when the game ended.`) : "Nobody scored in this game."}
            {potLine ? ` ${potLine}` : ""}
          </p>
          <p className="text-muted t-body-sm" style={{ margin: 0 }}>This chat clears in 2 minutes</p>
        </section>
        <div className="ul-pair">
          {standings("Final standings")}
          <GameHallOfFame game="rebus" gameName="Type What You See" myId={profile?.id} refreshKey={`${sessionId}-over`} />
        </div>
        <p className="text-muted t-body-sm" style={{ margin: 0 }}>Everyone who stayed until the end took part. Leaving early earns nothing.</p>
        {isPlaying && myStake?.status === "paid" && myStake.payout > 0 && (
          <p className="text-muted t-body-sm" style={{ margin: 0 }}>You received {formatDeskbits(myStake.payout)} deskbits from the table pot.</p>
        )}
        <div className="ul-actions">
          {isPlaying && (
            <button className="btn btn-primary" disabled={playAgainBusy} onClick={handlePlayAgain}>
              {playAgainBusy ? <span className="spinner" /> : "Play again"}
            </button>
          )}
          <button className="btn btn-secondary btn-sm" onClick={() => navigate("/rebus/lobby")}>Back to the lobby</button>
          <button className="btn btn-ghost btn-sm" onClick={() => navigate("/games")}>Back to Reality Break</button>
        </div>
        {playAgainError && <p className="error-text" role="alert" style={{ margin: 0 }}>{playAgainError}</p>}
      </>
    );
  }

  if (status === "round_ended") {
    return shell(
      "Rounds 1-3 complete",
      <>
        <section className="ug-win" aria-live="polite">
          <span className="ug-win__chip">Rounds 1-3 complete</span>
          <h2 className="ug-win__name">{leaderboard[0]?.total_points ? leaderboard[0].username : "Nice work"}</h2>
          <p className="text-muted" style={{ margin: 0 }}>{leaderboard[0]?.total_points ? "Leads going into the Sprint Round." : "On to the Sprint Round."}</p>
          <NextIn at={nextStepMs} label="Sprint Round picks its two players" />
        </section>
        {standings("Standings")}
      </>
    );
  }

  if (status === "sprint_setup" || status === "sprint_p1" || status === "sprint_p2" || status === "sprint_done") {
    return shell(
      "Sprint Round",
      <section className="tq-card" aria-label="Sprint Round">
        <div className="tq-host">
          <BuddySprite id="foundie" found size={64} />
          <p className="tq-host__bubble" role="status" style={{ margin: 0 }}>Two players, 30 seconds each, as many puzzles as they can solve.</p>
        </div>
        <p className="hint text-center" style={{ margin: 0 }}>The two players with the highest scores after Rounds 1-3 play it.</p>

        <div className="row-between">
          <div className="text-center" style={{ flex: 1 }}>
            <strong>{sprintPlayer1?.username ?? "Player 1"}</strong>
            <p style={{ fontSize: "1.4rem", fontWeight: 800, margin: "4px 0" }}>{sprintP1Points}</p>
            {activeSlot === 1 && <span className="badge badge-live">🔴 Sprinting</span>}
          </div>
          <div className="text-center" style={{ flex: 1 }}>
            <strong>{sprintPlayer2?.username ?? "Player 2"}</strong>
            <p style={{ fontSize: "1.4rem", fontWeight: 800, margin: "4px 0" }}>{sprintP2Points}</p>
            {activeSlot === 2 && <span className="badge badge-live">🔴 Sprinting</span>}
          </div>
        </div>

        {mySlot && mySlot === activeSlot ? (
          <div>
            {sprintDeadlineMs && !sprintExpired && <Timer deadline={sprintDeadlineMs} onExpire={() => setSprintExpired(true)} />}
            {mySprintPuzzle && !sprintExpired ? (
              <>
                <div className="rebus-puzzle-display" style={{ fontSize: "1.6rem", padding: "20px 12px" }}>
                  {mySprintPuzzle.display_text}
                </div>
                <TypedAnswerBox key={myAttempted} onSubmit={handleSubmitSprintAnswer} placeholder="Type your answer…" />
                {sprintFlash && (
                  <p
                    className="text-center"
                    style={{ marginTop: "8px", fontWeight: 700, color: sprintFlash.is_correct ? "var(--color-success)" : "var(--color-danger)" }}
                  >
                    {sprintFlash.is_correct ? `✅ Correct! +${sprintFlash.points_awarded}` : "❌ Not quite"}
                  </p>
                )}
              </>
            ) : (
              <p className="text-center text-muted" style={{ marginTop: "12px" }}>
                {sprintExpired ? "⏰ Time's up! Great sprint." : "You've cleared the whole pool, nice work!"}
              </p>
            )}
          </div>
        ) : (
          <div>
            {status === "sprint_setup" && (
              <NextIn
                at={nextStepMs}
                label={`${nextSlot === 2 ? sprintPlayer2?.username ?? "Player 2" : sprintPlayer1?.username ?? "Player 1"}'s turn starts`}
              />
            )}
            {(status === "sprint_p1" || status === "sprint_p2") && (
              <>
                {sprintDeadlineMs && <Timer deadline={sprintDeadlineMs} />}
                <p className="text-center text-muted" style={{ marginTop: "8px" }}>
                  {activeSlot === 1 ? sprintPlayer1?.username : sprintPlayer2?.username} is sprinting…
                </p>
              </>
            )}
            {status === "sprint_done" && <NextIn at={nextStepMs} label="Sprint complete. The Final Round starts" />}
          </div>
        )}
      </section>
    );
  }

  if (status === "final_live" || status === "final_reveal") {
    const isFinalist = profile?.id === finalist?.user_id;
    return shell(
      "Final Round",
      <>
        <section className="tq-card" aria-label="Final Round">
          <div className="tq-host">
            <BuddySprite id="foundie" found size={64} />
            <p className="tq-host__bubble" role="status" style={{ margin: 0 }}>
              {finalist?.username} is going for {finalPuzzle?.points ?? 1000} points!
            </p>
          </div>

          {finalPuzzle && <div className="rebus-puzzle-display" style={{ margin: 0 }}>{finalPuzzle.display_text}</div>}

          {status === "final_live" && !finalTimeExpired && finalDeadlineMs && (
            <Timer deadline={finalDeadlineMs} onExpire={() => setFinalTimeExpired(true)} />
          )}

          {status === "final_live" && isFinalist && !finalTimeExpired && !finalExistingAnswer && (
            <div>
              <TypedAnswerBox onSubmit={handleSubmitFinalAnswer} placeholder="Type your answer…" />
              {submitError && <p className="error-text text-center">{submitError}</p>}
            </div>
          )}

          {status === "final_live" && isFinalist && finalExistingAnswer && (
            <p className="text-center text-muted" style={{ margin: 0 }}>Answer locked in! Waiting for the reveal…</p>
          )}

          {status === "final_live" && !isFinalist && (
            <p className="text-center text-muted" style={{ margin: 0 }}>
              {finalTimeExpired ? "Time's up. Here comes the answer…" : "Watching live. Good luck!"}
            </p>
          )}

          {status === "final_reveal" && finalRevealed && (
            <div className="stack">
              {finalExistingAnswer ? (
                <p className="text-center" style={{ fontWeight: 700, margin: 0, color: finalExistingAnswer.is_correct ? "var(--color-success)" : "var(--color-danger)" }}>
                  {finalExistingAnswer.is_correct ? `✅ Nailed it! +${finalExistingAnswer.points_awarded} pts` : "❌ So close!"}
                </p>
              ) : (
                <p className="text-center text-muted" style={{ fontWeight: 700, margin: 0 }}>⌛ No answer in time.</p>
              )}
              <p className="text-muted text-center" style={{ margin: 0 }}>
                The answer was: <strong>{finalRevealed.answer_text}</strong>
              </p>
              <NextIn at={nextStepMs} label="Final results" />
            </div>
          )}
        </section>
        {status === "final_reveal" && finalRevealed && standings("Final standings")}
      </>
    );
  }

  // status === "live" | "reveal" — rounds 1-3
  if (!puzzle) return null;

  return shell(
    revealed ? `Puzzle ${puzzle.order_index + 1} complete` : `Puzzle ${puzzle.order_index + 1} of ${puzzle.total_puzzles}`,
    revealed ? (
      <>
        <section className="ug-win" aria-live="polite">
          <span className="ug-win__chip">Puzzle {puzzle.order_index + 1} complete</span>
          <h2 className="ug-win__name">{revealed.answer_text}</h2>
          <p className="text-muted" style={{ margin: 0 }}>
            {!isPlaying
              ? "You're watching this game."
              : !existingAnswer
                ? "You didn't answer in time."
                : existingAnswer.is_correct
                  ? `Correct! +${existingAnswer.points_awarded} pts`
                  : `Not quite, that wasn't it.${mode === "hard" ? ` ${existingAnswer.points_awarded} pts` : ""}`}
          </p>
          <NextIn at={nextStepMs} label="Next puzzle" />
        </section>
        {results && results.length > 0 && (
          <section className="ul-card" aria-labelledby="rp-results">
            <h2 className="t-h2" id="rp-results" style={{ margin: 0 }}>Puzzle {puzzle.order_index + 1} results</h2>
            <ol className="ug-rows">
              {results.map((r) => (
                <li key={r.user_id} className={"ug-row" + (r.speed_rank === 1 ? " ug-row--win" : "")}>
                  <Face name={r.username} avatar={r.avatar_url} />
                  <span className="ug-row__name">{r.user_id === profile?.id ? `${r.username} (you)` : r.username}</span>
                  <span className="text-muted">{resultNote(r)}</span>
                  <span className="ug-row__rank" style={{ textAlign: "right" }}>{r.points > 0 ? `+${r.points}` : r.points < 0 ? `−${Math.abs(r.points)}` : "+0"}</span>
                </li>
              ))}
            </ol>
            <p className="text-muted t-body-sm" style={{ margin: 0 }}>
              The answer was {revealed.answer_text}
              {puzzle.display_text.length <= 40 ? ` (${puzzle.display_text})` : ""}.
            </p>
          </section>
        )}
        {standings("Standings")}
      </>
    ) : (
      <section className="tq-card" aria-label="Puzzle">
        <div className="tq-host">
          <BuddySprite id="foundie" found size={64} />
          <p className="tq-host__bubble" role="status" style={{ margin: 0 }}>Say it out loud and the answer pops out!</p>
        </div>

        <div className="rebus-puzzle-display" style={{ margin: 0 }}>{puzzle.display_text}</div>

        {mode === "hard" && (
          <p className="text-center hint" style={{ margin: 0 }}>
            ✅ +{puzzle.points + 300} · ❌ −{puzzle.penalty_points} · ⌛ −{Math.round(puzzle.points * 0.25)}
          </p>
        )}

        {deadlineMs && <Timer deadline={deadlineMs} onExpire={() => setTimeExpired(true)} />}

        <div>
          {!isPlaying ? (
            <p className="text-muted text-center" style={{ margin: 0 }}>You're watching this game.</p>
          ) : existingAnswer ? (
            <p className="text-muted text-center" style={{ margin: 0 }}>Answer locked in! Waiting for the reveal…</p>
          ) : timeExpired ? (
            <p className="text-muted text-center" style={{ margin: 0 }}>⏰ Time's up! The answer is coming…</p>
          ) : (
            <TypedAnswerBox key={puzzle.id} onSubmit={handleSubmitAnswer} placeholder="Type what you see…" />
          )}
          {submitError && <p className="error-text text-center">{submitError}</p>}
        </div>
      </section>
    )
  );
}

import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import AppHeader from "../../components/AppHeader";
import Timer from "../../components/Timer";
import Buzzer from "../../components/Buzzer";
import FeudBoard from "../../components/FeudBoard";
import TeamScoreboard from "../../components/TeamScoreboard";
import TypedAnswerBox from "../../components/TypedAnswerBox";
import FeudRulesModal from "../../components/FeudRulesModal";
import FeudFastMoneyPicker from "../../components/FeudFastMoneyPicker";
import BuddySprite from "../../components/BuddySprite";
import GameRail, { Face, type RailPlayer } from "../../components/GameRail";
import PotPanel from "../../components/PotPanel";
import RoomChat from "../../components/RoomChat";
import GameHallOfFame from "../../components/GameHallOfFame";
import { useRoomPresence } from "../../lib/useRoomPresence";
import { formatDeskbits } from "../../lib/roomPot";
import { supabase, invokeFunction } from "../../lib/supabaseClient";
import { useAuth } from "../../contexts/AuthContext";
import { sounds } from "../../lib/sounds";
import { recordServerTime, correctedNow } from "../../lib/clockSync";
import { useFeudPacer } from "../../lib/useFeudPacer";
import type { FeudParticipant, FeudSessionEvent, PublicFeudRound, RoomPot, Team } from "../../types";

type FastMoneyRevealedEntry = {
  question_index: number;
  prompt: string;
  player1: { answer_text: string; points_awarded: number } | null; // null until that answer has been shown
  player2: { answer_text: string; points_awarded: number } | null;
};

type FeudState = {
  session: {
    id: string;
    status: string;
    team_a_name: string;
    team_b_name: string;
    team_a_score: number;
    team_b_score: number;
    current_round_index: number;
    fastmoney_team: Team | null;
    fastmoney_player1_id: string | null;
    fastmoney_player2_id: string | null;
    fastmoney_total_points: number;
    fastmoney_p1_deadline_ms: number | null;
    fastmoney_p2_deadline_ms: number | null;
    fastmoney_p1_revealed: number;
    fastmoney_p2_revealed: number;
    phase_ends_ms: number | null;
    due_ms: number | null;
    end_reason?: string | null;
    ended_at?: string | null;
    pot_buyin?: number;
    next_session_id?: string | null;
    host_id: string;
  };
  pot?: RoomPot | null;
  my_stake?: { amount: number; status: string; payout: number } | null;
  i_left?: boolean;
  fast_money_total_questions?: number;
  my_team: Team | null;
  roster_a: FeudParticipant[];
  roster_b: FeudParticipant[];
  round: PublicFeudRound | null;
  fast_money: { my_slot: 1 | 2; answered_indices: number[]; prompts: string[] } | null;
  fast_money_revealed: FastMoneyRevealedEntry[];
  completed: boolean;
};

const FASTMONEY_QUESTION_COUNT = 5;

export default function FeudPlayPage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const { profile } = useAuth();

  const [state, setState] = useState<FeudState | null>(null);
  const [loading, setLoading] = useState(true);
  const [flash, setFlash] = useState<string | null>(null);
  const [playAgainBusy, setPlayAgainBusy] = useState(false);
  const [playAgainError, setPlayAgainError] = useState<string | null>(null);
  const [showRules, setShowRules] = useState(false);
  const [huddle, setHuddle] = useState<{ username: string; text: string }[]>([]);
  const [huddleInput, setHuddleInput] = useState("");
  const [fmDuplicateFlag, setFmDuplicateFlag] = useState<number | null>(null);
  const [choseToWatchFastMoney, setChoseToWatchFastMoney] = useState(false);
  const flashTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showFlash = useCallback((msg: string) => {
    setFlash(msg);
    if (flashTimeout.current) clearTimeout(flashTimeout.current);
    flashTimeout.current = setTimeout(() => setFlash(null), 3500);
  }, []);

  // Several broadcasts often arrive together (a named event plus "phase_changed"), so this
  // fetches once and, if more arrived meanwhile, once more afterwards.
  const hydrating = useRef(false);
  const hydrateAgain = useRef(false);
  const hydrate = useCallback(async () => {
    if (!sessionId) return;
    if (hydrating.current) {
      hydrateAgain.current = true;
      return;
    }
    hydrating.current = true;
    try {
      const { data, error } = await supabase.functions.invoke("get-feud-state", { body: { session_id: sessionId } });
      if (error || data?.error) {
        console.error(error ?? data?.error);
      } else {
        recordServerTime(data.server_now_ms);
        setState(data as FeudState);
        setLoading(false);
      }
    } finally {
      hydrating.current = false;
      if (hydrateAgain.current) {
        hydrateAgain.current = false;
        hydrate();
      }
    }
  }, [sessionId]);

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  useEffect(() => {
    if (!state) return;
    if (state.session.status === "lobby" || state.session.status === "starting") {
      navigate("/feud/lobby");
    }
  }, [state?.session.status, navigate]);

  useEffect(() => {
    if (!sessionId) return;

    const channel = supabase
      .channel(`feud-session-${sessionId}`)
      .on("broadcast", { event: "round_started" }, ({ payload }: { payload: FeudSessionEvent & { type: "round_started" } }) => {
        showFlash(`Round ${payload.round_index + 1} — face-off!`);
        hydrate();
      })
      .on("broadcast", { event: "tiebreaker_started" }, () => {
        showFlash("⚡ Tied! Tiebreaker round starting…");
      })
      .on("broadcast", { event: "buzz_locked" }, ({ payload }: { payload: FeudSessionEvent & { type: "buzz_locked" } }) => {
        // Skip for whoever actually pressed — Buzzer.tsx already played the
        // sound for them the instant they tapped, with zero network delay.
        if (payload.winner_user_id !== profile?.id) sounds.buzzer();
        hydrate();
      })
      .on("broadcast", { event: "faceoff_correct" }, ({ payload }: { payload: FeudSessionEvent & { type: "faceoff_correct" } }) => {
        showFlash(payload.kept_by_default ? `🛡️ Not beaten — "${payload.text}" holds for ${payload.points} pts!` : `✅ "${payload.text}" — ${payload.points} pts!`);
        sounds.correct();
        sounds.boardReveal();
        hydrate();
      })
      .on("broadcast", { event: "faceoff_rebuttal_open" }, ({ payload }: { payload: FeudSessionEvent & { type: "faceoff_rebuttal_open" } }) => {
        showFlash(`🎯 "${payload.text}" — ${payload.points} pts, but not the top answer!`);
        sounds.boardReveal();
        hydrate();
      })
      .on("broadcast", { event: "faceoff_miss" }, ({ payload }: { payload: FeudSessionEvent & { type: "faceoff_miss" } }) => {
        showFlash("❌ Not on the board!");
        if (payload.timed_out) sounds.noAnswer();
        else sounds.wrong();
        hydrate();
      })
      .on("broadcast", { event: "faceoff_next_pair" }, () => {
        sounds.questionFlash();
        hydrate();
      })
      .on("broadcast", { event: "faceoff_all_missed" }, ({ payload }: { payload: FeudSessionEvent & { type: "faceoff_all_missed" } }) => {
        showFlash("😬 Nobody took control!");
        if (payload.timed_out) sounds.noAnswer();
        else sounds.wrong();
        hydrate();
      })
      .on("broadcast", { event: "board_started" }, () => {
        sounds.questionFlash();
        hydrate();
      })
      .on("broadcast", { event: "board_correct" }, ({ payload }: { payload: FeudSessionEvent & { type: "board_correct" } }) => {
        showFlash(`✅ "${payload.text}" — ${payload.points} pts!`);
        sounds.correct();
        sounds.boardReveal();
        hydrate();
      })
      .on("broadcast", { event: "board_strike" }, ({ payload }: { payload: FeudSessionEvent & { type: "board_strike" } }) => {
        showFlash("❌ STRIKE!");
        if (payload.timed_out) sounds.noAnswer();
        else sounds.wrong();
        hydrate();
      })
      .on("broadcast", { event: "board_cleared" }, () => {
        showFlash("🎉 Board cleared!");
        sounds.correct();
        sounds.boardReveal();
        hydrate();
      })
      .on("broadcast", { event: "steal_started" }, ({ payload }: { payload: FeudSessionEvent & { type: "steal_started" } }) => {
        showFlash("🔁 Three strikes — steal time!");
        if (payload.timed_out) sounds.noAnswer();
        else sounds.wrong();
        setHuddle([]);
        hydrate();
      })
      .on("broadcast", { event: "round_complete" }, ({ payload }: { payload: FeudSessionEvent & { type: "round_complete" } }) => {
        showFlash(payload.outcome === "stolen" ? "🕵️ Stolen!" : "🛡️ Defended!");
        if (payload.outcome === "stolen") sounds.correct();
        else if (payload.timed_out) sounds.noAnswer();
        else sounds.wrong();
        sounds.boardReveal();
        hydrate();
      })
      .on("broadcast", { event: "lost_reveal_answer" }, () => {
        sounds.boardReveal();
        hydrate();
      })
      .on("broadcast", { event: "main_game_ended" }, ({ payload }: { payload: FeudSessionEvent & { type: "main_game_ended" } }) => {
        const myTeam = latestStateRef.current?.my_team;
        const tied = payload.team_a_score === payload.team_b_score;
        if (tied) {
          showFlash("🤝 It's a tie!");
        } else if (myTeam) {
          const teamAWon = payload.team_a_score > payload.team_b_score;
          const myTeamWon = (myTeam === "A") === teamAWon;
          showFlash(myTeamWon ? "🎉 You won the main game!" : "😔 Main game over — you didn't win this one.");
        }
        hydrate();
      })
      .on("broadcast", { event: "fastmoney_setup" }, () => hydrate())
      .on("broadcast", { event: "fastmoney_player_started" }, () => hydrate())
      .on("broadcast", { event: "fastmoney_reveal_ready" }, () => hydrate())
      .on("broadcast", { event: "fastmoney_answer_revealed" }, ({ payload }: { payload: FeudSessionEvent & { type: "fastmoney_answer_revealed" } }) => {
        // If either player blanked on this one, that's the more useful cue
        // to hear than the generic reveal ding.
        const p = payload as unknown as { answer: string | null; points: number };
        if (p.answer === null || p.points === 0) sounds.noAnswer();
        else sounds.boardReveal();
        hydrate();
      })
      .on("broadcast", { event: "player_removed" }, ({ payload }: { payload: { user_id: string } }) => {
        const roster = [...(latestStateRef.current?.roster_a ?? []), ...(latestStateRef.current?.roster_b ?? [])];
        const who = roster.find((p) => p.user_id === payload.user_id)?.profiles?.username ?? "Someone";
        showFlash(payload.user_id === profile?.id ? "You were removed from this game." : `${who} was removed from the game`);
        hydrate();
      })
      .on("broadcast", { event: "phase_changed" }, () => hydrate())
      .on("broadcast", { event: "game_started" }, () => hydrate())
      .on("broadcast", { event: "session_ended" }, () => hydrate())
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [sessionId, hydrate, showFlash, profile?.id]);

  // Huddle chat — ephemeral, client-to-client broadcast only (nothing persisted,
  // nothing scored). Scoped per round so it clears itself out naturally.
  useEffect(() => {
    if (!sessionId || !state?.round || state.round.status !== "steal") return;
    const roundIdx = state.round.round_index;
    const channel = supabase
      .channel(`feud-huddle-${sessionId}-${roundIdx}`)
      .on("broadcast", { event: "message" }, ({ payload }: { payload: { username: string; text: string } }) => {
        setHuddle((prev) => [...prev, payload]);
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [sessionId, state?.round?.status, state?.round?.round_index]);

  // Main-game-end sound — separate from, and earlier than, the full
  // session-end sound below (that one fires after Fast Money too). Same
  // winner/loser-per-team logic, no delay needed since there's no
  // intro/reveal sequence gating this one.
  const playedMainEndSoundRef = useRef(false);
  useEffect(() => {
    if (!state || playedMainEndSoundRef.current) return;
    if (state.session.status !== "main_ended") return;
    playedMainEndSoundRef.current = true;
    const { team_a_score, team_b_score } = state.session;
    if (team_a_score === team_b_score) {
      sounds.setFinished();
      return;
    }
    const winningTeam: Team = team_a_score > team_b_score ? "A" : "B";
    if (state.my_team === winningTeam) sounds.winner();
    else if (state.my_team) sounds.loser();
  }, [state]);

  // Session-end sound when the game ends — once per session. A "set
  // finished" or "ended early" intro plays first, then whoever's on the
  // winning team gets the winner sound, the other team gets the loser
  // sound. A tie gets neither (there's no clear outcome to react to).
  const playedEndSoundRef = useRef(false);
  const latestStateRef = useRef(state);
  latestStateRef.current = state;
  useEffect(() => {
    if (!state || playedEndSoundRef.current) return;
    if (state.session.status !== "ended") return;
    playedEndSoundRef.current = true;
    // The intro (finished vs. cut short) always plays. The winner/loser
    // follow-up only plays if there's an actual team assigned and an actual
    // winner — read from a ref rather than closing over `state` directly,
    // since this runs after playSessionEnd's delay and state may have
    // moved on by then.
    sounds.playSessionEnd(state.completed, () => {
      const s = latestStateRef.current;
      if (!s || !s.my_team) return;
      const { team_a_score, team_b_score } = s.session;
      if (team_a_score === team_b_score) return; // tie — no personal outcome to announce
      const winningTeam: Team = team_a_score > team_b_score ? "A" : "B";
      if (s.my_team === winningTeam) sounds.winner();
      else sounds.loser();
    });
  }, [state]);

  function sendHuddleMessage() {
    if (!huddleInput.trim() || !sessionId || !state?.round) return;
    const channel = supabase.channel(`feud-huddle-${sessionId}-${state.round.round_index}`);
    channel.send({ type: "broadcast", event: "message", payload: { username: profile?.username ?? "Someone", text: huddleInput.trim() } });
    setHuddle((prev) => [...prev, { username: profile?.username ?? "You", text: huddleInput.trim() }]);
    setHuddleInput("");
  }

  // Returns the server's answer, or { error } with the server's message (409s are mostly benign races, like
  // someone else buzzing first or a step that already moved on).
  async function callPlay(action: string, extra: Record<string, unknown> = {}): Promise<any> {
    if (!sessionId) return null;
    const { data, error } = await invokeFunction<any>("feud-play", { action, session_id: sessionId, ...extra });
    if (error) {
      console.warn(action, error);
      return { error };
    }
    return data;
  }

  function usernameFor(userId: string | null): string {
    if (!userId) return "";
    const all = [...(state?.roster_a ?? []), ...(state?.roster_b ?? [])];
    return all.find((p) => p.user_id === userId)?.profiles?.username ?? "Someone";
  }

  // The server runs the game. Everyone here (players and spectators) just tells it "something may be due"
  // at the stored deadline and every 30 seconds; whichever call arrives first moves the game on.
  const dueMs = state && state.session.status !== "ended" ? state.session.due_ms : null;
  useFeudPacer(state && state.session.status !== "ended" ? sessionId : undefined, dueMs, (r) => {
    if (r.changed) hydrate();
  });

  // Redraw countdowns ("Next question in 5…") while a timed pause is on screen.
  const [, setTick] = useState(0);
  const needsTick = !!state && (state.session.status === "fastmoney_setup" || state.session.status.endsWith("_reveal") || state.round?.status === "complete" || state.round?.status === "reveal");
  useEffect(() => {
    if (!needsTick) return;
    const t = window.setInterval(() => setTick((n) => n + 1), 250);
    return () => window.clearInterval(t);
  }, [needsTick]);

  async function handleLeave() {
    const playing = !!state && state.my_team !== null && state.session.status !== "ended";
    if (playing && !window.confirm("Leave this game? You won't earn rewards and can't rejoin it.")) return;
    if (playing) await callPlay("abandon");
    navigate("/games");
  }

  // Who has the room open without a seat in it: the Watching list. Display only.
  const present = useRoomPresence(
    "feud",
    sessionId,
    profile && state
      ? { id: profile.id, name: profile.username, avatar: profile.avatar_url ?? null, role: state.my_team ? "player" : "watcher" }
      : null
  );
  const watchers = present.filter((u) => u.role === "watcher").map((u) => ({ id: u.id, name: u.name, avatar: u.avatar }));

  async function handlePlayAgain() {
    if (!sessionId) return;
    setPlayAgainBusy(true);
    setPlayAgainError(null);
    const { error: err } = await invokeFunction("feud-play", { action: "play_again", session_id: sessionId });
    setPlayAgainBusy(false);
    if (err) {
      setPlayAgainError(String(err));
      return;
    }
    navigate("/feud/lobby");
  }

  if (loading || !state) {
    return (
      <div className="center-screen">
        <div className="spinner" />
      </div>
    );
  }

  const { session, round, my_team } = state;
  const isMyTurn = (userId: string | null) => !!userId && userId === profile?.id;
  const teamName = (t: Team | null | undefined) => (t === "A" ? session.team_a_name : t === "B" ? session.team_b_name : "");
  const inRound = (session.status === "live" || session.status === "tiebreaker") && !!round;
  const buyin = state.pot?.buyin ?? session.pot_buyin ?? 0;
  const potNames: Record<string, string> = Object.fromEntries([...state.roster_a, ...state.roster_b].map((p) => [p.user_id, p.profiles?.username ?? "Player"]));
  const roundChip = inRound && round ? (round.status === "complete" ? `Round ${round.round_index + 1} complete` : `Round ${round.round_index + 1}`) : session.status === "main_ended" ? "Main game over" : session.status === "ended" ? "Game over" : session.status.startsWith("fastmoney") ? "Fast Money" : "";
  const finalTied = session.team_a_score === session.team_b_score;
  const finalWinner: Team | null = finalTied ? null : session.team_a_score > session.team_b_score ? "A" : "B";
  const railStatus = (t: Team) =>
    session.status === "ended" ? (finalTied ? "Tied" : finalWinner === t ? "1st · winner" : "2nd") : teamName(t);
  const railTone = (t: Team): "turn" | "win" | "muted" =>
    session.status === "ended" ? (finalWinner === t ? "win" : "muted") : t === "A" ? "turn" : "muted";
  // The starter (while still playing) or a MOD can remove people until the game ends.
  const canRemove = session.status !== "ended" && (!!profile?.is_mod || (session.host_id === profile?.id && my_team !== null));
  const removable = (id: string) => canRemove && id !== profile?.id;

  async function handleRemove(id: string, name: string) {
    const lastOfTeam = [state!.roster_a, state!.roster_b].some((r) => r.length === 1 && r[0].user_id === id);
    const warning = lastOfTeam ? " They're the only one on their team, so the game will end." : "";
    if (!window.confirm(`Remove ${name} from this game? They can't rejoin it. Any buy-in goes back to them.${warning}`)) return;
    const { error } = await invokeFunction("feud-play", { action: "remove_player", session_id: sessionId, target_user_id: id });
    if (error) showFlash(error);
    hydrate();
  }

  const railPlayers: RailPlayer[] = [
    ...state.roster_a.map((p) => ({ id: p.user_id, removable: removable(p.user_id), name: p.user_id === profile?.id ? `${p.profiles?.username ?? "Player"} (you)` : p.profiles?.username ?? "Player", avatar: p.profiles?.avatar_url ?? null, status: railStatus("A"), tone: railTone("A") })),
    ...state.roster_b.map((p) => ({ id: p.user_id, removable: removable(p.user_id), name: p.user_id === profile?.id ? `${p.profiles?.username ?? "Player"} (you)` : p.profiles?.username ?? "Player", avatar: p.profiles?.avatar_url ?? null, status: railStatus("B"), tone: railTone("B") })),
  ];

  return (
    <div className="app-shell">
      <AppHeader />
      <div className="container">
        <div className="ur-grid">
          <div className="ur-main">
            <div className="up-bar">
              <div className="up-chips">
                <button className="btn btn-ghost btn-sm" onClick={handleLeave}>
                  Leave game
                </button>
                <button className="btn btn-secondary btn-sm" onClick={() => setShowRules(true)}>
                  ❓ Rules
                </button>
              </div>
              {roundChip && <span className="up-chip">{roundChip}</span>}
            </div>

            {showRules && <FeudRulesModal onClose={() => setShowRules(false)} />}

            {inRound && round && (
              <div className="up-chips">
                {buyin > 0 && <span className="up-chip">Pot {formatDeskbits(state.pot?.total ?? 0)}</span>}
                {round.controlling_team && <span className="up-chip up-chip--turn">{teamName(round.controlling_team)} has control</span>}
                {round.status === "board" || round.status === "steal" || round.status === "faceoff_decision" ? (
                  <span className="up-chip">{round.points_pot} pts in play</span>
                ) : null}
              </div>
            )}

            {flash && (
              <div className="card feud-reveal-flash text-center" role="status" style={{ fontWeight: 700, fontSize: "1.1rem" }}>
                {flash}
              </div>
            )}

            {(session.status === "main_ended" || session.status.startsWith("fastmoney") || session.status === "ended") && (
              <TeamScoreboard
                teamAName={session.team_a_name}
                teamBName={session.team_b_name}
                teamAScore={session.team_a_score}
                teamBScore={session.team_b_score}
                highlightTeam={null}
              />
            )}

            {inRound && renderRound()}
            {session.status === "main_ended" && renderMainEnded()}
            {(session.status === "fastmoney_pick" || session.status === "fastmoney_setup" || session.status === "fastmoney_p1" || session.status === "fastmoney_p2") && renderFastMoney()}
            {(session.status === "fastmoney_p1_reveal" || session.status === "fastmoney_p2_reveal" || session.status === "fastmoney_reveal") && renderFastMoneyReveal()}
            {session.status === "ended" && renderEnded()}

            <div className="up-how">
              <span className="up-how__title">How it works</span>
              <span className="up-how__text">Face-off to take the board, then answer one by one, 10 seconds each. Three strikes lets the other team steal.</span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowRules(true)}>Full rules</button>
            </div>
          </div>
          <GameRail game="feud" players={railPlayers} sessionId={sessionId} canReport={!!my_team} watchers={watchers} onRemove={handleRemove}>
            <PotPanel
              phase={session.status === "ended" ? "over" : "play"}
              team
              buyin={buyin}
              payout="winner"
              pot={state.pot ?? null}
              names={potNames}
              myId={profile?.id}
              myStake={state.my_stake ?? null}
            />
            {sessionId && (
              <RoomChat
                game="feud"
                sessionId={sessionId}
                locked={false}
                clearNote={session.status === "ended" ? "Clears in 2 min" : "Clears when the game ends"}
              />
            )}
          </GameRail>
        </div>
      </div>
    </div>
  );

  /** One team's panel on the play stage: name, score, status and roster, with whoever's up highlighted. */
  function teamPanel(team: Team) {
    const roster = team === "A" ? state!.roster_a : state!.roster_b;
    const name = teamName(team);
    const score = team === "A" ? session.team_a_score : session.team_b_score;
    const control = round?.controlling_team === team;
    const upIds = new Set<string>(
      [round?.current_turn_user_id, round?.face_off_buzz_user_id, round?.face_off_singleton_user_id, round?.face_off_active_a_user_id, round?.face_off_active_b_user_id].filter(
        (x): x is string => !!x,
      ),
    );
    return (
      <div className={"fp-team" + (control ? " fp-team--control" : "")}>
        <div className="fp-team__head">
          <span className="fp-team__name">{name}</span>
          <span className="fp-team__score">{score}</span>
        </div>
        <span className={"ur-pill " + (control ? "ur-pill--turn" : "ur-pill--muted")} style={{ alignSelf: "flex-start" }}>{control ? "Has control" : "Waiting"}</span>
        <ul className="fp-team__list">
          {roster.map((p) => (
            <li key={p.user_id} className={upIds.has(p.user_id) && round?.status !== "complete" ? "is-up" : ""}>
              <Face name={p.profiles?.username ?? "?"} avatar={p.profiles?.avatar_url ?? null} />
              <span>{p.profiles?.username}{p.user_id === profile?.id ? " (you)" : ""}</span>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  /** The play stage from the canvas: host bubble, question, team A panel | board | team B panel, then the controls. */
  function stage(opts: { say: string; board?: React.ReactNode; strikes?: number; controls?: React.ReactNode }) {
    if (!round) return null;
    return (
      <section className="fp-stage" aria-label="Question and board">
        <div className="fp-stage__top">
          <div className="tq-host">
            <BuddySprite id="foundie" found size={64} />
            <p className="tq-host__bubble" role="status" style={{ margin: 0 }}>{opts.say}</p>
          </div>
          {opts.strikes !== undefined && (
            <div className="feud-strikes" style={{ margin: 0 }} aria-label={`${opts.strikes} of 3 strikes`}>
              {[0, 1, 2].map((i) => (
                <div key={i} className={`feud-strike ${i < (opts.strikes ?? 0) ? "feud-strike--hit" : ""}`}>
                  {i < (opts.strikes ?? 0) ? "✕" : ""}
                </div>
              ))}
            </div>
          )}
        </div>
        <h2 className="fp-prompt">{round.prompt}</h2>
        <div className="fp-cols">
          {teamPanel("A")}
          <div className="fp-board">{opts.board}</div>
          {teamPanel("B")}
        </div>
        {opts.controls && <div className="fp-controls">{opts.controls}</div>}
      </section>
    );
  }

  function renderRound() {
    if (!round) return null;

    if (round.status === "faceoff") {
      const iAmActive = isMyTurn(round.face_off_active_a_user_id) || isMyTurn(round.face_off_active_b_user_id);
      const expectedUser = round.face_off_singleton_user_id ?? round.face_off_buzz_user_id;
      const buzzOpen = !round.face_off_buzz_user_id && iAmActive;
      const myTurnToAnswer = expectedUser && isMyTurn(expectedUser);
      const waitingOnSomeoneElse = expectedUser && !myTurnToAnswer;
      const rebuttalPending = round.face_off_provisional_user_id !== null;

      return stage({
        say: `Face-off! ${usernameFor(round.face_off_active_a_user_id)} vs ${usernameFor(round.face_off_active_b_user_id)}. Buzz in within 7 seconds, then you have 10 to answer.`,
        controls: (
          <>
            {rebuttalPending && (
              <p className="hint" style={{ margin: 0 }}>
                {usernameFor(round.face_off_provisional_user_id)} answered "{round.face_off_provisional_text}" for {round.face_off_provisional_points} pts, not the top answer.{" "}
                {myTurnToAnswer ? `Beat ${round.face_off_provisional_points} pts to take control!` : `${usernameFor(expectedUser)} gets a shot to beat it.`}
              </p>
            )}
            {!expectedUser && round.buzz_deadline_ms && <Timer key={round.buzz_deadline_ms} deadline={round.buzz_deadline_ms} />}
            {buzzOpen && <Buzzer onBuzz={() => callPlay("buzz")} />}
            {!buzzOpen && !expectedUser && !iAmActive && <p className="hint" style={{ margin: 0 }}>Buzzer locked. Waiting for a buzz…</p>}
            {expectedUser && (
              <>
                {round.face_off_deadline_ms && <Timer key={round.face_off_deadline_ms} deadline={round.face_off_deadline_ms} />}
                {myTurnToAnswer ? (
                  <TypedAnswerBox onSubmit={(text) => callPlay("faceoff_answer", { answer_text: text }).then(hydrate)} placeholder="Your answer…" />
                ) : (
                  waitingOnSomeoneElse && <p className="hint" style={{ margin: 0 }}>{usernameFor(expectedUser)} is answering…</p>
                )}
              </>
            )}
          </>
        ),
      });
    }

    if (round.status === "faceoff_decision") {
      const decisionIsMine = round.face_off_decision_user_id === profile?.id;
      return stage({
        say: `${teamName(round.controlling_team)} has control. Play the board or pass it?`,
        board: <FeudBoard board={round.board} />,
        controls: decisionIsMine ? (
          <div className="row" style={{ justifyContent: "center" }}>
            <button className="btn btn-primary" onClick={() => callPlay("pass_or_continue", { choice: "continue" }).then(hydrate)}>▶ Play</button>
            <button className="btn btn-secondary" onClick={() => callPlay("pass_or_continue", { choice: "pass" }).then(hydrate)}>⤴ Pass</button>
          </div>
        ) : (
          <p className="hint" style={{ margin: 0 }}>Waiting for {usernameFor(round.face_off_decision_user_id)} to choose: play or pass. No timer on this one.</p>
        ),
      });
    }

    if (round.status === "board") {
      const myTurn = isMyTurn(round.current_turn_user_id);
      return stage({
        say: `${teamName(round.controlling_team)} has control. Three strikes and ${teamName(round.opposing_team)} can steal!`,
        strikes: round.strikes,
        board: <FeudBoard board={round.board} />,
        controls: (
          <>
            {round.current_turn_deadline_ms && <Timer key={round.current_turn_deadline_ms} deadline={round.current_turn_deadline_ms} />}
            {myTurn ? (
              <TypedAnswerBox onSubmit={(text) => callPlay("board_answer", { answer_text: text }).then(hydrate)} placeholder="Your answer…" />
            ) : (
              <p className="hint" style={{ margin: 0 }}>{usernameFor(round.current_turn_user_id)}'s turn. No helping!</p>
            )}
          </>
        ),
      });
    }

    if (round.status === "steal") {
      const onOpposingTeam = my_team === round.opposing_team;
      const captainId = round.steal_captain_user_id ?? null;
      const iAmCaptain = captainId === profile?.id;

      return stage({
        say: `Steal! ${teamName(round.opposing_team)} can take ${round.points_pot} pts with one answer.`,
        strikes: 3,
        board: <FeudBoard board={round.board} />,
        controls: (
          <>
            {round.current_turn_deadline_ms && <Timer key={round.current_turn_deadline_ms} deadline={round.current_turn_deadline_ms} />}
            {onOpposingTeam ? (
              <>
                <div className="feud-huddle" style={{ width: "100%" }}>
                  <strong>🤫 Huddle up. Discuss it openly!</strong>
                  <p className="hint">{iAmCaptain ? "You give the final answer." : `${usernameFor(captainId)} will give the final answer.`}</p>
                  <div className="stack" style={{ textAlign: "left", maxHeight: "140px", overflowY: "auto", margin: "8px 0" }}>
                    {huddle.map((m, i) => (
                      <p key={i} style={{ margin: 0, fontSize: "0.9rem" }}>
                        <strong>{m.username}:</strong> {m.text}
                      </p>
                    ))}
                  </div>
                  <div className="row">
                    <input
                      type="text"
                      aria-label="Message to your team"
                      placeholder="Say something to your team…"
                      value={huddleInput}
                      onChange={(e) => setHuddleInput(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && sendHuddleMessage()}
                      style={{ flex: 1, padding: "8px 10px", borderRadius: "var(--radius-sm)", border: "1.5px solid var(--color-border)" }}
                    />
                    <button className="btn btn-sm" onClick={sendHuddleMessage}>Send</button>
                  </div>
                </div>
                {iAmCaptain && <TypedAnswerBox onSubmit={(text) => callPlay("steal_answer", { answer_text: text }).then(hydrate)} placeholder="Your team's final answer…" submitLabel="Lock it in" />}
                {!iAmCaptain && <p className="hint" style={{ margin: 0 }}>Waiting for {usernameFor(captainId)} to lock in your answer…</p>}
              </>
            ) : (
              <p className="hint" style={{ margin: 0 }}>The other team is huddling to try to steal your points…</p>
            )}
          </>
        ),
      });
    }

    if (round.status === "reveal") {
      const secs = round.reveal_next_ms ? Math.max(0, Math.ceil((round.reveal_next_ms - correctedNow()) / 1000)) : null;
      return stage({
        say: `${round.awarded_to_team ? `${teamName(round.awarded_to_team)} takes ${round.points_pot} points. ` : "Nobody took control. "}Here's the rest of the board…`,
        board: <FeudBoard board={round.board} />,
        controls: secs !== null ? <p className="hint" style={{ margin: 0 }}>Next answer in {secs}…</p> : undefined,
      });
    }

    if (round.status === "lost_reveal") {
      return stage({
        say: "Nobody took control. Here's the board.",
        board: <FeudBoard board={round.board} />,
      });
    }

    // complete
    const winnerName = round.awarded_to_team ? teamName(round.awarded_to_team) : "";
    const outcomeLine =
      round.outcome === "cleared" ? `Cleared the board and takes all ${round.points_pot} points.`
      : round.outcome === "stolen" ? `Stole the board and takes ${round.points_pot} points.`
      : round.outcome === "defended" ? `Held on against the steal and takes ${round.points_pot} points.`
      : "Nobody took control, so no points this round.";
    const controlling = round.controlling_team;
    const other: Team | null = controlling ? (controlling === "A" ? "B" : "A") : null;
    // What each team did this round, in a few words.
    const teamLine = (t: Team): { text: string; pts: number } => {
      const won = round.awarded_to_team === t;
      const pts = won ? round.points_pot : 0;
      if (round.outcome === "cleared") return { text: won ? "Cleared the board" : "Waited out the board", pts };
      if (round.outcome === "stolen") return { text: won ? "Stole the board" : "Struck out and got stolen from", pts };
      if (round.outcome === "defended") return { text: won ? "Held on against the steal" : "Had a strike in the steal", pts };
      return { text: "Nobody took control", pts };
    };
    const rows: Team[] = controlling && other ? [round.awarded_to_team ?? controlling, round.awarded_to_team === controlling || !round.awarded_to_team ? other : controlling] : ["A", "B"];
    const nextSecs = round.next_round_ms ? Math.max(0, Math.ceil((round.next_round_ms - correctedNow()) / 1000)) : null;
    return (
      <>
        <section className="ug-win" aria-live="polite">
          <span className="ug-win__chip">{winnerName ? `Round ${round.round_index + 1} winner` : `Round ${round.round_index + 1} complete`}</span>
          <h2 className="ug-win__name">{winnerName || "No winner"}</h2>
          <p className="text-muted" style={{ margin: 0 }}>{outcomeLine}</p>
          <p className="text-muted t-body-sm" style={{ margin: 0 }} role="status">
            {nextSecs !== null ? `Next round starts in ${nextSecs} second${nextSecs === 1 ? "" : "s"}` : "Next round starting…"}
          </p>
        </section>
        <section className="ul-card" aria-labelledby="fr-h">
          <h2 className="t-h2" id="fr-h" style={{ margin: 0 }}>Round {round.round_index + 1} results</h2>
          <ol className="ug-rows">
            {rows.map((t) => {
              const line = teamLine(t);
              return (
                <li key={t} className={"ug-row" + (round.awarded_to_team === t ? " ug-row--win" : "")}>
                  <span className="ur-face ur-face--initial" style={{ width: 28, height: 28 }} aria-hidden="true">{teamName(t).trim()[0]?.toUpperCase()}</span>
                  <span className="ug-row__name">{teamName(t)}</span>
                  <span className="text-muted">{line.text}</span>
                  <span className="ug-row__rank" style={{ textAlign: "right" }}>+{line.pts}</span>
                </li>
              );
            })}
          </ol>
          <p style={{ margin: 0, fontWeight: 700 }}>{round.prompt}</p>
          <FeudBoard board={round.board} />
          <p className="text-muted t-body-sm" style={{ margin: 0 }}>Fast Money goes to the team with the most points.</p>
        </section>
      </>
    );
  }

  function renderMainEnded() {
    const { team_a_score, team_b_score, team_a_name, team_b_name } = session;
    const tied = team_a_score === team_b_score;
    const teamAWon = team_a_score > team_b_score;
    const myTeamWon = !tied && !!my_team && (my_team === "A") === teamAWon;
    const myTeamLost = !tied && !!my_team && !myTeamWon;

    return (
      <div className="card text-center">
        <h2>{tied ? "🤝 It's a tie!" : myTeamWon ? "🎉 Your team won the main game!" : "Main game over"}</h2>
        <p style={{ fontWeight: 700, fontSize: "1.1rem" }}>
          {team_a_name} {team_a_score} — {team_b_score} {team_b_name}
        </p>
        {tied ? (
          <p className="text-muted">Scores are tied. A tiebreaker is coming up.</p>
        ) : (
          <p className="text-muted">
            {myTeamWon ? "Get ready — Fast Money is coming up!" : `${teamAWon ? team_a_name : team_b_name} is heading to Fast Money.`}
          </p>
        )}

        {myTeamLost && (
          <div style={{ marginTop: "16px" }}>
            {choseToWatchFastMoney ? (
              <p className="hint">👀 Sticking around — hang tight, Fast Money is coming up.</p>
            ) : (
              <div className="row" style={{ justifyContent: "center" }}>
                <button className="btn btn-secondary btn-sm" onClick={() => setChoseToWatchFastMoney(true)}>
                  👀 Watch Fast Money
                </button>
                <button className="btn btn-ghost btn-sm" onClick={() => navigate("/games")}>
                  Back to games
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  function renderFastMoney() {
    const iAmP1 = session.fastmoney_player1_id === profile?.id;
    const iAmP2 = session.fastmoney_player2_id === profile?.id;
    const activeSlot = session.status === "fastmoney_p1" ? 1 : session.status === "fastmoney_p2" ? 2 : null;
    const isMyTurnNow = (activeSlot === 1 && iAmP1) || (activeSlot === 2 && iAmP2);
    const fmTeamName = session.fastmoney_team === "A" ? session.team_a_name : session.team_b_name;
    const nameOf = (id: string | null) => usernameFor(id) || "A player";

    if (session.status === "fastmoney_pick") {
      const roster = session.fastmoney_team === "A" ? state!.roster_a : state!.roster_b;
      const onTeam = my_team === session.fastmoney_team;
      return (
        <div className="card text-center">
          <h2>💰 Fast Money!</h2>
          <p className="text-muted">
            {fmTeamName} is going to Fast Money. {onTeam ? "Choose who plays first and who plays second." : "They're choosing their two players."}
          </p>
          {session.phase_ends_ms && <Timer key={session.phase_ends_ms} deadline={session.phase_ends_ms} />}
          {onTeam ? (
            <FeudFastMoneyPicker
              roster={roster}
              selfId={profile?.id}
              onPick={async (p1, p2) => {
                const res = await callPlay("fastmoney_pick", { player1_id: p1, player2_id: p2 });
                if (res?.error) return res.error as string;
                hydrate();
                return null;
              }}
            />
          ) : (
            <p className="hint">Hang tight, Fast Money starts as soon as they've chosen.</p>
          )}
        </div>
      );
    }

    if (session.status === "fastmoney_setup") {
      const secs = session.phase_ends_ms ? Math.max(0, Math.ceil((session.phase_ends_ms - correctedNow()) / 1000)) : null;
      return (
        <div className="card text-center">
          <h2>💰 Fast Money!</h2>
          <p className="text-muted">
            {iAmP1 || iAmP2 ? "You're playing!" : `${fmTeamName} is up.`} {nameOf(session.fastmoney_player1_id)} goes first, then {nameOf(session.fastmoney_player2_id)}.
          </p>
          <p className="hint">Questions in {secs ?? 5}…</p>
        </div>
      );
    }

    const deadline = activeSlot === 1 ? session.fastmoney_p1_deadline_ms : session.fastmoney_p2_deadline_ms;

    if (!isMyTurnNow) {
      return (
        <div className="card text-center">
          <h2>💰 Fast Money</h2>
          <p className="text-muted">
            {nameOf(activeSlot === 1 ? session.fastmoney_player1_id : session.fastmoney_player2_id)} is answering now. No peeking, everyone else waits for the reveal!
          </p>
          {deadline && <Timer key={deadline} deadline={deadline} />}
        </div>
      );
    }

    const answeredIndices = new Set(state!.fast_money?.answered_indices ?? []);
    const total = state!.fast_money_total_questions || FASTMONEY_QUESTION_COUNT;

    return (
      <div className="card">
        <h2 className="text-center">💰 Your Fast Money run!</h2>
        {deadline && <Timer key={deadline} deadline={deadline} />}
        <p className="hint text-center">
          {activeSlot === 1
            ? `Answer as many as you can, ${answeredIndices.size} of ${total} locked in.`
            : "Your teammate's answers were already shown. If you repeat one, it won't count, so try something else."}
        </p>
        <div className="stack">
          {Array.from({ length: total }).map((_, i) => (
            <div key={i} className="card card--tight">
              <strong>{state!.fast_money?.prompts?.[i] ?? `Question ${i + 1}`}</strong>
              {answeredIndices.has(i) ? (
                <p className="hint">✓ Locked in</p>
              ) : (
                <>
                  <TypedAnswerBox
                    autoFocus={false}
                    submitLabel="Lock in"
                    placeholder="Your answer…"
                    onSubmit={async (text) => {
                      const result = await callPlay("fastmoney_answer", { question_index: i, answer_text: text });
                      if (result?.duplicate) {
                        setFmDuplicateFlag(i);
                        setTimeout(() => setFmDuplicateFlag((cur) => (cur === i ? null : cur)), 3000);
                      } else if (result?.saved) {
                        hydrate();
                      }
                    }}
                  />
                  {fmDuplicateFlag === i && <p className="error-text">🚫 Buzz! That answer's already been given. Try something else.</p>}
                </>
              )}
            </div>
          ))}
        </div>
      </div>
    );
  }

  function renderFastMoneyReveal() {
    const slot = session.status === "fastmoney_p2_reveal" ? 2 : 1;
    const secs = session.phase_ends_ms ? Math.max(0, Math.ceil((session.phase_ends_ms - correctedNow()) / 1000)) : null;
    const who = usernameFor(slot === 1 ? session.fastmoney_player1_id : session.fastmoney_player2_id);
    return (
      <div className="card text-center">
        <h2>💰 Fast Money: {who ? `${who}'s answers` : "the reveal"}</h2>
        <p className="feud-pot">Running total: {session.fastmoney_total_points} / 200</p>
        <div className="stack" style={{ marginTop: "16px", textAlign: "left" }}>
          {state!.fast_money_revealed.map((r) => (
            <div key={r.question_index} className="card card--tight">
              <strong>{r.prompt}</strong>
              {r.player1 && (
                <p style={{ margin: "4px 0" }}>
                  {usernameFor(session.fastmoney_player1_id) || "Player 1"}: {r.player1.answer_text || "—"} ({r.player1.points_awarded} pts)
                </p>
              )}
              {r.player2 && (
                <p style={{ margin: 0 }}>
                  {usernameFor(session.fastmoney_player2_id) || "Player 2"}: {r.player2.answer_text || "—"} ({r.player2.points_awarded} pts)
                </p>
              )}
            </div>
          ))}
        </div>
        <p className="hint">{secs !== null ? `Next in ${secs}…` : "Next answer coming up…"}</p>
      </div>
    );
  }

  function renderEnded() {
    const tied = session.team_a_score === session.team_b_score;
    const winnerTeam: Team | null = tied ? null : session.team_a_score > session.team_b_score ? "A" : "B";
    const st = state!;
    const rosterOf = (t: Team) => (t === "A" ? state!.roster_a : state!.roster_b).map((p) => p.profiles?.username).filter(Boolean).join(", ");
    const order: Team[] = winnerTeam === "B" ? ["B", "A"] : ["A", "B"];
    return (
      <>
        <section className="ug-win" aria-live="polite">
          <span className="ug-win__chip">{winnerTeam ? "Winning team" : "Game over"}</span>
          <h2 className="ug-win__name">{winnerTeam ? teamName(winnerTeam) : "It's a tie!"}</h2>
          <p className="text-muted" style={{ margin: 0 }}>
            {session.fastmoney_total_points >= 200
              ? "Cleared Fast Money and won the grand prize."
              : session.fastmoney_total_points > 0
                ? `Fast Money total: ${session.fastmoney_total_points}, not quite 200.`
                : winnerTeam ? "Won the main game." : "Both teams finished level."}
            {st.pot?.settled && !st.pot.refunded && winnerTeam ? ` The table pot of ${formatDeskbits(st.pot.total)} was split between the winning team.` : st.pot?.refunded ? " The table pot was refunded." : ""}
          </p>
          <p className="text-muted t-body-sm" style={{ margin: 0 }}>This chat clears in 2 minutes</p>
        </section>
        <div className="ul-pair">
        <section className="ul-card" aria-labelledby="fe-h">
          <h2 className="t-h2" id="fe-h" style={{ margin: 0 }}>Final standings</h2>
          <ol className="ug-rows">
            {order.map((t, i) => (
              <li key={t} className={"ug-row" + (winnerTeam === t ? " ug-row--win" : "")}>
                <span className="ur-face ur-face--initial" style={{ width: 28, height: 28 }} aria-hidden="true">{teamName(t).trim()[0]?.toUpperCase()}</span>
                <span className="ug-row__name">{teamName(t)}</span>
                <span className="text-muted">{rosterOf(t)}</span>
                <span className="ug-row__rank" style={{ textAlign: "right" }}>{tied ? "Tied" : i === 0 ? "1st" : "2nd"} · {t === "A" ? session.team_a_score : session.team_b_score}</span>
              </li>
            ))}
          </ol>
          <p className="text-muted t-body-sm" style={{ margin: 0 }}>Everyone who stayed until the end took part. Leaving early earns nothing.</p>
          <div className="ul-actions">
            {!!my_team && !st.i_left && (
              <button className="btn btn-primary" disabled={playAgainBusy} onClick={handlePlayAgain}>
                {playAgainBusy ? <span className="spinner" /> : "Play again"}
              </button>
            )}
            <button className="btn btn-secondary btn-sm" onClick={() => navigate("/feud/lobby")}>Back to the lobby</button>
            <button className="btn btn-ghost btn-sm" onClick={() => navigate("/games")}>Back to Reality Break</button>
          </div>
          {playAgainError && <p className="error-text" role="alert" style={{ margin: 0 }}>{playAgainError}</p>}
          {st.my_stake?.status === "paid" && st.my_stake.payout > 0 && (
            <p className="text-muted t-body-sm" style={{ margin: 0 }}>You received {formatDeskbits(st.my_stake.payout)} deskbits from the table pot.</p>
          )}
        </section>
        <GameHallOfFame game="feud" gameName="Family Feud" myId={profile?.id} refreshKey={`${sessionId}-over`} />
        </div>
      </>
    );
  }
}

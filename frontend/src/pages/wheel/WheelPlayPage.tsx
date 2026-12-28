import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { FunctionsHttpError } from "@supabase/supabase-js";
import AppHeader from "../../components/AppHeader";
import Timer from "../../components/Timer";
import Buzzer from "../../components/Buzzer";
import WheelBoard from "../../components/WheelBoard";
import WheelLetterTracker from "../../components/WheelLetterTracker";
import WheelSpinner from "../../components/WheelSpinner";
import WheelScoreboard from "../../components/WheelScoreboard";
import WheelTeamScoreboard from "../../components/WheelTeamScoreboard";
import WheelRulesModal from "../../components/WheelRulesModal";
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
import { useWheelPacer } from "../../lib/useWheelPacer";
import { endsTurn, useWheelSpinHold } from "../../lib/useWheelSpinHold";
import { WHEEL_CONSONANTS, WHEEL_VOWELS, WHEEL_VOWEL_COST, wedgeLabel } from "../../lib/wheelConstants";
import type { RoomPot, WheelParticipant, WheelRoundPublic, WheelSessionEvent, WheelSessionPublic, WheelTeam, WheelWedge } from "../../types";

type WheelState = {
  session: WheelSessionPublic;
  roster: WheelParticipant[];
  teams: WheelTeam[];
  my_team_id: string | null;
  round: WheelRoundPublic | null;
  is_playing: boolean;
  i_left?: boolean;
  due_ms?: number | null;
  pot?: RoomPot | null;
  my_stake?: { amount: number; status: string; payout: number } | null;
};

function wedgeSound(wedge: WheelWedge) {
  switch (wedge.type) {
    case "bankrupt":
      sounds.bankrupt();
      return;
    case "lose_turn":
      sounds.wrong();
      return;
    case "wild_card":
      sounds.wildCard();
      return;
    case "mystery":
      sounds.suspenseReveal();
      return;
    case "free_play":
      sounds.freePlaySaved();
      return;
    default:
      return;
  }
}

export default function WheelPlayPage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const { profile } = useAuth();

  const [state, setState] = useState<WheelState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const [showRules, setShowRules] = useState(false);
  const [spinning, setSpinning] = useState(false);
  const [lastWedge, setLastWedge] = useState<WheelWedge | null>(null);
  const [spinTargetWedge, setSpinTargetWedge] = useState<WheelWedge | null>(null);
  const [showVowelPicker, setShowVowelPicker] = useState(false);
  const [solveDraft, setSolveDraft] = useState("");
  const [bonusConsonants, setBonusConsonants] = useState<string[]>([]);
  const [bonusVowel, setBonusVowel] = useState<string | null>(null);
  const [bonusSolveDraft, setBonusSolveDraft] = useState("");
  const [, setTick] = useState(0);
  const [playAgainBusy, setPlayAgainBusy] = useState(false);
  const [playAgainError, setPlayAgainError] = useState<string | null>(null);

  const flashTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { held: wheelHeld, heldRef, hold, land, release, reset, runOrQueue } = useWheelSpinHold();

  const showFlash = useCallback((msg: string) => {
    setFlash(msg);
    if (flashTimeout.current) clearTimeout(flashTimeout.current);
    flashTimeout.current = setTimeout(() => setFlash(null), 3500);
  }, []);

  const hydrate = useCallback(async (): Promise<WheelState | undefined> => {
    if (!sessionId) return;
    const { data, error } = await supabase.functions.invoke("get-wheel-state", { body: { session_id: sessionId } });
    if (error || data?.error) {
      console.error(error ?? data?.error);
      return;
    }
    recordServerTime(data.server_now_ms);
    // Mid-spin: drop this snapshot. The wheel fetches a fresh one once it has landed.
    if (heldRef.current) return;
    setState(data as WheelState);
    setLoading(false);
    return data as WheelState;
  }, [sessionId, heldRef]);

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  useEffect(() => {
    if (!state) return;
    if (state.session.status === "lobby" || state.session.status === "starting") navigate("/wheel/lobby");
  }, [state?.session.status, navigate]);

  // The server keeps time. This only tells it "something may be due" (a timer, the pause between
  // rounds, a Bonus Round deadline) and that this player is still here.
  useWheelPacer(sessionId, state && state.session.status !== "ended" ? state.due_ms ?? null : null, () => hydrate());

  useEffect(() => {
    setBonusConsonants([]);
    setBonusVowel(null);
    setBonusSolveDraft("");
  }, [state?.session.status]);

  function usernameFor(userId: string | null | undefined): string {
    if (!userId) return "";
    return state?.roster.find((p) => p.user_id === userId)?.profiles?.username ?? "Someone";
  }

  function teamNameFor(teamId: string | null | undefined): string {
    if (!teamId) return "";
    return state?.teams.find((t) => t.id === teamId)?.name ?? "A team";
  }

  useEffect(() => {
    if (!sessionId) return;

    const channel = supabase
      .channel(`wheel-session-${sessionId}`)
      .on("broadcast", { event: "game_started" }, () => {
        sounds.sessionStart();
        hydrate();
      })
      .on("broadcast", { event: "round_started" }, () => {
        sounds.questionFlash();
        setLastWedge(null);
        setShowVowelPicker(false);
        hydrate();
      })
      .on("broadcast", { event: "tiebreaker_started" }, () => {
        showFlash("Tied! Do-or-Die round starting…");
      })
      .on("broadcast", { event: "buzz_won" }, ({ payload }: { payload: WheelSessionEvent & { type: "buzz_won" } }) => {
        if (payload.user_id !== profile?.id) sounds.buzzer();
        hydrate();
      })
      .on("broadcast", { event: "spin_result" }, ({ payload }: { payload: WheelSessionEvent & { type: "spin_result" } }) => {
        setSpinning(true);
        setLastWedge(null);
        setSpinTargetWedge(payload.wedge);
        setShowVowelPicker(false);
        land(
          payload.wedge,
          () => {
            setSpinning(false);
            setLastWedge(payload.wedge);
            wedgeSound(payload.wedge);
          },
          () => {
            // The turn is over, so don't carry this result into the next one.
            if (endsTurn(payload.wedge)) setLastWedge(null);
            hydrate();
          }
        );
      })
      .on("broadcast", { event: "mystery_resolved" }, ({ payload }: { payload: WheelSessionEvent & { type: "mystery_resolved" } }) => {
        sounds.suspenseReveal();
        if (payload.outcome === "bankrupt") showFlash(`${usernameFor(payload.user_id)} risked it and lost everything!`);
        else if (payload.outcome === "big_win") showFlash(`${usernameFor(payload.user_id)} risked it and won big!`);
        else showFlash(`${usernameFor(payload.user_id)} took the safe ${payload.value} points.`);
        hydrate();
      })
      .on("broadcast", { event: "vowel_bought" }, () => {
        sounds.vowelBought();
        hydrate();
      })
      .on("broadcast", { event: "consonant_called" }, ({ payload }: { payload: WheelSessionEvent & { type: "consonant_called" } }) => {
        if (payload.hit) sounds.correct();
        else {
          sounds.wrong();
          // A miss ends the turn immediately (locked out / control passed) —
          // with no pause between the call and the screen moving on, a miss
          // can look identical to the press not having registered at all.
          // This flash is the "yes, that went through, it just wasn't in
          // the puzzle" confirmation for whoever called it (and info for
          // everyone else watching).
          showFlash(`${usernameFor(payload.user_id)} called ${payload.letter} — not in the puzzle.`);
        }
        hydrate();
      })
      .on("broadcast", { event: "extra_call_available" }, () => {
        showFlash("Wild Card! Call one more consonant.");
        hydrate();
      })
      .on("broadcast", { event: "free_play_saved" }, () => {
        showFlash("Free Play saved that turn!");
        hydrate();
      })
      .on("broadcast", { event: "solve_attempt_started" }, ({ payload }: { payload: WheelSessionEvent & { type: "solve_attempt_started" } }) => {
        sounds.suspenseReveal();
        showFlash(`${usernameFor(payload.user_id)} is attempting to solve!`);
        hydrate();
      })
      .on("broadcast", { event: "solve_missed" }, () => {
        sounds.wrong();
        hydrate();
      })
      .on("broadcast", { event: "turn_ended" }, () => runOrQueue(() => hydrate()))
      .on("broadcast", { event: "turn_passed" }, ({ payload }: { payload: WheelSessionEvent & { type: "turn_passed" } }) => {
        runOrQueue(() => {
          showFlash(`${usernameFor(payload.to_user_id)}'s turn to spin!`);
          hydrate();
        });
      })
      .on("broadcast", { event: "turn_timed_out" }, () => runOrQueue(() => hydrate()))
      .on("broadcast", { event: "round_ended" }, ({ payload }: { payload: WheelSessionEvent & { type: "round_ended" } }) => {
        runOrQueue(() => {
          if (payload.solved) sounds.roundSolved();
          else sounds.noAnswer();
          hydrate();
        });
      })
      .on("broadcast", { event: "bonus_setup" }, () => {
        sounds.suspenseReveal();
        hydrate();
      })
      .on("broadcast", { event: "bonus_category_chosen" }, () => {
        sounds.questionFlash();
        hydrate();
      })
      .on("broadcast", { event: "bonus_board_revealed" }, () => {
        sounds.sessionStart();
        hydrate();
      })
      .on("broadcast", { event: "bonus_resolved" }, ({ payload }: { payload: WheelSessionEvent & { type: "bonus_resolved" } }) => {
        sounds.playSessionEnd(true, () => (payload.won ? sounds.winner() : sounds.loser()));
        hydrate();
      })
      .on("broadcast", { event: "player_left" }, ({ payload }: { payload: { user_id: string; why?: string } }) => {
        const removed = payload.why === "removed";
        if (payload.user_id !== profile?.id) showFlash(`${usernameFor(payload.user_id)} ${removed ? "was removed from" : "left"} the game.`);
        else if (removed) showFlash("You were removed from this game.");
        hydrate();
      })
      .on("broadcast", { event: "bonus_player_changed" }, () => hydrate())
      .on("broadcast", { event: "session_ended" }, () => hydrate())
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
      reset();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, hydrate, showFlash, profile?.id]);

  // A buzz can be turned down because someone else got there first. Say who, using fresh state.
  async function explainLostBuzz(error: unknown, fallback: string) {
    const reason = error instanceof FunctionsHttpError ? await error.context.json().then((b: { error?: string }) => b?.error).catch(() => undefined) : undefined;
    const fresh = await hydrate();
    const winnerId = fresh?.round?.turn_phase === "awaiting_consonant" ? fresh.round.active_user_id : null;
    if (winnerId && winnerId !== profile?.id) {
      const name = fresh?.roster.find((p) => p.user_id === winnerId)?.profiles?.username ?? "Someone";
      showFlash(`Too slow! Someone buzzed first! ${name} is trying to guess a consonant.`);
    } else {
      showFlash(reason ?? fallback);
    }
  }

  async function callPlay(action: string, extra: Record<string, unknown> = {}, opts: { silent?: boolean } = {}) {
    if (!sessionId) return null;
    setBusy(true);
    if (action === "spin") hold(() => hydrate());
    const { data, error } = await supabase.functions.invoke("wheel-play", { body: { action, session_id: sessionId, ...extra } });
    setBusy(false);
    if (error || data?.error) {
      const message = data?.error ?? "Something went wrong";
      console.warn(action, message);
      if (action === "buzz") {
        await explainLostBuzz(error, message);
        return null;
      }
      // Auto-fired timeout actions (buzz_timeout / turn_timeout /
      // solve_timeout / bonus_solve_timeout) are called from a <Timer>'s
      // onExpire, not a button press. buzz_timeout in particular renders
      // for EVERY client watching the buzz-open screen — eligible players,
      // locked-out players, and pure spectators alike — so the instant that
      // deadline passes, several clients race to report it at once. Exactly
      // one of those requests actually resolves the round; the rest lose
      // the race and get back an error ("The buzzer has already been won",
      // "No round in progress", "Not timed out yet"). That's expected, not
      // a real problem — the correct state is already on its way via the
      // broadcast + hydrate() below — so callers pass silent:true for these
      // to skip the flash. Surfacing it anyway is what made it look like
      // random members were hitting mystery errors mid-game for no reason
      // they'd actually done anything.
      if (!opts.silent) showFlash(message);
      if (action === "spin") release();
      hydrate();
      return null;
    }
    // Buzzing, calling a consonant, buying a vowel, attempting to solve,
    // etc. all need the ACTING client's own screen to reflect the result
    // right away — it shouldn't have to wait on its own broadcast (buzz_won,
    // consonant_called, ...) to round-trip back to itself before it can
    // show the next prompt. That dependency is what made the buzzer look
    // stuck after being pressed: it worked server-side (turn_phase moved
    // to "awaiting_consonant"), but nothing refetched locally until the
    // broadcast arrived. "spin" is the deliberate exception — its outcome
    // must stay hidden until the wheel animation finishes, which the
    // spin_result broadcast + SPIN_ANIMATION_MS timeout below already
    // handles; hydrating immediately here would reveal the wedge before
    // the wheel visually stops spinning.
    if (action !== "spin") runOrQueue(() => hydrate());
    return data;
  }

  // Redraws once a second while a round's results are on screen, for the "next step in N seconds" line.
  const resultsShowing = !!state && (state.session.status === "live" || state.session.status === "tiebreaker") && !!state.round && state.round.status !== "active";
  useEffect(() => {
    if (!resultsShowing) return;
    const t = window.setInterval(() => setTick((n) => n + 1), 1000);
    return () => window.clearInterval(t);
  }, [resultsShowing]);

  // Who has the room open without a seat in it: the Watching list. Display only.
  const present = useRoomPresence(
    "wheel",
    sessionId,
    profile && state
      ? { id: profile.id, name: profile.username, avatar: profile.avatar_url ?? null, role: state.is_playing ? "player" : "watcher" }
      : null
  );
  const watchers = present.filter((u) => u.role === "watcher").map((u) => ({ id: u.id, name: u.name, avatar: u.avatar }));

  async function handlePlayAgain() {
    if (!sessionId) return;
    setPlayAgainBusy(true);
    setPlayAgainError(null);
    const { error: err } = await invokeFunction("wheel-play", { action: "play_again", session_id: sessionId });
    setPlayAgainBusy(false);
    if (err) {
      setPlayAgainError(String(err));
      return;
    }
    navigate("/wheel/lobby");
  }

  if (loading || !state) {
    return (
      <div className="center-screen">
        <div className="spinner" />
      </div>
    );
  }

  const { session, roster, teams, my_team_id, round, is_playing, i_left, pot, my_stake } = state;
  const buyin = pot?.buyin ?? session.pot_buyin ?? 0;
  const potNames: Record<string, string> = Object.fromEntries(roster.map((p) => [p.user_id, p.profiles?.username ?? "Player"]));
  const myId = profile?.id;
  const isTeamMode = session.game_mode === "team";
  const isMyTurn = round?.active_user_id === myId;
  const myTeam = teams.find((t) => t.id === my_team_id);
  const isMyTurnToRepresent = !!myTeam && myTeam.members.find((m) => m.line_position === myTeam.current_rep_index)?.user_id === myId;
  const iAmLockedOut = isTeamMode ? !!round?.locked_out_team_ids.includes(my_team_id ?? "") : !!round?.locked_out_user_ids.includes(myId ?? "");
  const iAmWinner = session.winner_user_id === myId;
  const scoreKey = isTeamMode ? my_team_id ?? "" : myId ?? "";
  const myRoundScore = round?.round_scores?.[scoreKey] ?? 0;
  const usedVowelSet = new Set(round?.guessed_letters ?? []);
  const usedConsonantSet = new Set(round?.guessed_letters ?? []);

  async function handleLeaveGame() {
    if (!window.confirm("Leave this game? You'll earn nothing from it and can't rejoin. The game carries on without you.")) return;
    const ok = await callPlay("abandon", {}, { silent: true });
    if (ok) navigate("/games");
  }

  const leaveButton =
    is_playing && session.status !== "ended" ? (
      <button className="btn btn-ghost btn-sm" disabled={busy} onClick={handleLeaveGame}>
        Leave game
      </button>
    ) : null;

  // The starter (while still playing) or a MOD can remove people until the Bonus Round starts.
  const canRemove =
    (session.status === "live" || session.status === "tiebreaker") &&
    (!!profile?.is_mod || (session.host_id === myId && is_playing));

  async function handleRemove(id: string, name: string) {
    const inGame = roster.filter((p) => !p.abandoned_at);
    const teamsLeft = new Set(inGame.filter((p) => p.user_id !== id).map((p) => p.team_id)).size;
    const ends = isTeamMode ? teamsLeft < 2 : inGame.length <= 2;
    const warning = ends ? " This ends the game, since there won't be enough left to play." : "";
    if (!window.confirm(`Remove ${name} from this game? They can't rejoin it. Any buy-in goes back to them.${warning}`)) return;
    await callPlay("remove_player", { target_user_id: id });
    hydrate();
  }

  // One short status per player (or team) for the room rail: whose turn it is, else this round's points.
  const railPlayers: RailPlayer[] = isTeamMode
    ? teams.map((t) => {
        const turn = round?.status === "active" && round.active_team_id === t.id;
        return {
          id: t.id,
          name: t.id === my_team_id ? `${t.name} (your team)` : t.name,
          avatar: null,
          status: session.status === "ended" ? `${t.total_points}` : turn ? "Turn" : `${round?.round_scores?.[t.id] ?? 0}`,
          tone: turn ? ("turn" as const) : session.winner_team_id === t.id ? ("win" as const) : ("muted" as const),
          members: canRemove
            ? t.members.filter((m) => !m.abandoned_at && m.user_id !== myId).map((m) => ({ id: m.user_id, name: m.profiles?.username ?? "Player" }))
            : undefined,
        };
      })
    : roster.map((p) => {
        const turn = round?.status === "active" && round.active_user_id === p.user_id;
        const base = { id: p.user_id, name: p.user_id === myId ? `${p.profiles?.username ?? "Player"} (you)` : p.profiles?.username ?? "Player", avatar: p.profiles?.avatar_url ?? null, removable: canRemove && !p.abandoned_at && p.user_id !== myId };
        if (p.abandoned_at) return { ...base, status: "Left", tone: "muted" as const };
        if (session.status === "ended") return { ...base, status: `${p.total_points}`, tone: session.winner_user_id === p.user_id ? ("win" as const) : ("muted" as const) };
        if (turn) return { ...base, status: p.user_id === myId ? "Your turn" : "Turn", tone: "turn" as const };
        return { ...base, status: `${round?.round_scores?.[p.user_id] ?? 0}`, tone: "muted" as const };
      });
  const rail = (
    <GameRail game="wheel" players={railPlayers} sessionId={sessionId} canReport={is_playing} watchers={watchers} onRemove={handleRemove}>
      <PotPanel
        phase={session.status === "ended" ? "over" : "play"}
        team={isTeamMode}
        buyin={buyin}
        payout={pot?.payout ?? session.pot_payout ?? "winner"}
        pot={pot ?? null}
        names={potNames}
        myId={profile?.id}
        myStake={my_stake ?? null}
      />
      {sessionId && (
        <RoomChat game="wheel" sessionId={sessionId} locked={false} clearNote={session.status === "ended" ? "Clears in 2 min" : "Clears when the game ends"} />
      )}
    </GameRail>
  );
  const topBar = (chip: string) => (
    <div className="up-bar">
      <div className="up-chips">
        {leaveButton}
        <button className="btn btn-secondary btn-sm" onClick={() => setShowRules(true)}>
          ❓ Rules
        </button>
      </div>
      <span className="up-chip">{chip}</span>
    </div>
  );

  // ---------------- Left the game ----------------
  if (i_left && session.status !== "ended") {
    return (
      <div className="app-shell">
        <AppHeader />
        <div className="container container--narrow">
          <div className="card text-center">
            <h2 style={{ marginTop: 0 }}>You&apos;re out of this game</h2>
            <p className="text-muted">It carries on without you, and you can't rejoin this one. You can join or start another once it ends.</p>
            <button className="btn btn-secondary" onClick={() => navigate("/games")}>
              Back to games
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ---------------- Ended screen ----------------
  if (session.status === "ended") {
    const winnerTotal = isTeamMode
      ? teams.find((t) => t.id === session.winner_team_id)?.total_points ?? 0
      : roster.find((p) => p.user_id === session.winner_user_id)?.total_points ?? 0;
    const winnerLabel = isTeamMode
      ? session.winner_team_id
        ? `${teamNameFor(session.winner_team_id)} (${usernameFor(session.winner_user_id)})`
        : null
      : session.winner_user_id
        ? usernameFor(session.winner_user_id)
        : null;
    const standings = isTeamMode
      ? [...teams].sort((x, y) => y.total_points - x.total_points).map((t) => ({ id: t.id, name: t.name, avatar: null as string | null, points: t.total_points, win: t.id === session.winner_team_id }))
      : [...roster].sort((x, y) => y.total_points - x.total_points).map((p) => ({ id: p.user_id, name: p.profiles?.username ?? "Player", avatar: p.profiles?.avatar_url ?? null, points: p.total_points, win: p.user_id === session.winner_user_id }));
    const ordinal = (n: number) => (n === 1 ? "1st" : n === 2 ? "2nd" : n === 3 ? "3rd" : `${n}th`);
    return (
      <div className="app-shell">
        <AppHeader />
        <div className="container">
          <div className="ur-grid">
            <div className="ur-main">
              {topBar("Game over")}
              {showRules && <WheelRulesModal onClose={() => setShowRules(false)} />}

              <section className="ug-win" aria-live="polite">
                <span className="ug-win__chip">{winnerLabel ? "Game winner" : "Game over"}</span>
                <h1 className="ug-win__name">{winnerLabel ?? "Game ended"}</h1>
                <p className="text-muted" style={{ margin: 0 }}>
                  {session.end_reason === "walkover"
                    ? "The game ended early because too few players were left."
                    : session.end_reason === "idle"
                      ? "The game was closed because nobody was active."
                      : session.end_reason === "mod"
                        ? "A mod ended this game."
                        : winnerLabel
                          ? `Finished with ${winnerTotal} points${session.bonus_won ? `, including ${session.bonus_points_awarded ?? 0} from the Bonus Round` : ""}.`
                          : "This game ended without a winner."}
                  {pot?.refunded ? " The table pot was refunded." : ""}
                  {pot?.settled && !pot.refunded && buyin > 0 ? ` The table pot of ${formatDeskbits(pot.total)} deskbits was paid out.` : ""}
                </p>
                <p className="text-muted t-body-sm" style={{ margin: 0 }}>This chat clears in 2 minutes</p>
              </section>

              {session.bonus_won !== null && (
                <section className="ul-card" aria-labelledby="wg-bonus">
                  <h2 className="t-h2" id="wg-bonus" style={{ margin: 0 }}>Bonus Round</h2>
                  <p style={{ margin: 0, fontWeight: 700 }}>
                    {session.bonus_won ? `🏆 Solved the Bonus Round for ${session.bonus_points_awarded} points!` : "Didn't solve the Bonus Round."}
                  </p>
                  {session.bonus_solved_phrase && <p className="text-muted" style={{ margin: 0 }}>The phrase was: <strong>{session.bonus_solved_phrase}</strong></p>}
                </section>
              )}

              <div className="ul-pair">
              <section className="ul-card" aria-labelledby="wg-standings">
                <h2 className="t-h2" id="wg-standings" style={{ margin: 0 }}>Final standings</h2>
                <ol className="ug-rows">
                  {standings.map((e, i) => (
                    <li key={e.id} className={"ug-row" + (e.win ? " ug-row--win" : "")}>
                      <Face name={e.name} avatar={e.avatar} />
                      <span className="ug-row__name">{e.name}</span>
                      <span className="text-muted">{e.points} pts</span>
                      <span className="ug-row__rank" style={{ textAlign: "right" }}>{ordinal(i + 1)}</span>
                    </li>
                  ))}
                </ol>
                <p className="text-muted t-body-sm" style={{ margin: 0 }}>Everyone who stayed until the end took part. Leaving early earns nothing.</p>
                <div className="ul-actions">
                  {is_playing && (
                    <button className="btn btn-primary" disabled={playAgainBusy} onClick={handlePlayAgain}>
                      {playAgainBusy ? <span className="spinner" /> : "Play again"}
                    </button>
                  )}
                  <button className="btn btn-secondary btn-sm" onClick={() => navigate("/wheel/lobby")}>Back to the lobby</button>
                  <button className="btn btn-ghost btn-sm" onClick={() => navigate("/games")}>Back to Reality Break</button>
                </div>
                {playAgainError && <p className="error-text" role="alert" style={{ margin: 0 }}>{playAgainError}</p>}
                {is_playing && my_stake?.status === "paid" && my_stake.payout > 0 && (
                  <p className="text-muted t-body-sm" style={{ margin: 0 }}>You received {formatDeskbits(my_stake.payout)} deskbits from the table pot.</p>
                )}
              </section>
              <GameHallOfFame game="wheel" gameName="Wheel of Fortune" myId={profile?.id} refreshKey={`${sessionId}-over`} />
              </div>
            </div>
            {rail}
          </div>
        </div>
      </div>
    );
  }

  // ---------------- Bonus Round screens ----------------
  if (session.status === "bonus_category_choice" || session.status === "bonus_letter_choice" || session.status === "bonus_solving") {
    return (
      <div className="app-shell">
        <AppHeader />
        <div className="container">
          <div className="ur-grid">
          <div className="ur-main">
          {topBar("Bonus Round")}
          {showRules && <WheelRulesModal onClose={() => setShowRules(false)} />}
          {flash && (
            <div className="card text-center" role="status" style={{ fontWeight: 700 }}>
              {flash}
            </div>
          )}
          <div className="card text-center">
            <h2 style={{ marginTop: 0 }}>🎁 Bonus Round</h2>
            <p className="text-muted">
              {isTeamMode ? `${teamNameFor(session.winner_team_id)}'s ${usernameFor(session.winner_user_id)}` : usernameFor(session.winner_user_id)} is playing for the grand prize!
            </p>
          </div>

          {session.status === "bonus_category_choice" && (
            <div className="card">
              {session.bonus_deadline_ms && <Timer deadline={session.bonus_deadline_ms} onExpire={() => callPlay("advance", {}, { silent: true })} />}
              {iAmWinner ? (
                <>
                  <p style={{ fontWeight: 700, textAlign: "center" }}>Choose a category:</p>
                  <div className="stack">
                    {(session.bonus_category_choices ?? []).map((c) => (
                      <button key={c.id} className="btn btn-secondary btn-block" disabled={busy} onClick={() => callPlay("bonus_choose_category", { category_id: c.id })}>
                        {c.name}
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <p className="text-muted text-center" style={{ margin: 0 }}>Waiting on {usernameFor(session.winner_user_id)} to choose a category…</p>
              )}
            </div>
          )}

          {session.status === "bonus_letter_choice" && (
            <div className="card">
              {session.bonus_deadline_ms && <Timer deadline={session.bonus_deadline_ms} onExpire={() => callPlay("advance", {}, { silent: true })} />}
              <p className="text-muted text-center">
                Category: <strong>{session.bonus_category_name}</strong> · Given letters: <strong>{session.bonus_given_letters.join(" ")}</strong>
              </p>
              {iAmWinner ? (
                <>
                  <p style={{ fontWeight: 700, textAlign: "center" }}>Pick 3 consonants and 1 vowel:</p>
                  <div className="wheel-keypad">
                    {WHEEL_CONSONANTS.filter((c) => !session.bonus_given_letters.includes(c)).map((c) => (
                      <button
                        key={c}
                        type="button"
                        className="wheel-keypad__key"
                        disabled={busy || (bonusConsonants.includes(c) ? false : bonusConsonants.length >= 3)}
                        style={bonusConsonants.includes(c) ? { borderColor: "var(--color-primary)", background: "var(--color-primary-soft)" } : undefined}
                        onClick={() => setBonusConsonants((cs) => (cs.includes(c) ? cs.filter((x) => x !== c) : cs.length < 3 ? [...cs, c] : cs))}
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                  <div className="wheel-keypad" style={{ gridTemplateColumns: "repeat(4, 1fr)" }}>
                    {WHEEL_VOWELS.filter((v) => !session.bonus_given_letters.includes(v)).map((v) => (
                      <button
                        key={v}
                        type="button"
                        className="wheel-keypad__key wheel-keypad__key--vowel"
                        disabled={busy}
                        style={bonusVowel === v ? { borderColor: "var(--color-primary)" } : undefined}
                        onClick={() => setBonusVowel(v)}
                      >
                        {v}
                      </button>
                    ))}
                  </div>
                  <button
                    className="btn btn-primary btn-block"
                    style={{ marginTop: "12px" }}
                    disabled={busy || bonusConsonants.length !== 3 || !bonusVowel}
                    onClick={() => callPlay("bonus_choose_letters", { consonants: bonusConsonants, vowel: bonusVowel })}
                  >
                    Reveal the board
                  </button>
                </>
              ) : (
                <p className="text-muted text-center" style={{ margin: 0 }}>Waiting on {usernameFor(session.winner_user_id)} to pick letters…</p>
              )}
            </div>
          )}

          {session.status === "bonus_solving" && (
            <>
              <WheelBoard maskedPhrase={session.bonus_masked_phrase ?? ""} categoryName={session.bonus_category_name ?? ""} />
              <div className="card">
                {session.bonus_deadline_ms && <Timer deadline={session.bonus_deadline_ms} onExpire={() => callPlay("bonus_solve_timeout", {}, { silent: true })} />}
                {iAmWinner ? (
                  <>
                    <div className="field">
                      <input
                        type="text"
                        autoFocus
                        placeholder="Solve the puzzle…"
                        value={bonusSolveDraft}
                        onChange={(e) => setBonusSolveDraft(e.target.value)}
                        onKeyDown={(e) => e.key === "Enter" && bonusSolveDraft.trim() && callPlay("bonus_solve", { guess: bonusSolveDraft.trim() })}
                      />
                    </div>
                    <button
                      className="btn btn-primary btn-block"
                      disabled={busy || !bonusSolveDraft.trim()}
                      onClick={() => callPlay("bonus_solve", { guess: bonusSolveDraft.trim() })}
                    >
                      Solve!
                    </button>
                  </>
                ) : (
                  <p className="text-muted text-center" style={{ margin: 0 }}>Watching {usernameFor(session.winner_user_id)} go for it…</p>
                )}
              </div>
            </>
          )}
          </div>
          {rail}
          </div>
        </div>
      </div>
    );
  }

  // ---------------- Main round screens (live / tiebreaker) ----------------
  return (
    <div className="app-shell">
      <AppHeader />
      <div className="container">
       <div className="ur-grid">
        <div className="ur-main">
        {topBar(round && round.status !== "active" ? `Round ${round.round_index + 1} complete` : round?.is_tiebreaker ? "Do-or-Die Tiebreaker" : `Round ${(round?.round_index ?? 0) + 1} of 5`)}

        {showRules && <WheelRulesModal onClose={() => setShowRules(false)} />}

        {round?.status === "active" && (
          <div className="up-chips">
            {buyin > 0 && <span className="up-chip">Pot {formatDeskbits(pot?.total ?? 0)}</span>}
            {isMyTurn && <span className="up-chip up-chip--turn">Your turn!</span>}
            {isMyTurn && <span className="up-chip">Round total: {myRoundScore}</span>}
          </div>
        )}

        {flash && (
          <div className="card text-center" role="status" style={{ fontWeight: 700 }}>
            {flash}
          </div>
        )}

        {round && round.status === "active" && (
          <div className="tq-host">
            <BuddySprite id="foundie" found size={64} />
            <p className="tq-host__bubble" role="status" style={{ margin: 0 }}>
              {isMyTurn
                ? round.turn_phase === "awaiting_action"
                  ? `Spin it, ${profile?.username ?? "friend"}! Or buy a vowel, or solve.`
                  : round.turn_phase === "awaiting_solve_guess"
                    ? "Type the whole phrase. You've got this!"
                    : "Your move!"
                : round.turn_phase === "buzz_open"
                  ? "Tiebreaker! Buzz in to take the next turn."
                  : `${isTeamMode ? teamNameFor(round.active_team_id) : usernameFor(round.active_user_id)} is up.`}
            </p>
          </div>
        )}
        {round && <WheelBoard maskedPhrase={round.masked_phrase} categoryName={round.category_name} />}
        {round && <WheelLetterTracker guessedLetters={round.guessed_letters} />}

        {round && round.status !== "active" && (() => {
          // Built from the round the server stored, so it is still here after a refresh.
          const solved = round.status === "solved" && !!round.solved_by_user_id;
          const solverTeamId = isTeamMode ? roster.find((p) => p.user_id === round.solved_by_user_id)?.team_id ?? null : null;
          const solverKey = isTeamMode ? solverTeamId ?? "" : round.solved_by_user_id ?? "";
          const solverLabel = isTeamMode ? `${teamNameFor(solverTeamId)} (${usernameFor(round.solved_by_user_id)})` : usernameFor(round.solved_by_user_id);
          const banked = round.round_scores?.[solverKey] ?? 0;
          const nextSecs = round.ended_at_ms ? Math.max(0, Math.ceil((round.ended_at_ms + 5000 - correctedNow()) / 1000)) : null;
          const rows = isTeamMode
            ? teams.map((t) => ({ id: t.id, name: t.name, avatar: null as string | null, pts: round.round_scores?.[t.id] ?? 0 }))
            : roster.filter((p) => !p.abandoned_at).map((p) => ({ id: p.user_id, name: p.profiles?.username ?? "Player", avatar: p.profiles?.avatar_url ?? null, pts: round.round_scores?.[p.user_id] ?? 0 }));
          const sortedRows = [...rows].sort((x, y) => (y.id === solverKey ? 1 : 0) - (x.id === solverKey ? 1 : 0) || y.pts - x.pts);
          return (
            <>
              <section className="ug-win" aria-live="polite">
                <span className="ug-win__chip">{solved ? `Round ${round.round_index + 1} winner` : `Round ${round.round_index + 1} over`}</span>
                <h2 className="ug-win__name">{solved ? solverLabel : "Nobody solved it"}</h2>
                <p className="text-muted" style={{ margin: 0 }}>
                  {solved ? `Solved the puzzle and banked ${banked} points.` : "Nobody solved this one, so no points were banked."}
                </p>
                <p className="text-muted t-body-sm" style={{ margin: 0 }} role="status">
                  {nextSecs !== null ? `The next step starts in ${nextSecs} second${nextSecs === 1 ? "" : "s"}` : "The next step starts in a moment…"}
                </p>
              </section>
              <section className="ul-card" aria-labelledby="wr-h">
                <h2 className="t-h2" id="wr-h" style={{ margin: 0 }}>Round {round.round_index + 1} results</h2>
                <ol className="ug-rows">
                  {sortedRows.map((e) => (
                    <li key={e.id} className={"ug-row" + (solved && e.id === solverKey ? " ug-row--win" : "")}>
                      <Face name={e.name} avatar={e.avatar} />
                      <span className="ug-row__name">{e.name}</span>
                      <span className="text-muted">{solved && e.id === solverKey ? "Solved the puzzle" : e.pts > 0 ? "Points weren't banked" : "No points this round"}</span>
                      <span className="ug-row__rank" style={{ textAlign: "right" }}>{solved && e.id === solverKey ? `+${banked}` : "+0"}</span>
                    </li>
                  ))}
                </ol>
                <p className="text-muted t-body-sm" style={{ margin: 0 }}>The puzzle was {round.masked_phrase} ({round.category_name}).</p>
              </section>
            </>
          );
        })()}

        {round?.status === "active" && round.turn_phase === "buzz_open" && (
          <div className="card text-center">
            {round.turn_deadline_ms && <Timer deadline={round.turn_deadline_ms} onExpire={() => callPlay("advance", {}, { silent: true })} />}
            {!is_playing || (isTeamMode ? !round.eligible_team_ids.includes(my_team_id ?? "") : !round.eligible_user_ids.includes(myId ?? "")) ? (
              <p className="text-muted">
                {!is_playing
                  ? "Just watching this round."
                  : round.is_tiebreaker
                    ? "Your team isn't tied for the lead, so you're just watching this tiebreaker."
                    : "Just watching this round."}
              </p>
            ) : iAmLockedOut ? (
              <p className="text-muted">{isTeamMode ? "Your team is" : "You're"} locked out until {isTeamMode ? "another team" : "someone else"} guesses a correct consonant.</p>
            ) : isTeamMode && !isMyTurnToRepresent ? (
              <p className="text-muted">
                Waiting on your teammate {usernameFor(myTeam?.members.find((m) => m.line_position === myTeam.current_rep_index)?.user_id)} to buzz in for {myTeam?.name}…
              </p>
            ) : (
              <Buzzer onBuzz={() => callPlay("buzz")} disabled={busy} label="BUZZ IN" />
            )}
          </div>
        )}

        {round?.status === "active" && isMyTurn && (
          <div className="card">
            {round.turn_deadline_ms && !wheelHeld && (
              <Timer
                deadline={round.turn_deadline_ms}
                onExpire={() =>
                  round.turn_phase === "awaiting_solve_guess"
                    ? callPlay("solve_timeout", {}, { silent: true })
                    : callPlay("turn_timeout", {}, { silent: true })
                }
              />
            )}

            {round.turn_phase === "awaiting_action" && (
              <>
                <div className="wp-action">
                <WheelSpinner spinning={spinning} targetWedge={spinTargetWedge} resultLabel={lastWedge ? wedgeLabel(lastWedge) : null} />
                <div className="wp-action__side">
                <p className="text-center" style={{ margin: "0", fontWeight: 800 }}>{myRoundScore} points</p>
                {!showVowelPicker ? (
                  <div className="stack">
                    <button className="btn btn-primary btn-block" disabled={busy || wheelHeld} onClick={() => callPlay("spin")}>
                      🎡 Spin the wheel
                    </button>
                    <button
                      className="btn btn-secondary btn-block"
                      disabled={busy || wheelHeld || myRoundScore < WHEEL_VOWEL_COST}
                      onClick={() => setShowVowelPicker(true)}
                    >
                      Buy a vowel ({WHEEL_VOWEL_COST} pts)
                    </button>
                    <button className="btn btn-secondary btn-block" disabled={busy || wheelHeld} onClick={() => callPlay("start_solve_attempt")}>
                      Solve the puzzle
                    </button>
                  </div>
                ) : (
                  <>
                    <p className="text-center hint">Pick a vowel:</p>
                    <div className="wheel-keypad" style={{ gridTemplateColumns: "repeat(5, 1fr)" }}>
                      {WHEEL_VOWELS.map((v) => (
                        <button
                          key={v}
                          type="button"
                          className="wheel-keypad__key wheel-keypad__key--vowel"
                          disabled={busy || usedVowelSet.has(v)}
                          onClick={() => callPlay("buy_vowel", { letter: v }).then(() => setShowVowelPicker(false))}
                        >
                          {v}
                        </button>
                      ))}
                    </div>
                    <button className="btn btn-ghost btn-sm" onClick={() => setShowVowelPicker(false)}>
                      Cancel
                    </button>
                  </>
                )}
                </div>
                </div>
              </>
            )}

            {round.turn_phase === "awaiting_consonant" && (
              <>
                {round.pending_wedge ? (
                  <>
                    <WheelSpinner spinning={false} resultLabel={wedgeLabel(round.pending_wedge)} />
                    <p className="text-center" style={{ fontWeight: 700 }}>Call a consonant:</p>
                  </>
                ) : (
                  <p className="text-center" style={{ fontWeight: 700 }}>You buzzed in! Call a consonant:</p>
                )}
                <div className="wheel-keypad">
                  {WHEEL_CONSONANTS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className="wheel-keypad__key"
                      disabled={busy || usedConsonantSet.has(c)}
                      onClick={() => callPlay("call_consonant", { letter: c })}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              </>
            )}

            {round.turn_phase === "awaiting_mystery_choice" && (
              <>
                <p className="text-center" style={{ fontWeight: 700 }}>Mystery Wedge! Take the safe points, or risk it?</p>
                <div className="row" style={{ justifyContent: "center" }}>
                  <button className="btn btn-secondary" disabled={busy} onClick={() => callPlay("mystery_choice", { choice: "take" })}>
                    Take it safe
                  </button>
                  <button className="btn btn-primary" disabled={busy} onClick={() => callPlay("mystery_choice", { choice: "risk" })}>
                    Risk it!
                  </button>
                </div>
              </>
            )}

            {round.turn_phase === "awaiting_solve_guess" && (
              <>
                <p className="text-center" style={{ fontWeight: 700 }}>Solve the puzzle!</p>
                <div className="field">
                  <input
                    type="text"
                    autoFocus
                    placeholder="Type the full phrase…"
                    value={solveDraft}
                    onChange={(e) => setSolveDraft(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && solveDraft.trim() && callPlay("submit_solve", { guess: solveDraft.trim() }).then(() => setSolveDraft(""))}
                  />
                </div>
                <button
                  className="btn btn-primary btn-block"
                  disabled={busy || !solveDraft.trim()}
                  onClick={() => callPlay("submit_solve", { guess: solveDraft.trim() }).then(() => setSolveDraft(""))}
                >
                  Submit
                </button>
              </>
            )}
          </div>
        )}

        {round?.status === "active" && round.turn_phase !== "buzz_open" && !isMyTurn && (
          <div className="card text-center">
            <p className="text-muted" style={{ margin: 0 }}>
              {isTeamMode ? `${teamNameFor(round.active_team_id)} (${usernameFor(round.active_user_id)})'s turn…` : `${usernameFor(round.active_user_id)}'s turn…`}
            </p>
            {round.turn_deadline_ms && !wheelHeld && (
              // Deadline watchdog. Normally the active player's OWN client
              // is what reports its turn timing out (the Timer further up,
              // gated on isMyTurn) — but if their device drops out from
              // under the game (backgrounded tab, locked phone, dead
              // connection, closed app) nothing ever calls turn_timeout /
              // solve_timeout, and the round just hangs on them with no
              // way for anyone else to move it along short of a MOD
              // force-ending it. Confirmed this actually happened: a real
              // session had a round sit on one player's turn for 2.5
              // minutes with zero requests from anyone before a MOD
              // stepped in — every other player was simply stuck watching
              // "so-and-so's turn…" the whole time, which is exactly what
              // reads as "got skipped."
              //
              // Every OTHER client now carries this same Timer as a
              // fallback reporter, exactly like buzz_open's timeout has
              // always worked for every watching client, not just the
              // active player — so the round can always be moved along by
              // whoever's tab is actually still alive. silent:true because
              // whichever client's report actually lands first is a
              // normal, harmless race (see callPlay). It also shows everyone the
              // countdown, including the time left to spin.
              <Timer
                deadline={round.turn_deadline_ms}
                onExpire={() =>
                  callPlay(round.turn_phase === "awaiting_solve_guess" ? "solve_timeout" : "turn_timeout", {}, { silent: true })
                }
              />
            )}
          </div>
        )}

        <div>
          {isTeamMode ? (
            <WheelTeamScoreboard teams={teams} roundScores={round?.round_scores} activeTeamId={round?.active_team_id} lockedOutTeamIds={round?.locked_out_team_ids} />
          ) : (
            <WheelScoreboard roster={roster} roundScores={round?.round_scores} activeUserId={round?.active_user_id} lockedOutUserIds={round?.locked_out_user_ids} />
          )}
        </div>

        {!is_playing && <p className="hint" style={{ margin: 0 }}>You're watching this game from the play screen.</p>}

        <div className="up-how">
          <span className="up-how__title">How it works</span>
          <span className="up-how__text">Spin, call a consonant, buy vowels with points, and solve the puzzle to win the round.</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowRules(true)}>Full rules</button>
        </div>
        </div>
        {rail}
       </div>
      </div>
    </div>
  );
}

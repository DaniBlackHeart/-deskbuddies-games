import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import AppHeader from "../../components/AppHeader";
import Timer from "../../components/Timer";
import ImpostorCardView from "../../components/ImpostorCardView";
import ImpostorClueBoard from "../../components/ImpostorClueBoard";
import ImpostorVoteResults from "../../components/ImpostorVoteResults";
import ImpostorRulesModal from "../../components/ImpostorRulesModal";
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
import { recordServerTime } from "../../lib/clockSync";
import { useImpostorPacer } from "../../lib/useImpostorPacer";
import type {
  ImpostorCard,
  ImpostorClue,
  ImpostorFinalVoteTally,
  ImpostorParticipant,
  ImpostorSessionEvent,
  ImpostorSessionPublic,
  RoomPot,
} from "../../types";

type ImpostorState = {
  session: ImpostorSessionPublic;
  roster: ImpostorParticipant[];
  clues: ImpostorClue[];
  my_card: ImpostorCard | null;
  has_voted: boolean;
  is_playing: boolean;
  pot?: RoomPot | null;
  my_stake?: { amount: number; status: string; payout: number } | null;
};

// How long the percentage-vote reveal stays on screen for an inconclusive
// vote before the next round-set's clue-giving UI takes over. A terminal
// (crew_win/impostor_win) result doesn't need this — the results just
// become a permanent part of the "ended" screen instead.
const RESULTS_REVEAL_MS = 6000;

export default function ImpostorPlayPage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const { profile } = useAuth();

  const [state, setState] = useState<ImpostorState | null>(null);
  const [loading, setLoading] = useState(true);
  const [revealed, setRevealed] = useState(false);
  const [clueDraft, setClueDraft] = useState("");
  const [selectedSuspect, setSelectedSuspect] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const [showRules, setShowRules] = useState(false);
  const [playAgainBusy, setPlayAgainBusy] = useState(false);
  const [playAgainError, setPlayAgainError] = useState<string | null>(null);
  const [lastVoteResult, setLastVoteResult] = useState<(ImpostorFinalVoteTally & { outcome: "continue" | "crew_win" | "impostor_win" }) | null>(
    null
  );
  const flashTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resultsTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const playedEndSoundRef = useRef(false);
  const latestStateRef = useRef(state);
  latestStateRef.current = state;

  const [hostId, setHostId] = useState<string | null>(null); // who started the game
  useEffect(() => {
    if (!sessionId) return;
    supabase
      .from("impostor_sessions")
      .select("host_id")
      .eq("id", sessionId)
      .maybeSingle()
      .then(({ data }) => setHostId((data?.host_id as string | undefined) ?? null));
  }, [sessionId]);

  const showFlash = useCallback((msg: string) => {
    setFlash(msg);
    if (flashTimeout.current) clearTimeout(flashTimeout.current);
    flashTimeout.current = setTimeout(() => setFlash(null), 3500);
  }, []);

  const hydrate = useCallback(async () => {
    if (!sessionId) return;
    const { data, error } = await supabase.functions.invoke("get-impostor-state", { body: { session_id: sessionId } });
    if (error || data?.error) {
      console.error(error ?? data?.error);
      return;
    }
    recordServerTime(data.server_now_ms);
    setState(data as ImpostorState);
    setLoading(false);
  }, [sessionId]);

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  useEffect(() => {
    if (!state) return;
    if (state.session.status === "lobby" || state.session.status === "starting") navigate("/impostor/lobby");
  }, [state?.session.status, navigate]);

  // Clear the vote pick whenever a fresh vote round opens.
  useEffect(() => {
    setSelectedSuspect(null);
  }, [state?.session.vote_round]);

  useEffect(() => {
    if (!sessionId) return;

    const channel = supabase
      .channel(`impostor-session-${sessionId}`)
      .on("broadcast", { event: "game_started" }, () => {
        sounds.sessionStart();
        setRevealed(false);
        setLastVoteResult(null);
        hydrate();
      })
      .on("broadcast", { event: "clue_submitted" }, () => {
        sounds.clueChime();
        hydrate();
      })
      .on("broadcast", { event: "voting_started" }, ({ payload }: { payload: ImpostorSessionEvent & { type: "voting_started" } }) => {
        sounds.suspenseReveal();
        showFlash(`Vote ${payload.vote_round}: who's the Impostor?`);
        hydrate();
      })
      .on("broadcast", { event: "vote_cast" }, () => hydrate())
      .on("broadcast", { event: "player_left" }, ({ payload }: { payload: ImpostorSessionEvent & { type: "player_left" } }) => {
        const who = latestStateRef.current?.roster.find((p) => p.user_id === payload.user_id)?.profiles?.username ?? "Someone";
        const { why } = payload as { why?: string };
        const removed = why === "removed";
        if (removed && payload.user_id === profile?.id) showFlash("You were removed from this game.");
        else showFlash(`${who} ${removed ? "was removed from" : "left"} the game`);
        // If you had voted for them, your vote was cleared: pick again.
        setSelectedSuspect((cur) => (cur === payload.user_id ? null : cur));
        hydrate();
      })
      .on("broadcast", { event: "vote_resolved" }, ({ payload }: { payload: ImpostorSessionEvent & { type: "vote_resolved" } }) => {
        sounds.suspenseReveal();
        setLastVoteResult({
          vote_round: payload.vote_round,
          tally: payload.tally,
          total_votes: payload.total_votes,
          accused_user_id: payload.accused_user_id,
          outcome: payload.outcome,
        });
        if (payload.outcome === "continue") {
          // Hold on the percentage reveal for a beat before the next
          // round-set's UI takes over — don't hydrate immediately, or the
          // "round 3, waiting on X" state would replace the results before
          // anyone's had a chance to read them. next_round_set_started
          // (which fires right after this) deliberately does NOT hydrate
          // either, for the same reason.
          if (resultsTimeout.current) clearTimeout(resultsTimeout.current);
          resultsTimeout.current = setTimeout(hydrate, RESULTS_REVEAL_MS);
        } else {
          // Game's over — go straight to the ended screen, which shows
          // this same results panel permanently rather than on a timer.
          hydrate();
        }
      })
      .on("broadcast", { event: "next_round_set_started" }, () => {
        sounds.sessionStart();
        // No hydrate() here on purpose — see the vote_resolved handler above.
      })
      .on("broadcast", { event: "game_ended" }, () => hydrate())
      .on("broadcast", { event: "session_ended" }, () => hydrate())
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
      if (resultsTimeout.current) clearTimeout(resultsTimeout.current);
    };
  }, [sessionId, hydrate, showFlash, profile?.id]);

  // Game-end sound — once per session, mirroring UnoPlayPage's pattern.
  // Personalized: the Impostor "wins" feel opposite to everyone else's,
  // so this checks my_card.is_impostor against the outcome rather than
  // just checking a single winner_id like UNO does.
  useEffect(() => {
    if (!state || playedEndSoundRef.current) return;
    if (state.session.status !== "ended") return;
    playedEndSoundRef.current = true;
    if (state.session.completed && state.session.winner) {
      sounds.playSessionEnd(true, () => {
        const s = latestStateRef.current;
        if (!s?.session.winner || !s.is_playing || !s.my_card) return;
        const iWon = s.my_card.is_impostor ? s.session.winner === "impostor" : s.session.winner === "crew";
        if (iWon) sounds.winner();
        else sounds.loser();
      });
    } else {
      sounds.sessionEndedByMod();
    }
  }, [state]);

  // The server keeps the clocks; our browser just nudges it when a deadline has
  // passed (and tells it we're still here).
  const dueMs =
    state?.session.status === "clue_giving"
      ? state.session.clue_deadline_ms
      : state?.session.status === "voting"
        ? state.session.vote_deadline_ms
        : null;
  useImpostorPacer(sessionId, dueMs, (r) => {
    if (r.status !== latestStateRef.current?.session.status) hydrate();
  });

  async function handleLeaveGame() {
    if (!window.confirm("Leave this game? You won't earn rewards from it and can't rejoin.")) return;
    setBusy(true);
    await supabase.functions.invoke("impostor-play", { body: { action: "abandon", session_id: sessionId } });
    setBusy(false);
    hydrate();
  }

  async function callPlay(action: string, extra: Record<string, unknown> = {}) {
    if (!sessionId) return null;
    setBusy(true);
    const { data, error } = await supabase.functions.invoke("impostor-play", { body: { action, session_id: sessionId, ...extra } });
    setBusy(false);
    if (error || data?.error) {
      console.warn(action, data?.error ?? error);
      if (data?.error) showFlash(data.error);
      hydrate();
      return null;
    }
    return data;
  }

  async function handleSubmitClue() {
    if (!state || !clueDraft.trim()) return;
    const result = await callPlay("submit_clue", { clue_text: clueDraft.trim(), expected_version: state.session.state_version });
    if (result) setClueDraft("");
  }

  async function handleVote(suspectUserId: string) {
    if (busy || state?.has_voted) return;
    setSelectedSuspect(suspectUserId);
    sounds.voteLock();
    await callPlay("submit_vote", { suspect_user_id: suspectUserId });
    hydrate();
  }

  function usernameFor(userId: string | null): string {
    if (!userId) return "";
    return state?.roster.find((p) => p.user_id === userId)?.profiles?.username ?? "Someone";
  }

  // Who has the room open without a seat in it: the Watching list. Display only.
  const present = useRoomPresence(
    "impostor",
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
    const { error: err } = await invokeFunction("impostor-play", { action: "play_again", session_id: sessionId });
    setPlayAgainBusy(false);
    if (err) {
      setPlayAgainError(String(err));
      return;
    }
    navigate("/impostor/lobby");
  }

  if (loading || !state) {
    return (
      <div className="center-screen">
        <div className="spinner" />
      </div>
    );
  }

  const { session, roster, clues, my_card, has_voted, is_playing, pot, my_stake } = state;
  const buyin = pot?.buyin ?? session.pot_buyin ?? 0;
  const potNames: Record<string, string> = Object.fromEntries(roster.map((p) => [p.user_id, p.profiles?.username ?? "Player"]));
  const isMyTurn = is_playing && session.current_turn_user_id === profile?.id;
  const iLeft = roster.some((p) => p.user_id === profile?.id && p.abandoned_at);
  // Prefer the live broadcast (has richer info, arrives instantly); fall
  // back to what get-impostor-state returns from the session row — needed
  // for anyone who refreshes or joins the ended screen after the fact.
  const finalResults = lastVoteResult ?? (session.final_vote_tally ? { ...session.final_vote_tally, outcome: session.winner === "crew" ? "crew_win" as const : "impostor_win" as const } : null);

  const nameOf = (id: string | null) => usernameFor(id) || "Someone";
  const impostorId = session.revealed_impostor_user_id;
  const activeRoster = roster.filter((p) => !p.abandoned_at);
  const currentRoundClues = clues.filter((c) => c.round_number === session.round_number);

  // One short status per player for the room rail.
  // The starter (while still playing) or a MOD can remove people during the game.
  const canRemove =
    (session.status === "clue_giving" || session.status === "voting") &&
    (!!profile?.is_mod || (!!hostId && hostId === profile?.id && is_playing && !iLeft));

  async function handleRemove(id: string, name: string) {
    if (!window.confirm(`Remove ${name} from this game? They can't rejoin it. Any buy-in goes back to them.\n\nIf they're the Impostor, or fewer than 3 players would be left, the game ends with no winner and every buy-in is refunded.`)) return;
    await callPlay("remove_player", { target_user_id: id });
    hydrate();
  }

  const railPlayers: RailPlayer[] = roster.map((p) => {
    const name = p.user_id === profile?.id ? `${p.profiles?.username ?? "Player"} (you)` : p.profiles?.username ?? "Player";
    const base = { id: p.user_id, name, avatar: p.profiles?.avatar_url ?? null, removable: canRemove && !p.abandoned_at && p.user_id !== profile?.id };
    if (p.abandoned_at) return { ...base, status: "Left", tone: "muted" as const };
    if (session.status === "ended") {
      if (!session.completed || !impostorId) return { ...base, status: "Played", tone: "muted" as const };
      const isImpostor = p.user_id === impostorId;
      const won = isImpostor ? session.winner === "impostor" : session.winner === "crew";
      return { ...base, status: isImpostor ? "Impostor" : "Crew", tone: won ? ("win" as const) : ("muted" as const) };
    }
    if (session.status === "voting") {
      return p.user_id === profile?.id && has_voted ? { ...base, status: "Voted", tone: "ready" as const } : { ...base, status: "Voting", tone: "muted" as const };
    }
    if (p.user_id === session.current_turn_user_id) return { ...base, status: "Writing", tone: "turn" as const };
    if (currentRoundClues.some((c) => c.user_id === p.user_id)) return { ...base, status: "Clue sent", tone: "ready" as const };
    return { ...base, status: "Waiting", tone: "muted" as const };
  });

  const rail = (
    <GameRail game="impostor" players={railPlayers} sessionId={sessionId} canReport={is_playing} watchers={watchers} onRemove={handleRemove}>
      <PotPanel
        phase={session.status === "ended" ? "over" : "play"}
        team
        sideLabel="side"
        buyin={buyin}
        payout="winner"
        pot={pot ?? null}
        names={potNames}
        myId={profile?.id}
        myStake={my_stake ?? null}
      />
      {sessionId && (
        <RoomChat
          game="impostor"
          sessionId={sessionId}
          locked={session.status === "clue_giving" || session.status === "voting"}
          lockNote="Chat is paused while the game is on, so nobody gives the word away. It opens when the game ends."
          clearNote={session.status === "ended" ? "Clears in 2 min" : "Opens when the game ends"}
        />
      )}
    </GameRail>
  );

  if (session.status === "ended") {
    const crewWon = session.winner === "crew";
    const impostorName = nameOf(impostorId);
    const crewNames = roster.filter((p) => p.user_id !== impostorId).map((p) => p.profiles?.username).filter(Boolean).join(", ");
    const tallyShare = finalResults && finalResults.total_votes > 0 && finalResults.accused_user_id
      ? `${finalResults.tally.find((t) => t.user_id === finalResults.accused_user_id)?.count ?? 0} of ${finalResults.total_votes}`
      : null;
    return (
      <div className="app-shell">
        <AppHeader />
        <div className="container">
          <div className="ur-grid">
            <div className="ur-main">
              <div className="up-bar">
                <div className="up-chips">
                  <button className="btn btn-secondary btn-sm" onClick={() => setShowRules(true)}>❓ Rules</button>
                </div>
                <span className="up-chip">Game over</span>
              </div>
              {showRules && <ImpostorRulesModal onClose={() => setShowRules(false)} />}

              <section className="ug-win" aria-live="polite">
                <span className="ug-win__chip">{session.completed ? "Game winners" : "Game over"}</span>
                <h1 className="ug-win__name">{session.completed ? (crewWon ? "The crew" : "The Impostor") : "Game ended"}</h1>
                {session.completed && impostorId && (
                  <p className="text-muted" style={{ margin: 0 }}>
                    {session.end_reason === "impostor_left"
                      ? `${impostorName} was the Impostor and left the game, so the crew wins.`
                      : crewWon
                        ? `${impostorName} was the Impostor${tallyShare ? `, and ${tallyShare} votes pointed at them` : ""}.`
                        : `${impostorName} was the Impostor and fooled the crew.`}
                    {session.revealed_secret_word ? ` The secret word was ${session.revealed_secret_word}.` : ""}
                  </p>
                )}
                {!session.completed && (
                  <p className="text-muted" style={{ margin: 0 }}>
                    {session.end_reason === "mod"
                      ? "A moderator ended this game."
                      : session.end_reason === "idle"
                        ? "This game closed because nobody was active."
                        : session.end_reason === "walkover"
                          ? "Everyone else left, so the game ended."
                          : session.end_reason === "impostor_removed"
                            ? "The Impostor was removed, so there's no winner."
                            : session.end_reason === "too_few"
                              ? "Too few players were left after a removal, so there's no winner."
                          : "This game ended without a result."}
                    {pot?.refunded ? " The table pot was refunded." : ""}
                  </p>
                )}
                {session.completed && pot?.settled && !pot.refunded && buyin > 0 && (
                  <p className="text-muted" style={{ margin: 0 }}>
                    The winning {crewWon ? "crew split" : "Impostor took"} the table pot of {formatDeskbits(pot.total)} deskbits.
                  </p>
                )}
                <p className="text-muted t-body-sm" style={{ margin: 0 }}>This chat clears in 2 minutes</p>
              </section>

              <div className="ul-pair">
              {session.completed && impostorId && (
                <section className="ul-card" aria-labelledby="ig-standings">
                  <h2 className="t-h2" id="ig-standings" style={{ margin: 0 }}>Final standings</h2>
                  <ol className="ug-rows">
                    <li className={"ug-row" + (crewWon ? " ug-row--win" : "")}>
                      <span className="ur-face ur-face--initial" style={{ width: 28, height: 28 }} aria-hidden="true">C</span>
                      <span className="ug-row__name">Crew</span>
                      <span className="text-muted">{crewNames}</span>
                      <span className="ug-row__rank" style={{ width: "auto", textAlign: "right" }}>{crewWon ? "Winners" : "Fooled"}</span>
                    </li>
                    <li className={"ug-row" + (!crewWon ? " ug-row--win" : "")}>
                      <Face name={impostorName} avatar={roster.find((p) => p.user_id === impostorId)?.profiles?.avatar_url ?? null} />
                      <span className="ug-row__name">{impostorName}</span>
                      <span className="text-muted">Impostor</span>
                      <span className="ug-row__rank" style={{ width: "auto", textAlign: "right" }}>{crewWon ? "Caught" : "Winner"}</span>
                    </li>
                  </ol>
                  <p className="text-muted t-body-sm" style={{ margin: 0 }}>Everyone who stayed until the end took part. Leaving early earns nothing.</p>
                  <div className="ul-actions">
                    {is_playing && (
                      <button className="btn btn-primary" disabled={playAgainBusy} onClick={handlePlayAgain}>
                        {playAgainBusy ? <span className="spinner" /> : "Play again"}
                      </button>
                    )}
                    <button className="btn btn-secondary btn-sm" onClick={() => navigate("/impostor/lobby")}>Back to the lobby</button>
                    <button className="btn btn-ghost btn-sm" onClick={() => navigate("/games")}>Back to Reality Break</button>
                  </div>
                  {playAgainError && <p className="error-text" role="alert" style={{ margin: 0 }}>{playAgainError}</p>}
                  {is_playing && my_stake?.status === "paid" && my_stake.payout > 0 && (
                    <p className="text-muted t-body-sm" style={{ margin: 0 }}>You received {formatDeskbits(my_stake.payout)} deskbits from the table pot.</p>
                  )}
                </section>
              )}
              <GameHallOfFame game="impostor" gameName="Impostor WHO?" myId={profile?.id} refreshKey={`${sessionId}-over`} />
              </div>

              {finalResults && (
                <ImpostorVoteResults
                  headline="How the vote went"
                  roster={roster}
                  tally={finalResults.tally}
                  totalVotes={finalResults.total_votes}
                  accusedUserId={finalResults.accused_user_id}
                  impostorUserId={impostorId}
                />
              )}

              {!(session.completed && impostorId) && (
                <div className="ul-actions">
                  {is_playing && (
                    <button className="btn btn-secondary btn-sm" onClick={() => navigate("/impostor/lobby")}>Back to the lobby</button>
                  )}
                  <button className="btn btn-primary" onClick={() => navigate("/games")}>Back to Reality Break</button>
                </div>
              )}
            </div>
            {rail}
          </div>
        </div>
      </div>
    );
  }

  const showingResults = session.status === "voting" && !!lastVoteResult && lastVoteResult.vote_round === session.vote_round;
  const roundOfSet = ((session.round_number - 1) % 2) + 1;
  const sayLine =
    session.status === "voting"
      ? "Time to vote. Who is faking it?"
      : isMyTurn
        ? my_card?.is_impostor
          ? "Blend in. Give a clue that fits the category."
          : "Give a clue without saying the word. One of you doesn't know it!"
        : `Waiting on ${nameOf(session.current_turn_user_id)} to give a clue.`;

  return (
    <div className="app-shell">
      <AppHeader />
      <div className="container">
        <div className="ur-grid">
          <div className="ur-main">
            <div className="up-bar">
              <div className="up-chips">
                {is_playing && (
                  <button className="btn btn-ghost btn-sm" disabled={busy} onClick={handleLeaveGame}>
                    Leave game
                  </button>
                )}
                <button className="btn btn-secondary btn-sm" onClick={() => setShowRules(true)}>
                  ❓ Rules
                </button>
              </div>
              <span className="up-chip">
                {showingResults && lastVoteResult
                  ? `Vote ${lastVoteResult.vote_round} complete`
                  : session.status === "voting" ? `Vote ${session.vote_round} of 2` : `Clue round ${roundOfSet} of 2`}
              </span>
            </div>

            {showRules && <ImpostorRulesModal onClose={() => setShowRules(false)} />}

            {!showingResults && (
              <div className="up-chips">
                {buyin > 0 && <span className="up-chip">Pot {formatDeskbits(pot?.total ?? 0)}</span>}
                {session.status === "clue_giving" && session.clue_deadline_ms && <Timer deadline={session.clue_deadline_ms} />}
                {session.status === "voting" && session.vote_deadline_ms && <Timer deadline={session.vote_deadline_ms} />}
                {session.status === "clue_giving" && isMyTurn && <span className="up-chip up-chip--turn">Your turn to clue</span>}
              </div>
            )}

            {flash && (
              <div className="card text-center" role="status" style={{ fontWeight: 700 }}>
                {flash}
              </div>
            )}

            {showingResults && lastVoteResult ? (
              <>
                <section className="ug-win" aria-live="polite">
                  <span className="ug-win__chip">No clear consensus</span>
                  <h2 className="ug-win__name">Nobody was caught yet</h2>
                  <p className="text-muted" style={{ margin: 0 }}>The vote didn't settle on one player, so another round of clues is coming.</p>
                  <div className="ip-countdown" aria-hidden="true">
                    <div className="ip-countdown__fill" style={{ animationDuration: `${RESULTS_REVEAL_MS}ms` }} />
                  </div>
                </section>
                <ImpostorVoteResults
                  headline={`Vote ${lastVoteResult.vote_round} results`}
                  roster={roster}
                  tally={lastVoteResult.tally}
                  totalVotes={lastVoteResult.total_votes}
                  accusedUserId={lastVoteResult.accused_user_id}
                />
              </>
            ) : (
              <section className="tq-card" aria-label="The table">
                <div className="tq-host">
                  <BuddySprite id="foundie" found size={64} />
                  <p className="tq-host__bubble" role="status" style={{ margin: 0 }}>{sayLine}</p>
                </div>

                {is_playing && my_card && (
                  <div className="ip-secret">
                    <ImpostorCardView card={my_card} revealed={revealed} onReveal={() => setRevealed(true)} />
                  </div>
                )}

                <ImpostorClueBoard clues={clues} roster={roster} currentTurnUserId={session.status === "clue_giving" ? session.current_turn_user_id : null} />

                {session.status === "clue_giving" && isMyTurn && (
                  <div className="tq-typed__row">
                    <input
                      type="text"
                      autoFocus
                      aria-label="Your clue"
                      maxLength={140}
                      placeholder="A one-word or short clue…"
                      value={clueDraft}
                      onChange={(e) => setClueDraft(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && handleSubmitClue()}
                      style={{ flex: 1, minWidth: 180 }}
                    />
                    <button className="btn btn-primary" disabled={busy || !clueDraft.trim()} onClick={handleSubmitClue}>
                      Submit clue
                    </button>
                  </div>
                )}

                {session.status === "voting" && (
                  <div className="ip-vote">
                    <p style={{ fontWeight: 700, margin: 0 }}>Vote {session.vote_round}: who's the Impostor?</p>
                    {has_voted || selectedSuspect ? (
                      <p className="text-muted" style={{ margin: 0 }}>Your vote's locked in. Waiting for everyone else…</p>
                    ) : is_playing ? (
                      <div className="impostor-vote-grid">
                        {activeRoster
                          .filter((p) => p.user_id !== profile?.id)
                          .map((p) => (
                            <button
                              key={p.user_id}
                              type="button"
                              className={`impostor-vote-option ${selectedSuspect === p.user_id ? "impostor-vote-option--selected" : ""}`}
                              disabled={busy}
                              onClick={() => handleVote(p.user_id)}
                            >
                              {p.profiles?.username}
                            </button>
                          ))}
                      </div>
                    ) : (
                      <p className="text-muted" style={{ margin: 0 }}>The players are voting.</p>
                    )}
                  </div>
                )}
              </section>
            )}

            {!is_playing && (
              <p className="hint" style={{ margin: 0 }}>
                {iLeft ? "You're out of this game, so you can't rejoin it. You can keep watching." : "You're watching this game, so there's no card or vote for you."}
              </p>
            )}

            <div className="up-how">
              <span className="up-how__title">How it works</span>
              <span className="up-how__text">Give a clue about the secret word. The Impostor only knows the category.</span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowRules(true)}>Full rules</button>
            </div>
          </div>
          {rail}
        </div>
      </div>
    </div>
  );
}

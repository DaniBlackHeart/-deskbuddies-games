import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import AppHeader from "../../components/AppHeader";
import BuddySprite from "../../components/BuddySprite";
import InBetweenCardView from "../../components/InBetweenCardView";
import { rankLabel } from "../../components/inBetweenCardArt";
import Timer from "../../components/Timer";
import InBetweenRulesModal from "../../components/InBetweenRulesModal";
import GameRail, { Face, type RailPlayer } from "../../components/GameRail";
import PotPanel from "../../components/PotPanel";
import RoomChat from "../../components/RoomChat";
import GameHallOfFame from "../../components/GameHallOfFame";
import { useRoomPresence } from "../../lib/useRoomPresence";
import { formatDeskbits } from "../../lib/roomPot";
import { supabase, invokeFunction } from "../../lib/supabaseClient";
import { useAuth } from "../../contexts/AuthContext";
import { sounds } from "../../lib/sounds";
import { useInBetweenPacer } from "../../lib/useInBetweenPacer";
import { correctedNow, recordServerTime } from "../../lib/clockSync";
import type {
  InBetweenMyHand,
  InBetweenParticipant,
  InBetweenRound,
  InBetweenRoundEntry,
  InBetweenSessionPublic,
  RoomPot,
} from "../../types";

// In Between's table. The server runs everything: it deals each player two private cards, takes everyone's Deal or Fold,
// draws the third cards, and moves on after a 5-second reveal. This page only shows what the server says this member may
// see (their own two cards while a round is being decided, and each settled round's result) and sends "deal" or "fold".

type State = {
  session: InBetweenSessionPublic;
  roster: InBetweenParticipant[];
  my_hand: InBetweenMyHand | null;
  rounds: InBetweenRound[];
  is_playing: boolean;
  is_alive: boolean;
  server_now_ms?: number;
  pot?: RoomPot | null;
  my_stake?: { amount: number; status: string; payout: number } | null;
};

const RAISE_AMOUNTS = [50, 100, 250, 500]; // the server checks them against the round's cap
const DECISION_GRACE_MS = 1000; // mirrors the server's allowance before a missed decision counts

export default function InBetweenPlayPage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const { profile } = useAuth();

  const [state, setState] = useState<State | null>(null);
  const [loading, setLoading] = useState(true);
  const [flash, setFlash] = useState<string | null>(null);
  const [showRules, setShowRules] = useState(false);
  const [busy, setBusy] = useState(false);
  const [playAgainBusy, setPlayAgainBusy] = useState(false);
  const [playAgainError, setPlayAgainError] = useState<string | null>(null);
  const [, setTick] = useState(0);
  const flashTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const playedEndSoundRef = useRef(false);
  const latestStateRef = useRef(state);
  latestStateRef.current = state;

  const showFlash = useCallback((msg: string) => {
    setFlash(msg);
    if (flashTimeout.current) clearTimeout(flashTimeout.current);
    flashTimeout.current = setTimeout(() => setFlash(null), 3500);
  }, []);

  const hydrate = useCallback(async () => {
    if (!sessionId) return;
    const { data, error } = await supabase.functions.invoke("get-in-between-state", { body: { session_id: sessionId } });
    if (error || data?.error) {
      console.error(error ?? data?.error);
      return;
    }
    recordServerTime((data as State).server_now_ms);
    setState(data as State);
    setLoading(false);
  }, [sessionId]);

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  // A game that is still a lobby belongs on the lobby page.
  const sessionStatus = state?.session.status;
  useEffect(() => {
    if (sessionStatus === "lobby" || sessionStatus === "starting") navigate("/in-between/lobby", { replace: true });
  }, [sessionStatus, navigate]);

  useEffect(() => {
    if (!sessionId) return;
    const channel = supabase
      .channel(`in-between-session-${sessionId}`)
      .on("broadcast", { event: "round_started" }, () => {
        sounds.cardDraw();
        hydrate();
      })
      .on("broadcast", { event: "player_decided" }, () => hydrate())
      .on("broadcast", { event: "betting_opened" }, () => hydrate())
      .on("broadcast", { event: "round_settled" }, () => {
        sounds.cardReveal();
        hydrate();
      })
      .on("broadcast", { event: "player_left" }, ({ payload }: { payload: { user_id: string; why?: string } }) => {
        const who = latestStateRef.current?.roster.find((p) => p.user_id === payload.user_id)?.profiles?.username ?? "Someone";
        const removed = payload.why === "removed";
        if (removed && payload.user_id === profile?.id) showFlash("You were removed from this game.");
        else showFlash(`${who} ${removed ? "was removed from" : "left"} the game`);
        hydrate();
      })
      .on("broadcast", { event: "lobby_update" }, () => hydrate())
      .on("broadcast", { event: "game_ended" }, () => hydrate())
      .on("broadcast", { event: "session_ended" }, () => hydrate())
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [sessionId, hydrate, showFlash, profile?.id]);

  // Game-end sound, once. A real win gets the fanfare plus a personal winner/loser sound; a game that just closed gets
  // the neutral cue.
  useEffect(() => {
    if (!state || playedEndSoundRef.current) return;
    if (state.session.status !== "ended") return;
    playedEndSoundRef.current = true;
    if (state.session.winner_id && state.session.end_reason === "win") {
      sounds.playSessionEnd(true, () => {
        const s = latestStateRef.current;
        if (!s?.session.winner_id) return;
        if (s.session.winner_id === profile?.id) sounds.winner();
        else if (s.is_playing) sounds.loser();
      });
    } else {
      sounds.sessionEndedByMod();
    }
  }, [state, profile?.id]);

  // The server keeps the 30-second decision clock and the 5-second reveal. Our browser only nudges it when the next
  // step is due (and says we're still here).
  const live = state?.session.status === "live";
  const deadlineMs = live && state?.session.phase_deadline ? Date.parse(state.session.phase_deadline) : null;
  const dueMs = deadlineMs === null ? null : deadlineMs + (state?.session.phase === "reveal" ? 0 : DECISION_GRACE_MS);
  useInBetweenPacer(sessionId, dueMs, () => hydrate());
  useEffect(() => {
    if (deadlineMs === null) return;
    const t = window.setInterval(() => setTick((n) => n + 1), 250);
    return () => window.clearInterval(t);
  }, [deadlineMs]);

  async function choose(choice: "deal" | "fold" | "raise", amount?: number) {
    if (!sessionId || busy) return;
    setBusy(true);
    const { error } = await invokeFunction("in-between-play", { action: "choose", session_id: sessionId, choice, amount });
    setBusy(false);
    if (error) showFlash(error);
    hydrate();
  }

  async function handleLeaveGame() {
    const out = state?.is_playing && !state.is_alive;
    if (!out && !window.confirm("Leave this game? You won't earn rewards from it and can't rejoin.")) return;
    setBusy(true);
    await invokeFunction("in-between-play", { action: "abandon", session_id: sessionId });
    setBusy(false);
    if (out) navigate("/games");
    else hydrate();
  }

  async function handleModEnd() {
    if (!window.confirm("End this game for everyone? Nobody wins and every buy-in is refunded.")) return;
    setBusy(true);
    const { error } = await invokeFunction("in-between-play", { action: "mod_end_game", session_id: sessionId });
    setBusy(false);
    if (error) showFlash(error);
    hydrate();
  }

  async function handlePlayAgain() {
    if (!sessionId) return;
    setPlayAgainBusy(true);
    setPlayAgainError(null);
    const { error: err } = await invokeFunction("in-between-play", { action: "play_again", session_id: sessionId });
    setPlayAgainBusy(false);
    if (err) {
      setPlayAgainError(err);
      return;
    }
    navigate("/in-between/lobby");
  }

  // Who has the room open without a seat in it: the Watching list. Display only.
  const present = useRoomPresence(
    "in_between",
    sessionId,
    profile && state
      ? { id: profile.id, name: profile.username, avatar: profile.avatar_url ?? null, role: state.is_playing ? "player" : "watcher" }
      : null
  );
  const watchers = present.filter((u) => u.role === "watcher").map((u) => ({ id: u.id, name: u.name, avatar: u.avatar }));

  if (loading || !state) {
    return (
      <div className="center-screen">
        <div className="spinner" />
      </div>
    );
  }

  const { session, roster, my_hand, rounds, is_playing, is_alive, pot, my_stake } = state;
  const buyin = pot?.buyin ?? session.pot_buyin ?? 0;
  const names: Record<string, string> = Object.fromEntries(roster.map((p) => [p.user_id, p.profiles?.username ?? "Player"]));
  const nameOf = (id: string) => (id === profile?.id ? "You" : names[id] ?? "Someone");
  const iLeft = roster.some((p) => p.user_id === profile?.id && p.abandoned_at);
  const inRound = roster.filter((p) => !p.abandoned_at && p.out_round === null);
  const secondsLeft = deadlineMs !== null ? Math.max(0, Math.ceil((deadlineMs - correctedNow()) / 1000)) : null;
  const calling = session.status === "live" && session.phase === "calling";
  // Cards are on the table for both steps: choosing, then answering a raise.
  const deciding = calling || (session.status === "live" && session.phase === "deciding");
  const revealing = session.status === "live" && session.phase === "reveal";
  const lastRound = rounds.length > 0 ? rounds[rounds.length - 1] : null;
  const shownRound = (revealing || session.status === "ended") && lastRound ? lastRound : null;

  // The starter (while still seated) or a MOD can remove anyone who is still in.
  const canRemove = session.status === "live" && (!!profile?.is_mod || (session.host_id === profile?.id && is_playing && !iLeft));

  async function handleRemove(id: string, name: string) {
    const warning = inRound.length <= 2 ? " This leaves one player, so the game will end." : "";
    if (!window.confirm(`Remove ${name} from this game? They can't rejoin it. Everything they put in the pot goes back to them.${warning}`)) return;
    const { error } = await invokeFunction("in-between-play", { action: "remove_player", session_id: sessionId, target_user_id: id });
    if (error) showFlash(error);
    hydrate();
  }

  const railPlayers: RailPlayer[] = roster.map((p) => ({
    removable: canRemove && !p.abandoned_at && p.out_round === null && p.user_id !== profile?.id,
    id: p.user_id,
    name: p.user_id === profile?.id ? `${p.profiles?.username ?? "You"} (you)` : (p.profiles?.username ?? "Player"),
    avatar: p.profiles?.avatar_url ?? null,
    status: p.abandoned_at
      ? "Left"
      : session.status === "ended"
        ? p.user_id === session.winner_id && session.end_reason === "win" ? "Winner" : p.out_round !== null ? `Out R${p.out_round}` : "Last in"
        : p.out_round !== null
          ? `Out R${p.out_round}`
          : calling
            ? (p.decided ? (p.round_bet > 0 ? `In for ${formatDeskbits(p.round_bet)}` : "Folded") : "To call")
            : deciding ? (p.decided ? "Decided" : "Deciding") : "In",
    tone: p.abandoned_at || p.out_round !== null ? "muted" : p.user_id === session.winner_id ? "win" : deciding && p.decided ? "ready" : "turn",
  }));

  const rail = (
    <GameRail game="in_between" players={railPlayers} sessionId={sessionId} canReport={is_playing} watchers={watchers} onRemove={handleRemove}>
      <PotPanel
        phase={session.status === "ended" ? "over" : "play"}
        buyin={buyin}
        payout={pot?.payout ?? session.pot_payout ?? "winner"}
        pot={pot}
        names={names}
        myId={profile?.id}
        myStake={my_stake}
      />
      {sessionId && (
        <RoomChat
          game="in_between"
          sessionId={sessionId}
          locked={deciding}
          lockNote="Chat is closed while everyone chooses, so nobody gives their cards away. It opens at the reveal."
          clearNote={session.status === "ended" ? "Clears in 2 min" : "Clears when the game ends"}
        />
      )}
    </GameRail>
  );

  // -------- Game over --------
  if (session.status === "ended") {
    const won = session.end_reason === "win" && !!session.winner_id;
    const walkover = session.end_reason === "walkover";
    const standings = [...roster].sort((a, b) => (a.abandoned_at ? 1 : 0) - (b.abandoned_at ? 1 : 0) || (a.finish_rank ?? 99) - (b.finish_rank ?? 99));
    const potToWinner = !!pot?.settled && !!session.winner_id && pot.paid_out.some((x) => x.user_id === session.winner_id);
    const potLine = won && potToWinner ? (pot?.payout === "top3" ? " They take the biggest share of the table pot." : " They take the table pot.") : "";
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
              {showRules && <InBetweenRulesModal onClose={() => setShowRules(false)} />}
              <section className="ug-win" aria-live="polite">
                <span className="ug-win__chip">{session.winner_id ? "Game winner" : "Game over"}</span>
                {session.winner_id ? (
                  <>
                    <h1 className="ug-win__name">{names[session.winner_id] ?? "Someone"}</h1>
                    <p className="text-muted" style={{ margin: 0 }}>
                      {walkover ? "Everyone else left, so they are the last player standing." : "Landed the third card between their other two, the only one to do it that round."}
                      {potLine}
                    </p>
                  </>
                ) : (
                  <>
                    <h1 className="ug-win__name">Game over</h1>
                    <p className="text-muted" style={{ margin: 0 }}>
                      {session.end_reason === "mod"
                        ? "A moderator ended this game."
                        : session.end_reason === "idle"
                          ? "This game closed because nobody was active."
                          : "This game ended without a winner."}
                      {pot?.refunded ? " The table pot was refunded." : ""}
                    </p>
                  </>
                )}
                <p className="text-muted t-body-sm" style={{ margin: 0 }}>This chat clears in 2 minutes</p>
              </section>

              {shownRound && <RoundReveal round={shownRound} nameOf={nameOf} myId={profile?.id} caption={`Round ${shownRound.round_no} result`} />}

              <div className="ul-pair">
                <section className="ul-card" aria-labelledby="ug-standings">
                  <h2 className="t-h2" id="ug-standings" style={{ margin: 0 }}>Final standings</h2>
                  {standings.length === 0 ? (
                    <p className="text-muted" style={{ margin: 0 }}>No players.</p>
                  ) : (
                    <ol className="ug-rows">
                      {standings.map((p, i) => (
                        <li key={p.user_id} className={"ug-row" + (p.user_id === session.winner_id && won ? " ug-row--win" : "")}>
                          <Face name={p.profiles?.username ?? "?"} avatar={p.profiles?.avatar_url ?? null} />
                          <span className="ug-row__name">{p.user_id === profile?.id ? `${p.profiles?.username} (you)` : p.profiles?.username}</span>
                          <span className="text-muted">
                            {p.abandoned_at ? "left the game" : p.user_id === session.winner_id ? (walkover ? "Last one standing" : "Landed it") : p.out_round !== null ? `Out in round ${p.out_round}` : "Last one standing"}
                          </span>
                          <span className="ug-row__rank" style={{ textAlign: "right" }}>{p.abandoned_at ? "–" : ordinal(p.finish_rank ?? i + 1)}</span>
                        </li>
                      ))}
                    </ol>
                  )}
                  <p className="text-muted t-body-sm" style={{ margin: 0 }}>Everyone who stayed until the end took part, even if they were knocked out. Leaving early earns nothing.</p>
                  <div className="ul-actions">
                    {is_playing && !iLeft && (
                      <button className="btn btn-primary" disabled={playAgainBusy} onClick={handlePlayAgain}>
                        {playAgainBusy ? <span className="spinner" /> : "Play again"}
                      </button>
                    )}
                    <button className="btn btn-ghost btn-sm" onClick={() => navigate("/in-between/lobby")}>Back to the lobby</button>
                    <button className="btn btn-ghost btn-sm" onClick={() => navigate("/games")}>Back to Reality Break</button>
                  </div>
                  {playAgainError && <p className="error-text" role="alert" style={{ margin: 0 }}>{playAgainError}</p>}
                  {is_playing && my_stake?.status === "paid" && my_stake.payout > 0 && (
                    <p className="text-muted t-body-sm" style={{ margin: 0 }}>You received {formatDeskbits(my_stake.payout)} deskbits from the table pot.</p>
                  )}
                </section>
                <GameHallOfFame game="in_between" gameName="In Between" myId={profile?.id} refreshKey={`${sessionId}-over`} />
              </div>
            </div>
            {rail}
          </div>
        </div>
      </div>
    );
  }

  // -------- Live: deciding or reveal --------
  const mine = my_hand && my_hand.round_no === session.round_no ? my_hand : null;
  const lo = mine?.cards[0];
  const hi = mine?.cards[1];
  const between = lo && hi ? Math.max(0, hi.rank - lo.rank - 1) : 0;
  const undecidedCount = inRound.filter((p) => !p.decided).length;
  const me = roster.find((p) => p.user_id === profile?.id);
  // In step two, someone who still has to answer the raise has a choice on file but isn't done yet.
  const toCall = calling && !!me && !me.decided && !!mine && mine.choice !== "fold" ? session.bet_amount - mine.bet : 0;
  const myChoice = toCall > 0 ? null : (mine?.choice ?? null);
  const raises = session.phase === "deciding" ? RAISE_AMOUNTS.filter((a) => a <= session.bet_cap) : [];
  const hostLine = revealing
    ? "Cards are in. Here's how the round landed."
    : !is_playing
      ? "Watching the table. Two cards each, one decision."
      : !is_alive
        ? "You're out, but you can keep watching."
        : calling
          ? toCall > 0
            ? `The raise is ${formatDeskbits(session.bet_amount)}. Call or fold?`
            : "Raise is on. Waiting for the others to call or fold."
          : myChoice
          ? "Locked in. Waiting for the others."
          : session.fold_off
            ? "Fold is off this round. Everyone deals."
            : "Two cards, one decision. Deal or fold?";

  return (
    <div className="app-shell">
      <AppHeader />
      <div className="container">
        {flash && (
          <div className="card text-center" style={{ marginBottom: "12px", fontWeight: 700 }} role="status">
            {flash}
          </div>
        )}

        <div className="ur-grid">
          <div className="ur-main">
            <div className="up-bar">
              <div className="up-chips">
                {is_playing && !iLeft && (
                  <button className="btn btn-ghost btn-sm" disabled={busy} onClick={handleLeaveGame}>
                    Leave game
                  </button>
                )}
                {profile?.is_mod && (
                  <button className="btn btn-ghost btn-sm" disabled={busy} onClick={handleModEnd}>
                    End game (MOD)
                  </button>
                )}
                <button className="btn btn-secondary btn-sm" onClick={() => setShowRules(true)}>❓ Rules</button>
              </div>
              <span className="up-chip">Round {session.round_no}</span>
            </div>
            {showRules && <InBetweenRulesModal onClose={() => setShowRules(false)} />}

            <div className="ib-host">
              <span className="ib-host__sprite"><BuddySprite id="foundie" found size={64} /></span>
              <p className="ib-host__bubble" role="status" aria-live="polite">{hostLine}</p>
            </div>

            <ul className="ib-pills" aria-label="Who is still in">
              {roster.filter((p) => !p.abandoned_at && p.out_round === null).map((p) => (
                <li key={p.user_id} className={"ib-pill" + (deciding && p.decided ? " ib-pill--done" : "")}>
                  <Face name={p.profiles?.username ?? "?"} avatar={p.profiles?.avatar_url ?? null} size={24} />
                  <span className="ib-pill__name">{p.user_id === profile?.id ? "You" : p.profiles?.username}</span>
                  {deciding && (
                    <span className="ib-pill__state">
                      {calling ? (p.decided ? (p.round_bet > 0 ? formatDeskbits(p.round_bet) : "Folded") : "To call") : p.decided ? "Decided" : "Deciding"}
                    </span>
                  )}
                </li>
              ))}
            </ul>

            {deciding && (
              <section className="ul-card ib-table" aria-labelledby="ib-hand-h">
                <h2 className="t-h3" id="ib-hand-h" style={{ margin: 0 }}>{is_alive && is_playing ? "Your cards" : "The table"}</h2>
                {deadlineMs !== null && (
                  <div role="timer" aria-label={calling ? "Time left to call or fold" : "Time left to choose"}>
                    <Timer key={deadlineMs} deadline={deadlineMs} />
                    <p className="text-muted t-body-sm text-center" style={{ margin: 0 }}>{calling ? "to call or fold" : "to choose"}</p>
                  </div>
                )}
                {is_playing && is_alive && mine && lo && hi ? (
                  <>
                    <div className="ib-cards">
                      <InBetweenCardView card={lo} width={110} />
                      <InBetweenCardView state="slot" note="3rd" width={110} />
                      <InBetweenCardView card={hi} width={110} />
                    </div>
                    <p className="ib-between" role="status">
                      Ranks between your cards: <strong>{between}</strong>
                      <span className="text-muted t-body-sm"> ({rankLabel(lo.rank)} to {rankLabel(hi.rank)})</span>
                    </p>
                    <div className="ul-actions" style={{ justifyContent: "center" }}>
                      <button className="btn btn-primary" disabled={busy || !!myChoice} aria-pressed={myChoice === "deal"} onClick={() => choose("deal")}>
                        {toCall > 0 ? `Call ${formatDeskbits(toCall)}` : myChoice === "raise" ? "Raised ✓" : myChoice === "deal" ? "Dealing ✓" : "Deal"}
                      </button>
                      <button
                        className="btn btn-secondary"
                        disabled={busy || !!myChoice || (session.fold_off && !calling)}
                        aria-pressed={myChoice === "fold"}
                        onClick={() => choose("fold")}
                        title={session.fold_off && !calling ? "Fold is off after two rounds with no winner" : undefined}
                      >
                        {myChoice === "fold" ? "Folded ✓" : "Fold"}
                      </button>
                    </div>
                    {!myChoice && raises.length > 0 && (
                      <div className="ul-actions" style={{ justifyContent: "center", alignItems: "center" }} role="group" aria-label="Raise">
                        <span className="text-muted t-body-sm">Raise</span>
                        {raises.map((a) => (
                          <button key={a} className="btn btn-secondary btn-sm" disabled={busy} onClick={() => choose("raise", a)} aria-label={`Raise ${a} deskbits`}>
                            +{formatDeskbits(a)}
                          </button>
                        ))}
                      </div>
                    )}
                    {session.fold_off && !calling && <p className="text-muted t-body-sm text-center" style={{ margin: 0 }}>Two rounds in a row had no winner, so Fold is off until a round has one.</p>}
                    {myChoice && <p className="text-muted t-body-sm text-center" style={{ margin: 0 }}>Your choice is locked for this round. {undecidedCount > 0 ? `Waiting for ${undecidedCount} more.` : ""}</p>}
                  </>
                ) : (
                  <div className="ib-cards">
                    <InBetweenCardView state="back" width={92} />
                    <InBetweenCardView state="slot" note="3rd" width={92} />
                    <InBetweenCardView state="back" width={92} />
                  </div>
                )}
                {!is_playing && <p className="hint text-center" style={{ margin: 0 }}>{iLeft ? "You're out of this game, so you can't rejoin it. You can keep watching." : "You're watching this game. Only players can see their own cards."}</p>}
                {is_playing && !is_alive && !iLeft && <p className="hint text-center" style={{ margin: 0 }}>You were knocked out. You still count as having taken part.</p>}
                <div className="up-chips" style={{ justifyContent: "center" }}>
                  <span className="up-chip">{inRound.length} players in</span>
                  {buyin > 0 && <span className="up-chip">Pot {formatDeskbits(pot?.total ?? 0)}</span>}
                  {buyin > 0 && (
                    <span className="up-chip">{session.bet_cap > 0 ? `Max raise ${formatDeskbits(session.bet_cap)}` : "Raising is off"}</span>
                  )}
                </div>
                <p className="text-muted t-body-sm text-center" style={{ margin: 0 }}>Only you can see your cards until the reveal. Equal or back-to-back ranks are redealt for you.</p>
              </section>
            )}

            {revealing && shownRound && (
              <RoundReveal
                round={shownRound}
                nameOf={nameOf}
                myId={profile?.id}
                caption={`Round ${shownRound.round_no} complete`}
                footer={secondsLeft !== null ? `Round ${session.round_no + 1} starts in ${secondsLeft} second${secondsLeft === 1 ? "" : "s"}` : undefined}
              />
            )}
            {revealing && !shownRound && <div className="spinner" />}

            <div className="up-how">
              <span className="up-how__title">How it works</span>
              <span className="up-how__text">Deal draws a third card: strictly between your two cards wins, anything else knocks you out. Fold is a safe pass. With a pot on the table you can also raise. 30 seconds to choose.</span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowRules(true)}>Full rules</button>
            </div>
          </div>
          {rail}
        </div>
      </div>
    </div>
  );
}

/** One settled round: a row per player who was in it. Folded hands stay hidden (their cards were never shared). */
function RoundReveal({
  round,
  nameOf,
  myId,
  caption,
  footer,
}: {
  round: InBetweenRound;
  nameOf: (id: string) => string;
  myId?: string;
  caption: string;
  footer?: string;
}) {
  return (
    <section className="ul-card" aria-labelledby="ib-reveal-h">
      <div className="row-between">
        <h2 className="t-h3" id="ib-reveal-h" style={{ margin: 0 }}>{caption}</h2>
        <span className="up-chip">{round.winners === 0 ? "No winner" : round.winners === 1 ? "One winner" : `${round.winners} winners`}</span>
      </div>
      <ul className="ib-reveal">
        {round.results.map((e) => (
          <li key={e.user_id} className={"ib-reveal__row" + (e.user_id === myId ? " ib-reveal__row--me" : "")}>
            <span className="ib-reveal__name">
              {nameOf(e.user_id)}
              {!!e.bet && <span className="text-muted t-body-sm"> · put in {formatDeskbits(e.bet)}</span>}
            </span>
            <RevealCards entry={e} />
            <span className={"ib-reveal__out" + (e.outcome === "win" ? " ib-reveal__out--win" : e.outcome === "lose" ? " ib-reveal__out--lose" : "")}>{outcomeText(e)}</span>
          </li>
        ))}
      </ul>
      {footer && <p className="text-muted text-center" style={{ margin: 0, fontWeight: 700 }} role="status">{footer}</p>}
    </section>
  );
}

function RevealCards({ entry }: { entry: InBetweenRoundEntry }) {
  if (entry.choice === "fold") {
    return (
      <span className="ib-trio" aria-label="Folded. Cards stay hidden.">
        <InBetweenCardView state="back" width={44} />
        <InBetweenCardView state="back" width={44} />
      </span>
    );
  }
  const st = entry.outcome === "win" ? "win" : "lose";
  return (
    <span className="ib-trio">
      <InBetweenCardView card={entry.cards[0]} width={44} />
      <InBetweenCardView card={entry.third} state={st} width={44} />
      <InBetweenCardView card={entry.cards[1]} width={44} />
    </span>
  );
}

function outcomeText(e: InBetweenRoundEntry): string {
  if (e.choice === "fold") return "Folded · Safe";
  if (e.outcome === "win") return "Between: wins";
  return e.third.rank === e.cards[0].rank || e.third.rank === e.cards[1].rank ? "Same rank: out" : "Outside: out";
}

function ordinal(n: number) {
  const v = n % 100;
  return `${n}${["th", "st", "nd", "rd"][v >= 11 && v <= 13 ? 0 : n % 10 > 3 ? 0 : n % 10]}`;
}

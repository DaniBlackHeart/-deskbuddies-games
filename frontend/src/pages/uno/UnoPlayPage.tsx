import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import AppHeader from "../../components/AppHeader";
import UnoCardView from "../../components/UnoCardView";
import UnoRulesModal from "../../components/UnoRulesModal";
import GameRail, { Face, type RailPlayer } from "../../components/GameRail";
import PotPanel from "../../components/PotPanel";
import RoomChat from "../../components/RoomChat";
import GameHallOfFame from "../../components/GameHallOfFame";
import { useRoomPresence } from "../../lib/useRoomPresence";
import { formatDeskbits } from "../../lib/roomPot";
import { supabase, invokeFunction } from "../../lib/supabaseClient";
import { useAuth } from "../../contexts/AuthContext";
import { sounds } from "../../lib/sounds";
import { useUnoPacer } from "../../lib/useUnoPacer";
import { correctedNow, recordServerTime } from "../../lib/clockSync";
import { isUnoLegalPlayAgainst, isUnoJumpInMatch, isUnoWildCard } from "../../lib/unoRules";
import type { RoomPot, UnoCard, UnoColor, UnoParticipant, UnoSessionEvent, UnoSessionPublic } from "../../types";

type UnoState = {
  session: UnoSessionPublic;
  roster: UnoParticipant[];
  my_hand: UnoCard[];
  is_playing: boolean;
  server_now_ms?: number;
  pot?: RoomPot | null;
  my_stake?: { amount: number; status: string; payout: number } | null;
};

const COLOR_LABEL: Record<UnoColor, string> = { red: "Red", yellow: "Yellow", green: "Green", blue: "Blue" };

export default function UnoPlayPage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const { profile } = useAuth();

  const [state, setState] = useState<UnoState | null>(null);
  const [loading, setLoading] = useState(true);
  const [flash, setFlash] = useState<string | null>(null);
  const [pendingCard, setPendingCard] = useState<UnoCard | null>(null); // a wild/7 the player tapped but hasn't finished configuring
  const [unoArmed, setUnoArmed] = useState(false);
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
    flashTimeout.current = setTimeout(() => setFlash(null), 3000);
  }, []);

  const hydrate = useCallback(async () => {
    if (!sessionId) return;
    const { data, error } = await supabase.functions.invoke("get-uno-state", { body: { session_id: sessionId } });
    if (error || data?.error) {
      console.error(error ?? data?.error);
      return;
    }
    recordServerTime((data as UnoState).server_now_ms);
    setState(data as UnoState);
    setLoading(false);
  }, [sessionId]);

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  useEffect(() => {
    if (!state) return;
    if (state.session.status === "lobby" || state.session.status === "starting") navigate("/uno/lobby");
  }, [state?.session.status, navigate]);

  useEffect(() => {
    if (!sessionId) return;

    const channel = supabase
      .channel(`uno-session-${sessionId}`)
      .on("broadcast", { event: "game_started" }, () => {
        sounds.sessionStart();
        hydrate();
      })
      .on("broadcast", { event: "card_played" }, ({ payload }: { payload: UnoSessionEvent & { type: "card_played" } }) => {
        sounds.cardReveal();
        if (payload.pending_draw_type) showFlash(payload.pending_draw_type === "draw_four" ? "Wild +4!" : "+2!");
        hydrate();
      })
      .on("broadcast", { event: "card_drawn" }, () => {
        sounds.cardDraw();
        hydrate();
      })
      .on("broadcast", { event: "forced_draw" }, ({ payload }: { payload: UnoSessionEvent & { type: "forced_draw" } }) => {
        sounds.cardDraw();
        showFlash(`Drew ${payload.count} 😬`);
        hydrate();
      })
      .on("broadcast", { event: "turn_passed" }, () => hydrate())
      .on("broadcast", { event: "turn_timeout" }, ({ payload }: { payload: UnoSessionEvent & { type: "turn_timeout" } }) => {
        const who = latestStateRef.current?.roster.find((p) => p.user_id === payload.user_id)?.profiles?.username ?? "Someone";
        showFlash(payload.count > 0 ? `${who} ran out of time and drew ${payload.count}` : `${who} ran out of time`);
        hydrate();
      })
      .on("broadcast", { event: "player_left" }, ({ payload }: { payload: UnoSessionEvent & { type: "player_left" } }) => {
        const who = latestStateRef.current?.roster.find((p) => p.user_id === payload.user_id)?.profiles?.username ?? "Someone";
        const removed = (payload as { why?: string }).why === "removed";
        showFlash(removed ? (payload.user_id === profile?.id ? "You were removed from this game" : `${who} was removed from the game`) : `${who} left the game`);
        hydrate();
      })
      .on("broadcast", { event: "uno_caught" }, () => {
        sounds.wrong();
        showFlash("🚨 Caught without calling UNO!");
        hydrate();
      })
      .on("broadcast", { event: "challenge_resolved" }, ({ payload }: { payload: UnoSessionEvent & { type: "challenge_resolved" } }) => {
        if (payload.success) sounds.correct();
        else sounds.wrong();
        showFlash(payload.success ? "Challenge won! 🎯" : "Challenge failed 😬");
        hydrate();
      })
      .on("broadcast", { event: "game_ended" }, () => hydrate())
      .on("broadcast", { event: "session_ended" }, () => hydrate())
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [sessionId, hydrate, showFlash, profile?.id]);

  // Game-end sound — once per session, mirroring FeudPlayPage's pattern.
  // A natural win (someone empties their hand) gets the full fanfare +
  // personal winner/loser sound. A MOD cutting the game short only gets
  // the neutral "ended by mod" cue — there's no legitimate winner to
  // announce there.
  useEffect(() => {
    if (!state || playedEndSoundRef.current) return;
    if (state.session.status !== "ended") return;
    playedEndSoundRef.current = true;
    if (state.session.winner_id) {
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

  // The server keeps the 60-second turn clock; our browser just nudges it when
  // the current turn is overdue (and tells it we're still here).
  const turnDueMs =
    state?.session.status === "live" && state.session.turn_deadline ? Date.parse(state.session.turn_deadline) + 1000 : null;
  useUnoPacer(sessionId, turnDueMs, (r) => {
    if (r.status !== latestStateRef.current?.session.status || turnDueMs !== null) hydrate();
  });
  useEffect(() => {
    if (turnDueMs === null) return;
    const t = window.setInterval(() => setTick((n) => n + 1), 500);
    return () => window.clearInterval(t);
  }, [turnDueMs]);

  async function handleLeaveGame() {
    if (!window.confirm("Leave this game? You won't earn rewards from it and can't rejoin.")) return;
    setBusy(true);
    await supabase.functions.invoke("uno-play", { body: { action: "abandon", session_id: sessionId } });
    setBusy(false);
    hydrate();
  }

  async function handleRemove(id: string, name: string) {
    const last = (state?.roster.filter((p) => !p.abandoned_at).length ?? 0) <= 2;
    const warning = last ? " This leaves one player, so the game will end." : "";
    if (!window.confirm(`Remove ${name} from this game? They can't rejoin it. Any buy-in goes back to them.${warning}`)) return;
    await callPlay("remove_player", { target_user_id: id });
    hydrate();
  }

  async function handlePlayAgain() {
    if (!sessionId) return;
    setPlayAgainBusy(true);
    setPlayAgainError(null);
    const { error: err } = await invokeFunction("uno-play", { action: "play_again", session_id: sessionId });
    setPlayAgainBusy(false);
    if (err) {
      setPlayAgainError(err);
      return;
    }
    navigate("/uno/lobby");
  }

  async function callPlay(action: string, extra: Record<string, unknown> = {}) {
    if (!sessionId || !state) return null;
    setBusy(true);
    const { data, error } = await supabase.functions.invoke("uno-play", {
      body: { action, session_id: sessionId, expected_version: state.session.state_version, ...extra },
    });
    setBusy(false);
    if (error || data?.error) {
      console.warn(action, data?.error ?? error);
      if (data?.error) showFlash(data.error);
      hydrate(); // our local state_version may be stale — resync
      return null;
    }
    return data;
  }

  function usernameFor(userId: string | null): string {
    if (!userId) return "";
    return state?.roster.find((p) => p.user_id === userId)?.profiles?.username ?? "Someone";
  }

  function handleCardTap(card: UnoCard) {
    if (busy || !state) return;
    if (isUnoWildCard(card) || card.value === "7") {
      setPendingCard(card);
      return;
    }
    void playCard(card, {});
  }

  async function playCard(card: UnoCard, extra: Record<string, unknown>) {
    const result = await callPlay("play_card", { card, called_uno: unoArmed, ...extra });
    setPendingCard(null);
    if (result) setUnoArmed(false);
  }

  // Who has the room open without a seat in it: the Watching list. Display only.
  const present = useRoomPresence(
    "uno",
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

  const { session, roster, my_hand, is_playing, pot, my_stake } = state;
  const buyin = pot?.buyin ?? session.pot_buyin ?? 0;
  const names: Record<string, string> = Object.fromEntries(roster.map((p) => [p.user_id, p.profiles?.username ?? "Player"]));
  const isMyTurn = session.current_turn_user_id === profile?.id;
  const otherActivePlayers = roster.filter((p) => p.user_id !== profile?.id && !p.finished_at && !p.abandoned_at);
  const iLeft = roster.some((p) => p.user_id === profile?.id && p.abandoned_at);
  const secondsLeft = session.turn_deadline ? Math.max(0, Math.ceil((Date.parse(session.turn_deadline) - correctedNow()) / 1000)) : null;

  function isPlayable(card: UnoCard): boolean {
    if (!session.discard_top || !session.current_color) return false;
    if (isMyTurn) return isUnoLegalPlayAgainst(card, session.discard_top, session.current_color, session.pending_draw_type);
    if (session.pending_draw_type) return false;
    return isUnoJumpInMatch(card, session.discard_top);
  }

  const railPlayers: RailPlayer[] = roster.map((p) => ({
    id: p.user_id,
    name: p.user_id === profile?.id ? `${p.profiles?.username ?? "You"} (you)` : (p.profiles?.username ?? "Player"),
    avatar: p.profiles?.avatar_url ?? null,
    status:
      session.status === "ended"
        ? p.abandoned_at ? "Left" : p.user_id === session.winner_id ? "1st · winner" : p.finish_rank ? `${p.finish_rank}${["th", "st", "nd", "rd"][p.finish_rank % 10 > 3 || Math.floor(p.finish_rank / 10) === 1 ? 0 : p.finish_rank % 10]}` : `${p.hand_count} cards`
        : p.abandoned_at ? "Left" : p.finished_at ? "Out" : p.user_id === session.current_turn_user_id ? "Their turn" : `${p.hand_count} card${p.hand_count === 1 ? "" : "s"}`,
    tone: session.status !== "ended" && p.user_id === session.current_turn_user_id ? "turn" : p.user_id === session.winner_id ? "win" : "muted",
    removable:
      session.status === "live" && !p.abandoned_at && p.user_id !== profile?.id &&
      (!!profile?.is_mod || (session.host_id === profile?.id && is_playing)),
  }));

  const rail = (
    <GameRail game="uno" players={railPlayers} sessionId={sessionId} canReport={is_playing} watchers={watchers} onRemove={handleRemove}>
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
          game="uno"
          sessionId={sessionId}
          locked={false}
          clearNote={session.status === "ended" ? "Clears in 2 min" : "Clears when the game ends"}
        />
      )}
    </GameRail>
  );

  if (session.status === "ended") {
    const standings = [...roster].sort((a, b) => (a.abandoned_at ? 1 : 0) - (b.abandoned_at ? 1 : 0) || (a.finish_rank ?? 99) - (b.finish_rank ?? 99));
    const walkover = session.end_reason === "walkover";
    const potToWinner = !!pot?.settled && !!session.winner_id && pot.paid_out.some((x) => x.user_id === session.winner_id);
    const potLine = potToWinner ? (pot?.payout === "top3" ? " They take the biggest share of the table pot." : " They take the table pot.") : "";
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
              {showRules && <UnoRulesModal onClose={() => setShowRules(false)} />}
              <section className="ug-win" aria-live="polite">
                <span className="ug-win__chip">{session.winner_id ? "Game winner" : "Game over"}</span>
                {session.winner_id ? (
                  <>
                    <h1 className="ug-win__name">{usernameFor(session.winner_id)}</h1>
                    <p className="text-muted" style={{ margin: 0 }}>
                      {walkover ? "Everyone else left, so they are the last player standing." : "Went out first with the rest of the table still holding cards."}
                      {potLine}
                    </p>
                    {/* The card that finished the game: the winner's last play is on top of the discard pile. */}
                    {!walkover && session.end_reason === "win" && session.discard_top && (
                      <>
                        <UnoCardView card={session.discard_top} size="lg" />
                        <span className="hint">Winning card</span>
                      </>
                    )}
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
              <div className="ul-pair">
                <section className="ul-card" aria-labelledby="ug-standings">
                  <h2 className="t-h2" id="ug-standings" style={{ margin: 0 }}>Final standings</h2>
                  {standings.length === 0 ? (
                    <p className="text-muted" style={{ margin: 0 }}>No players.</p>
                  ) : (
                    <ol className="ug-rows">
                      {standings.map((p, i) => (
                        <li key={p.user_id} className={"ug-row" + (p.user_id === session.winner_id && !walkover ? " ug-row--win" : "")}>
                          <Face name={p.profiles?.username ?? "?"} avatar={p.profiles?.avatar_url ?? null} />
                          <span className="ug-row__name">{p.user_id === profile?.id ? `${p.profiles?.username} (you)` : p.profiles?.username}</span>
                          <span className="text-muted">
                            {p.abandoned_at ? "left the game" : p.user_id === session.winner_id ? "Out of cards" : `${p.hand_count} card${p.hand_count === 1 ? "" : "s"} left`}
                          </span>
                          <span className="ug-row__rank" style={{ textAlign: "right" }}>{p.abandoned_at ? "–" : ordinal(p.finish_rank ?? i + 1)}</span>
                        </li>
                      ))}
                    </ol>
                  )}
                  <p className="text-muted t-body-sm" style={{ margin: 0 }}>Everyone who stayed until the end took part. Leaving early earns nothing.</p>
                  <div className="ul-actions">
                    {is_playing && (
                      <button className="btn btn-primary" disabled={playAgainBusy} onClick={handlePlayAgain}>
                        {playAgainBusy ? <span className="spinner" /> : "Play again"}
                      </button>
                    )}
                    <button className="btn btn-ghost btn-sm" onClick={() => navigate("/games")}>Back to Reality Break</button>
                  </div>
                  {playAgainError && <p className="error-text" role="alert" style={{ margin: 0 }}>{playAgainError}</p>}
                  {is_playing && my_stake?.status === "paid" && my_stake.payout > 0 && (
                    <p className="text-muted t-body-sm" style={{ margin: 0 }}>You received {formatDeskbits(my_stake.payout)} deskbits from the table pot.</p>
                  )}
                </section>
                <GameHallOfFame game="uno" gameName="UNO" myId={profile?.id} refreshKey={`${sessionId}-over`} />
              </div>
            </div>
            {rail}
          </div>
        </div>
      </div>
    );
  }

  // Seats around the table: me at the bottom, everyone else clockwise from there.
  const seatList = [...roster].sort((a, b) => a.seat_order - b.seat_order);
  const meIdx = seatList.findIndex((p) => p.user_id === profile?.id);
  const ordered = meIdx > 0 ? [...seatList.slice(meIdx), ...seatList.slice(0, meIdx)] : seatList;
  const seatPos = (i: number) => {
    const t = ((90 + (i * 360) / Math.max(1, ordered.length)) * Math.PI) / 180;
    return { "--x": `${50 + 41 * Math.cos(t)}%`, "--y": `${50 + 40 * Math.sin(t)}%` } as React.CSSProperties;
  };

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
                {is_playing && (
                  <button className="btn btn-ghost btn-sm" disabled={busy} onClick={handleLeaveGame}>
                    Leave game
                  </button>
                )}
                <button className="btn btn-secondary btn-sm" onClick={() => setShowRules(true)}>
                  ❓ Rules
                </button>
              </div>
            </div>

            <div className="up-chips">
              <span className={"up-chip" + (isMyTurn ? " up-chip--turn" : "")}>
                {isMyTurn ? "Your turn!" : `${usernameFor(session.current_turn_user_id)}'s turn`}
              </span>
              {session.current_color && (
                <span className="up-chip"><span className={`up-dot up-dot--${session.current_color}`} aria-hidden="true" />{COLOR_LABEL[session.current_color]}</span>
              )}
              {secondsLeft !== null && session.current_turn_user_id && (
                <span className="up-chip" role="timer" aria-label={`${secondsLeft} seconds left in this turn`}>{secondsLeft}s</span>
              )}
              {buyin > 0 && <span className="up-chip">Pot {formatDeskbits(pot?.total ?? 0)}</span>}
              <span className="up-chip">{session.direction === -1 ? "Counterclockwise" : "Clockwise"}</span>
              {session.pending_draw_type && <span className="uno-pending-badge">{session.pending_draw} to draw</span>}
            </div>

            {showRules && <UnoRulesModal onClose={() => setShowRules(false)} />}

            <div className="up-oval">
              <div className="up-center">
                <div className="uno-draw-pile">
                  <UnoCardView card={{ color: "wild", value: "wild" }} faceDown size="lg" />
                  <span className="hint">{session.draw_pile_count} left</span>
                </div>
                {session.discard_top && (
                  <div className="uno-draw-pile">
                    <UnoCardView card={session.discard_top} size="lg" />
                    {session.current_color && <span className="hint">{COLOR_LABEL[session.current_color]} is in play</span>}
                  </div>
                )}
              </div>
              <div className="up-seats">
                {ordered.map((p, i) => {
                  const mine = p.user_id === profile?.id;
                  return (
                    <div
                      key={p.user_id}
                      style={seatPos(i)}
                      className={`up-seat${mine ? " up-seat--me" : ""}${p.user_id === session.current_turn_user_id ? " up-seat--turn" : ""}${p.finished_at || p.abandoned_at ? " up-seat--done" : ""}`}
                    >
                      <strong>{mine ? "You" : p.profiles?.username}</strong>
                      <span className="hint">
                        {p.abandoned_at ? "left the game" : mine && p.user_id === session.current_turn_user_id ? "Your turn" : `${p.hand_count} card${p.hand_count === 1 ? "" : "s"}`}
                        {!p.abandoned_at && p.hand_count === 1 && p.has_called_uno && " · UNO!"}
                      </span>
                      {!p.abandoned_at && p.hand_count === 1 && !p.has_called_uno && !p.finished_at && !mine && (
                        <button className="btn btn-danger btn-sm" disabled={busy} onClick={() => callPlay("catch_uno", { target_user_id: p.user_id })}>
                          Catch!
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {pendingCard && isUnoWildCard(pendingCard) && (
              <div className="card text-center">
                <p style={{ fontWeight: 700, marginTop: 0 }}>Choose a color</p>
                <div className="uno-color-picker">
                  {(Object.keys(COLOR_LABEL) as UnoColor[]).map((c) => (
                    <button
                      key={c}
                      type="button"
                      className={`uno-color-swatch uno-color-swatch--${c}`}
                      aria-label={COLOR_LABEL[c]}
                      onClick={() => playCard(pendingCard, { chosen_color: c })}
                    />
                  ))}
                </div>
                <button className="btn btn-ghost btn-sm" onClick={() => setPendingCard(null)}>
                  Cancel
                </button>
              </div>
            )}

            {pendingCard && pendingCard.value === "7" && (
              <div className="card text-center">
                <p style={{ fontWeight: 700, marginTop: 0 }}>Swap hands with…</p>
                <div className="stack">
                  {otherActivePlayers.map((p) => (
                    <button key={p.user_id} className="btn btn-secondary btn-block" onClick={() => playCard(pendingCard, { swap_with_user_id: p.user_id })}>
                      {p.profiles?.username} ({p.hand_count} cards)
                    </button>
                  ))}
                </div>
                <button className="btn btn-ghost btn-sm" style={{ marginTop: "8px" }} onClick={() => setPendingCard(null)}>
                  Cancel
                </button>
              </div>
            )}

            {is_playing && !pendingCard && (
              <section aria-labelledby="up-hand-h">
                <div className="up-hand-head">
                  <h2 className="t-h3" id="up-hand-h" style={{ margin: 0 }}>Your hand</h2>
                  <span className="text-muted t-body-sm">{my_hand.length} card{my_hand.length === 1 ? "" : "s"}. Playable cards are lifted.</span>
                </div>
                <div className="uno-hand">
                  {my_hand.map((card, i) => {
                    const ok = isPlayable(card);
                    return <UnoCardView key={i} card={card} onClick={() => handleCardTap(card)} disabled={busy || !ok} dim={!ok} />;
                  })}
                </div>

                <div className="ul-actions" style={{ justifyContent: "center" }}>
                  {my_hand.length === 2 && (
                    <button className={`btn btn-sm ${unoArmed ? "btn-primary" : "btn-secondary"}`} onClick={() => setUnoArmed((v) => !v)}>
                      📢 {unoArmed ? "Calling UNO!" : "Call UNO"}
                    </button>
                  )}
                  {isMyTurn && !session.pending_draw_type && !session.drawn_this_turn && (
                    <button className="btn btn-primary" disabled={busy} onClick={() => callPlay("draw_card")}>
                      Draw a card
                    </button>
                  )}
                  {isMyTurn && session.pending_draw_type && (
                    <button className="btn btn-danger" disabled={busy} onClick={() => callPlay("draw_card")}>
                      Draw {session.pending_draw} (forced)
                    </button>
                  )}
                  {isMyTurn && !session.pending_draw_type && session.drawn_this_turn && (
                    <button className="btn btn-secondary" disabled={busy} onClick={() => callPlay("pass_turn")}>
                      Pass turn
                    </button>
                  )}
                  {isMyTurn && session.pending_draw_type === "draw_four" && (
                    <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => callPlay("challenge_wild_draw_four")}>
                      🤨 Challenge!
                    </button>
                  )}
                </div>
              </section>
            )}

            {!is_playing && (
              <p className="hint text-center">
                {iLeft ? "You're out of this game, so you can't rejoin it. You can keep watching." : "You're spectating this game from the play screen — no hand to show."}
              </p>
            )}
            {!session.discard_top && <p className="hint text-center">Dealing the cards…</p>}

            <div className="up-how">
              <span className="up-how__title">How it works</span>
              <span className="up-how__text">Match the color, number or symbol. +2 and +4 stack. Jump in with an identical card. 60 seconds per turn.</span>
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

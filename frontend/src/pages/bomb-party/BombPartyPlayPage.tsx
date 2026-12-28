import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import AppHeader from "../../components/AppHeader";
import BuddySprite from "../../components/BuddySprite";
import BombPartyRulesModal from "../../components/BombPartyRulesModal";
import GameRail, { Face, type RailPlayer } from "../../components/GameRail";
import PotPanel from "../../components/PotPanel";
import RoomChat from "../../components/RoomChat";
import GameHallOfFame from "../../components/GameHallOfFame";
import { useRoomPresence } from "../../lib/useRoomPresence";
import { formatDeskbits } from "../../lib/roomPot";
import { supabase, invokeFunction } from "../../lib/supabaseClient";
import { useAuth } from "../../contexts/AuthContext";
import { sounds } from "../../lib/sounds";
import { useBombPartyPacer } from "../../lib/useBombPartyPacer";
import { correctedNow, recordServerTime } from "../../lib/clockSync";
import type { BombPartyParticipant, BombPartySessionPublic, BombPartyTurn, RoomPot } from "../../types";

// Bomb Party's table. The server runs everything: it picks the prompt and the fuse, checks every word against its own
// dictionary, passes the bomb on, and decides when it explodes. This page shows what the server says and sends only the
// word that was typed (and the turn it was typed on). Nothing about the word list is ever here.

type State = {
  session: BombPartySessionPublic;
  roster: BombPartyParticipant[];
  turns: BombPartyTurn[];
  is_playing: boolean;
  is_alive: boolean;
  server_now_ms?: number;
  pot?: RoomPot | null;
  my_stake?: { amount: number; status: string; payout: number } | null;
};

const DEADLINE_GRACE_MS = 1000; // mirrors the server's network allowance after the fuse
const FUSE_BAR_MAX_MS = 15_000; // mirrors TURN_MS on the server: every turn starts with a full bar
const CHECKLIST = "abcdefghijklmnoprstuvwy".split("");
const MAX_LIVES = 3;

/** Where seat `i` of `n` sits around the bomb, as percentages of the stage, going clockwise from the top left. */
function seatPosition(i: number, n: number): { x: number; y: number } {
  const angle = ((-90 - 180 / n + (360 * i) / n) * Math.PI) / 180;
  return { x: 50 + 40 * Math.cos(angle), y: 46 + (n > 4 ? 37 : 40) * Math.sin(angle) };
}

export default function BombPartyPlayPage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const { profile } = useAuth();

  const [state, setState] = useState<State | null>(null);
  const [loading, setLoading] = useState(true);
  const [flash, setFlash] = useState<string | null>(null);
  const [showRules, setShowRules] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [word, setWord] = useState("");
  const [wordError, setWordError] = useState<string | null>(null);
  const [playAgainBusy, setPlayAgainBusy] = useState(false);
  const [playAgainError, setPlayAgainError] = useState<string | null>(null);
  const [, setTick] = useState(0);
  const flashTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const playedEndSoundRef = useRef(false);
  const latestStateRef = useRef(state);
  latestStateRef.current = state;
  const inputRef = useRef<HTMLInputElement>(null);
  const hydrating = useRef(false);
  const hydrateAgain = useRef(false);

  const showFlash = useCallback((msg: string) => {
    setFlash(msg);
    if (flashTimeout.current) clearTimeout(flashTimeout.current);
    flashTimeout.current = setTimeout(() => setFlash(null), 3500);
  }, []);

  // Several nudges can arrive together (a word, then the bomb passing): one refresh at a time, and one more if needed.
  const hydrate = useCallback(async () => {
    if (!sessionId) return;
    if (hydrating.current) {
      hydrateAgain.current = true;
      return;
    }
    hydrating.current = true;
    try {
      do {
        hydrateAgain.current = false;
        const { data, error } = await supabase.functions.invoke("get-bomb-party-state", { body: { session_id: sessionId } });
        if (error || data?.error) {
          console.error(error ?? data?.error);
          break;
        }
        recordServerTime((data as State).server_now_ms);
        setState(data as State);
        setLoading(false);
      } while (hydrateAgain.current);
    } finally {
      hydrating.current = false;
    }
  }, [sessionId]);

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  // A game that is still a lobby belongs on the lobby page.
  const sessionStatus = state?.session.status;
  useEffect(() => {
    if (sessionStatus === "lobby" || sessionStatus === "starting") navigate("/bomb-party/lobby", { replace: true });
  }, [sessionStatus, navigate]);

  useEffect(() => {
    if (!sessionId) return;
    const channel = supabase
      .channel(`bomb-party-session-${sessionId}`)
      .on("broadcast", { event: "bomb_started" }, () => hydrate())
      .on("broadcast", { event: "bomb_passed" }, () => hydrate())
      .on("broadcast", { event: "word_played" }, () => hydrate())
      .on("broadcast", { event: "bomb_exploded" }, () => {
        sounds.buzzer();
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

  // Game-end sound, once.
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

  // The server keeps the fuse and the pause after an explosion. Our browser only nudges it when the next step is due
  // (and says we're still here).
  const live = state?.session.status === "live";
  const deadlineMs = live && state?.session.phase_deadline ? Date.parse(state.session.phase_deadline) : null;
  const dueMs = deadlineMs === null ? null : deadlineMs + (state?.session.phase === "turn" ? DEADLINE_GRACE_MS : 0);
  useBombPartyPacer(sessionId, dueMs, () => hydrate());
  useEffect(() => {
    if (deadlineMs === null) return;
    const t = window.setInterval(() => setTick((n) => n + 1), 200);
    return () => window.clearInterval(t);
  }, [deadlineMs]);

  // Keep the cursor in the box whenever the bomb lands on me.
  const myTurnNow = !!state && live && state.session.phase === "turn" && state.session.holder_id === profile?.id && state.is_alive;
  const turnNo = state?.session.turn_no;
  useEffect(() => {
    if (myTurnNow) {
      setWordError(null);
      inputRef.current?.focus();
    } else {
      setWord("");
    }
  }, [myTurnNow, turnNo]);

  async function submitWord(e?: React.FormEvent) {
    e?.preventDefault();
    const s = latestStateRef.current;
    if (!sessionId || !s || sending || !word.trim()) return;
    setSending(true);
    setWordError(null);
    const { data, error } = await invokeFunction<{ accepted?: boolean; reason?: string; stale?: boolean }>("bomb-party-play", {
      action: "submit_word",
      session_id: sessionId,
      word: word.trim(),
      turn_no: s.session.turn_no,
    });
    setSending(false);
    if (error) {
      setWordError(error);
      return;
    }
    if (data?.accepted) {
      sounds.correct();
      setWord("");
    } else {
      sounds.wrong();
      setWordError(data?.reason ?? "That word didn't work");
      if (!data?.stale) inputRef.current?.select();
    }
    hydrate();
  }

  async function handleLeaveGame() {
    const out = state?.is_playing && !state.is_alive;
    if (!out && !window.confirm("Leave this game? You won't earn rewards from it and can't rejoin.")) return;
    setBusy(true);
    await invokeFunction("bomb-party-play", { action: "abandon", session_id: sessionId });
    setBusy(false);
    if (out) navigate("/games");
    else hydrate();
  }

  async function handleModEnd() {
    if (!window.confirm("End this game for everyone? Nobody wins and every buy-in is refunded.")) return;
    setBusy(true);
    const { error } = await invokeFunction("bomb-party-play", { action: "mod_end_game", session_id: sessionId });
    setBusy(false);
    if (error) showFlash(error);
    hydrate();
  }

  async function handlePlayAgain() {
    if (!sessionId) return;
    setPlayAgainBusy(true);
    setPlayAgainError(null);
    const { error: err } = await invokeFunction("bomb-party-play", { action: "play_again", session_id: sessionId });
    setPlayAgainBusy(false);
    if (err) {
      setPlayAgainError(err);
      return;
    }
    navigate("/bomb-party/lobby");
  }

  // Who has the room open without a seat in it: the Watching list. Display only.
  const present = useRoomPresence(
    "bomb_party",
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

  const { session, roster, turns, is_playing, is_alive, pot, my_stake } = state;
  const buyin = pot?.buyin ?? session.pot_buyin ?? 0;
  const names: Record<string, string> = Object.fromEntries(roster.map((p) => [p.user_id, p.profiles?.username ?? "Player"]));
  const nameOf = (id: string) => (id === profile?.id ? "You" : names[id] ?? "Someone");
  const iLeft = roster.some((p) => p.user_id === profile?.id && p.abandoned_at);
  const inGame = roster.filter((p) => !p.abandoned_at && p.out_bomb === null);
  const me = roster.find((p) => p.user_id === profile?.id) ?? null;
  const exploding = session.status === "live" && session.phase === "boom";
  const burning = session.status === "live" && session.phase === "turn";
  const holder = roster.find((p) => p.user_id === session.holder_id) ?? null;
  const msLeft = deadlineMs !== null ? Math.max(0, deadlineMs - correctedNow()) : 0;
  const secondsLeftPause = deadlineMs !== null ? Math.max(0, Math.ceil((deadlineMs - correctedNow()) / 1000)) : null;

  // The starter (while still seated) or a MOD can remove anyone who is still in.
  const canRemove = session.status === "live" && (!!profile?.is_mod || (session.host_id === profile?.id && is_playing && !iLeft));

  async function handleRemove(id: string, name: string) {
    const warning = inGame.length <= 2 ? " This leaves one player, so the game will end." : "";
    if (!window.confirm(`Remove ${name} from this game? They can't rejoin it. Any buy-in goes back to them.${warning}`)) return;
    const { error } = await invokeFunction("bomb-party-play", { action: "remove_player", session_id: sessionId, target_user_id: id });
    if (error) showFlash(error);
    hydrate();
  }

  const railPlayers: RailPlayer[] = roster.map((p) => ({
    removable: canRemove && !p.abandoned_at && p.out_bomb === null && p.user_id !== profile?.id,
    id: p.user_id,
    name: p.user_id === profile?.id ? `${p.profiles?.username ?? "You"} (you)` : (p.profiles?.username ?? "Player"),
    avatar: p.profiles?.avatar_url ?? null,
    status: p.abandoned_at
      ? "Left"
      : session.status === "ended"
        ? p.user_id === session.winner_id && session.end_reason === "win" ? "Winner" : p.out_bomb !== null ? `Out B${p.out_bomb}` : "Last in"
        : p.out_bomb !== null
          ? `Out B${p.out_bomb}`
          : p.user_id === session.holder_id && burning ? "Has the bomb" : `${p.lives} ${p.lives === 1 ? "life" : "lives"}`,
    tone: p.abandoned_at || p.out_bomb !== null ? "muted" : p.user_id === session.winner_id ? "win" : p.user_id === session.holder_id && burning ? "turn" : undefined,
  }));

  const rail = (
    <GameRail game="bomb_party" players={railPlayers} sessionId={sessionId} canReport={is_playing} watchers={watchers} onRemove={handleRemove}>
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
          game="bomb_party"
          sessionId={sessionId}
          locked={false}
          clearNote={session.status === "ended" ? "Clears in 2 min" : "Clears when the game ends"}
        />
      )}
    </GameRail>
  );

  // The result of one bomb, from the public round log: who played what, and who it blew up on.
  const bombResult = (bombNo: number) => {
    const rows = turns.filter((t) => t.bomb_no === bombNo);
    const boom = rows.find((t) => t.result === "boom") ?? null;
    const played = new Map<string, BombPartyTurn>();
    for (const r of rows) if (r.result === "word") played.set(r.user_id, r);
    return { boom, played };
  };

  // -------- Game over --------
  if (session.status === "ended") {
    const won = session.end_reason === "win" && !!session.winner_id;
    const walkover = session.end_reason === "walkover";
    const standings = [...roster].sort((a, b) => (a.abandoned_at ? 1 : 0) - (b.abandoned_at ? 1 : 0) || (a.finish_rank ?? 99) - (b.finish_rank ?? 99));
    const potToWinner = !!pot?.settled && !!session.winner_id && pot.paid_out.some((x) => x.user_id === session.winner_id);
    const potLine = won && potToWinner ? (pot?.payout === "top3" ? " They take the biggest share of the table pot." : " They take the table pot.") : "";
    const lastBomb = turns.length > 0 ? turns[turns.length - 1].bomb_no : 0;
    const lastResult = lastBomb > 0 ? bombResult(lastBomb) : null;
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
              {showRules && <BombPartyRulesModal onClose={() => setShowRules(false)} />}
              <section className="ug-win" aria-live="polite">
                <span className="ug-win__chip">{session.winner_id ? "Game winner" : "Game over"}</span>
                {session.winner_id ? (
                  <>
                    <h1 className="ug-win__name">{names[session.winner_id] ?? "Someone"}</h1>
                    <p className="text-muted" style={{ margin: 0 }}>
                      {walkover ? "Everyone else left, so they are the last player standing." : "Last player with lives left."}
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

              {lastResult?.boom && <BombResult bombNo={lastBomb} result={lastResult} roster={roster} myId={profile?.id} caption={`Bomb ${lastBomb} result`} />}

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
                            {p.abandoned_at
                              ? "left the game"
                              : p.out_bomb !== null
                                ? `Out in bomb ${p.out_bomb}`
                                : `${p.lives} ${p.lives === 1 ? "life" : "lives"} left`}
                          </span>
                          <span className="ug-row__rank" style={{ textAlign: "right" }}>{p.abandoned_at ? "–" : ordinal(p.finish_rank ?? i + 1)}</span>
                        </li>
                      ))}
                    </ol>
                  )}
                  <p className="text-muted t-body-sm" style={{ margin: 0 }}>Everyone who stayed until the end took part. Leaving early earns nothing.</p>
                  <div className="ul-actions">
                    {is_playing && !iLeft && (
                      <button className="btn btn-primary" disabled={playAgainBusy} onClick={handlePlayAgain}>
                        {playAgainBusy ? <span className="spinner" /> : "Play again"}
                      </button>
                    )}
                    <button className="btn btn-ghost btn-sm" onClick={() => navigate("/bomb-party/lobby")}>Back to the lobby</button>
                    <button className="btn btn-ghost btn-sm" onClick={() => navigate("/games")}>Back to Reality Break</button>
                  </div>
                  {playAgainError && <p className="error-text" role="alert" style={{ margin: 0 }}>{playAgainError}</p>}
                  {is_playing && my_stake?.status === "paid" && my_stake.payout > 0 && (
                    <p className="text-muted t-body-sm" style={{ margin: 0 }}>You received {formatDeskbits(my_stake.payout)} deskbits from the table pot.</p>
                  )}
                </section>
                <GameHallOfFame game="bomb_party" gameName="Bomb Party" myId={profile?.id} refreshKey={`${sessionId}-over`} />
              </div>
            </div>
            {rail}
          </div>
        </div>
      </div>
    );
  }

  // -------- Live: a bomb in play, or the pause after one --------
  const myTurn = myTurnNow;
  const holderName = holder ? nameOf(holder.user_id) : "Someone";
  const hostLine = exploding
    ? "Boom! A new bomb starts in a moment."
    : !is_playing
      ? "Watching the table. Pass it on before it blows!"
      : !is_alive
        ? "You're out, but you can keep watching."
        : myTurn
          ? "Pass the bomb on! Type a word with these letters."
          : `${holderName === "You" ? "You have" : holderName + " has"} the bomb. Get ready!`;
  const pending = session.prompt ?? "";
  const myLetters = new Set((me?.letters ?? "").split(""));
  const stageHeight = roster.length > 4 ? 400 : 330;
  const arrow = (() => {
    if (!burning || !holder) return null;
    const idx = roster.findIndex((p) => p.user_id === holder.user_id);
    if (idx < 0) return null;
    const pos = seatPosition(idx, roster.length);
    const dx = ((pos.x - 50) / 100) * 780;
    const dy = ((pos.y - 46) / 100) * stageHeight;
    return Math.atan2(dy, dx) * (180 / Math.PI);
  })();
  const boomResult = exploding ? bombResult(session.bomb_no) : null;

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
              <span className="up-chip">{exploding ? `Bomb ${session.bomb_no} done` : `Bomb ${session.bomb_no}`}</span>
            </div>
            {showRules && <BombPartyRulesModal onClose={() => setShowRules(false)} />}

            <ul className="bp-chips" aria-label="Table status">
              {burning && <li className={"bp-chip" + (myTurn ? " bp-chip--turn" : "")}>{myTurn ? "Your bomb" : `${holderName === "You" ? "Your" : holderName + "'s"} bomb`}</li>}
              <li className="bp-chip">{inGame.length} players left</li>
              <li className="bp-chip">Turns go clockwise</li>
              {buyin > 0 && <li className="bp-chip bp-chip--pot">Pot {formatDeskbits(pot?.total ?? 0)}</li>}
            </ul>

            {exploding && boomResult?.boom && holder ? (
              <>
                <section className="ul-card bp-boom" aria-labelledby="bp-boom-h" aria-live="polite">
                  <div className="bp-burst" aria-hidden="true">
                    <span className="bp-burst__prompt">{boomResult.boom.prompt.toUpperCase()}</span>
                  </div>
                  <h2 className="bp-boom__title" id="bp-boom-h">BOOM</h2>
                  <p className="bp-boom__who">{holder.user_id === profile?.id ? "It blew up on you" : `It blew up on ${holderName}`}</p>
                  <p className="text-muted" style={{ margin: 0 }}>
                    {holder.out_bomb !== null ? (
                      <>Lost a life. Out of the game.</>
                    ) : (
                      <>
                        Lost a life. <span aria-hidden="true">{"♥".repeat(holder.lives)}{"♡".repeat(Math.max(0, MAX_LIVES - holder.lives))}</span> {holder.lives} {holder.lives === 1 ? "life" : "lives"} left
                      </>
                    )}
                  </p>
                  <p className="bp-boom__next" role="status">
                    Next bomb starts in {secondsLeftPause ?? 0} second{secondsLeftPause === 1 ? "" : "s"}
                  </p>
                </section>
                <BombResult bombNo={session.bomb_no} result={boomResult} roster={roster} myId={profile?.id} caption={`Bomb ${session.bomb_no} result`} footer="Last one with lives left wins the game." />
              </>
            ) : (
              <section className="bp-panel" aria-labelledby="bp-table-h">
                <h2 className="sr-only" id="bp-table-h">The table</h2>
                <div className="ib-host">
                  <span className="ib-host__sprite"><BuddySprite id="foundie" found size={64} /></span>
                  <p className="ib-host__bubble" role="status" aria-live="polite">{hostLine}</p>
                </div>

                <div className="bp-stage" style={{ height: stageHeight }}>
                  <div className="bp-fusebox">
                    <span className={"bp-fusechip" + (burning ? "" : " bp-fusechip--off")}>{burning ? (msLeft > 0 ? "Fuse burning" : "Fuse out…") : "Waiting"}</span>
                    {burning && (
                      <span className="bp-fuse" role="timer" aria-label="Fuse">
                        <span className="bp-fuse__bar" style={{ width: `${Math.min(100, (msLeft / FUSE_BAR_MAX_MS) * 100)}%` }} />
                      </span>
                    )}
                  </div>

                  {arrow !== null && (
                    <span className="bp-arrow" aria-hidden="true" style={{ transform: `translate(-50%, -50%) rotate(${arrow}deg) translateX(82px)` }}>
                      <svg viewBox="0 0 70 20" width="70" height="20"><line x1="2" y1="10" x2="52" y2="10" stroke="currentColor" strokeWidth="6" strokeLinecap="round" /><polygon points="50,0 68,10 50,20" fill="currentColor" /></svg>
                    </span>
                  )}

                  <div className="bp-bomb" aria-label={pending ? `Letters to use: ${pending.toUpperCase().split("").join(" ")}` : undefined}>
                    <span className="bp-bomb__prompt">{pending.toUpperCase()}</span>
                    <svg className="bp-bomb__fuse" aria-hidden="true" viewBox="0 0 40 40">
                      <path d="M4 36 Q14 28 22 20" stroke="#8A6F60" strokeWidth="4" fill="none" strokeLinecap="round" />
                      <polygon points="26,4 29,13 38,14 31,20 33,29 26,24 18,29 20,20 13,14 22,13" fill="#F2C75C" stroke="#D4A23F" strokeWidth="1.5" />
                    </svg>
                  </div>

                  {roster.map((p, i) => {
                    const pos = seatPosition(i, roster.length);
                    const isHolder = burning && p.user_id === session.holder_id;
                    const out = p.out_bomb !== null || !!p.abandoned_at;
                    return (
                      <div
                        key={p.user_id}
                        className={"bp-seat" + (out ? " bp-seat--out" : "") + (isHolder ? " bp-seat--holder" : "")}
                        style={{ left: `${pos.x}%`, top: `${pos.y}%` }}
                      >
                        <span className="bp-seat__face"><Face name={p.profiles?.username ?? "?"} avatar={p.profiles?.avatar_url ?? null} size={44} /></span>
                        <span className="bp-seat__name">{p.user_id === profile?.id ? `${p.profiles?.username ?? "You"} (you)` : p.profiles?.username}</span>
                        {isHolder && <span className="bp-seat__turn">{p.user_id === profile?.id ? "Your turn" : "Has the bomb"}</span>}
                        {out ? (
                          <span className="bp-seat__out">{p.abandoned_at ? "Left" : "Out"}</span>
                        ) : (
                          <Hearts lives={p.lives} />
                        )}
                        {p.last_word && <LastWord word={p.last_word} prompt={p.last_prompt} struck={out} />}
                      </div>
                    );
                  })}
                </div>
                <p className="bp-hint">Letters stay in order, anywhere in the word</p>

                {is_playing && is_alive ? (
                  <form className="bp-form" onSubmit={submitWord}>
                    <input
                      ref={inputRef}
                      className="bp-input"
                      aria-label="Your word"
                      placeholder={myTurn ? "Type a word and press Enter" : `Waiting for ${holderName}…`}
                      value={word}
                      onChange={(e) => setWord(e.target.value.replace(/[^a-zA-Z]/g, "").slice(0, 15))}
                      disabled={!myTurn || sending}
                      autoComplete="off"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      enterKeyHint="send"
                      maxLength={15}
                    />
                    <button type="submit" className="btn btn-primary" disabled={!myTurn || sending || !word.trim()}>
                      {sending ? <span className="spinner" /> : "Send"}
                    </button>
                  </form>
                ) : (
                  <p className="hint text-center" style={{ margin: 0 }}>
                    {iLeft
                      ? "You're out of this game, so you can't rejoin it. You can keep watching."
                      : is_playing
                        ? "You were knocked out. You still count as having taken part."
                        : "You're watching this game."}
                  </p>
                )}
                <p className="bp-error" role="alert" aria-live="assertive">{wordError ?? ""}</p>

                {is_playing && is_alive && me && (
                  <div className="bp-checklist">
                    <span className="bp-checklist__label">Your checklist</span>
                    <ul className="bp-letters" aria-label={`Checklist: ${myLetters.size} of ${CHECKLIST.length} letters done`}>
                      {CHECKLIST.map((c) => (
                        <li key={c} className={"bp-letter" + (myLetters.has(c) ? " bp-letter--done" : "")} aria-label={`${c.toUpperCase()} ${myLetters.has(c) ? "done" : "not yet"}`}>
                          {c.toUpperCase()}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>
            )}

            <div className="up-how">
              <span className="up-how__title">How it works</span>
              <span className="up-how__text">Type a word with the letters shown. If the fuse runs out you lose a life.</span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowRules(true)}>Full rules</button>
            </div>
          </div>
          {rail}
        </div>
      </div>
    </div>
  );
}

function Hearts({ lives }: { lives: number }) {
  return (
    <span className="bp-hearts">
      <svg role="img" aria-label={`${lives} ${lives === 1 ? "life" : "lives"}`} viewBox="0 0 24 22" width="32" height="30">
        <path d="M12 21C4 14 1 10 1 6.5A5.5 5.5 0 0 1 12 4.5A5.5 5.5 0 0 1 23 6.5C23 10 20 14 12 21Z" fill="var(--color-primary)" />
        <text x="12" y="13.5" textAnchor="middle" fontSize="11" fontWeight="800" fill="#fff">{lives}</text>
      </svg>
    </span>
  );
}

/** The word a player last played, with the prompt's letters picked out. */
function LastWord({ word, prompt, struck }: { word: string; prompt: string | null; struck: boolean }) {
  const at = prompt ? word.indexOf(prompt) : -1;
  return (
    <span className={"bp-lastword" + (struck ? " bp-lastword--struck" : "")}>
      {at < 0 ? (
        word
      ) : (
        <>
          {word.slice(0, at)}
          <span className="bp-lastword__hit">{word.slice(at, at + (prompt?.length ?? 0))}</span>
          {word.slice(at + (prompt?.length ?? 0))}
        </>
      )}
    </span>
  );
}

/** One bomb's result: a row per player still in the game when it went off. */
function BombResult({
  bombNo,
  result,
  roster,
  myId,
  caption,
  footer,
}: {
  bombNo: number;
  result: { boom: BombPartyTurn | null; played: Map<string, BombPartyTurn> };
  roster: BombPartyParticipant[];
  myId?: string;
  caption: string;
  footer?: string;
}) {
  const rows = roster.filter((p) => result.boom?.user_id === p.user_id || result.played.has(p.user_id) || (!p.abandoned_at && (p.out_bomb === null || p.out_bomb > bombNo)));
  return (
    <section className="ul-card" aria-labelledby={`bp-result-${bombNo}`}>
      <h2 className="t-h3" id={`bp-result-${bombNo}`} style={{ margin: 0 }}>{caption}</h2>
      <ul className="bp-result">
        {rows.map((p) => {
          const blew = result.boom?.user_id === p.user_id;
          const played = result.played.get(p.user_id);
          return (
            <li key={p.user_id} className={"bp-result__row" + (p.user_id === myId ? " bp-result__row--me" : "")}>
              <Face name={p.profiles?.username ?? "?"} avatar={p.profiles?.avatar_url ?? null} size={28} />
              <span className="bp-result__name">{p.user_id === myId ? `${p.profiles?.username} (you)` : p.profiles?.username}</span>
              <span className="text-muted">
                {blew ? "Held the bomb at the end" : played?.word ? <>Played "<LastWord word={played.word} prompt={played.prompt} struck={false} />"</> : "Didn't get the bomb"}
              </span>
              <span className={"bp-result__out" + (blew ? " bp-result__out--lost" : "")}>{blew ? "Lost a life" : "Safe"}</span>
            </li>
          );
        })}
      </ul>
      {footer && <p className="text-muted t-body-sm" style={{ margin: 0 }}>{footer}</p>}
    </section>
  );
}

function ordinal(n: number) {
  const v = n % 100;
  return `${n}${["th", "st", "nd", "rd"][v >= 11 && v <= 13 ? 0 : n % 10 > 3 ? 0 : n % 10]}`;
}

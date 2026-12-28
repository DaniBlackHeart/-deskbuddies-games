import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import AppHeader from "../../components/AppHeader";
import GameHostPanel from "../../components/GameHostPanel";
import UnoCardView from "../../components/UnoCardView";
import GameRail, { Face, type RailPlayer } from "../../components/GameRail";
import type { UnoCard } from "../../types";
import PixelIcon from "../../components/PixelIcon";
import { supabase, invokeFunction } from "../../lib/supabaseClient";
import { useAuth } from "../../contexts/AuthContext";
import { lobbyMusic } from "../../lib/sounds";
import { useUnoPacer } from "../../lib/useUnoPacer";
import { correctedNow } from "../../lib/clockSync";
import PingModButton from "../../components/PingModButton";
import { useLiveGames } from "../../lib/useLiveGames";
import PotPanel from "../../components/PotPanel";
import RoomChat from "../../components/RoomChat";
import GameHallOfFame from "../../components/GameHallOfFame";
import { useRoomPresence } from "../../lib/useRoomPresence";
import { playersNeeded, type PotPayoutMode } from "../../lib/roomPot";

// UNO's lobby. Nobody hosts: players take a seat, tag themselves "ready", and
// once enough are in and everyone is ready a 3-second countdown deals the
// cards. The member who started it can cancel while it's still a lobby; after
// the deal, leaving means abandoning (no rewards, no rejoining).

type OpenSession = {
  id: string;
  status: "lobby" | "starting" | "live";
  host_id: string;
  min_players: number;
  countdown_ends_at: string | null;
  pot_buyin: number;
  pot_payout: PotPayoutMode;
  starter: { username: string } | null;
};

type Seat = {
  user_id: string;
  ready: boolean;
  profiles: { username: string; avatar_url: string | null } | null;
};

const SPECIALS: { name: string; card: UnoCard }[] = [
  { name: "Skip", card: { color: "red", value: "skip" } },
  { name: "Reverse", card: { color: "blue", value: "reverse" } },
  { name: "Draw 2", card: { color: "green", value: "draw2" } },
  { name: "Wild", card: { color: "wild", value: "wild" } },
  { name: "Draw 4", card: { color: "wild", value: "wild4" } },
];

export default function UnoLobbyPage() {
  const navigate = useNavigate();
  const { profile } = useAuth();
  const [session, setSession] = useState<OpenSession | null | undefined>(undefined); // undefined = loading
  const [roster, setRoster] = useState<Seat[]>([]);
  const [heldTotal, setHeldTotal] = useState(0);
  const { games: liveGames } = useLiveGames();
  const liveRow = liveGames?.find((l) => l.game === "uno");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [justEnded, setJustEnded] = useState(false);
  const [countdownMs, setCountdownMs] = useState<number | null>(null);
  const [, setTick] = useState(0);
  const sessionRef = useRef<OpenSession | null | undefined>(undefined);
  sessionRef.current = session;

  async function loadOpenSession() {
    const { data, error: err } = await supabase
      .from("uno_sessions")
      .select("id, status, host_id, min_players, countdown_ends_at, pot_buyin, pot_payout, starter:profiles!host_id(username)")
      .in("status", ["lobby", "starting", "live"])
      .eq("server_run", true)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (err) {
      console.error(err);
      setSession(null);
      return;
    }
    const found = (data as unknown as OpenSession) ?? null;
    if (found) setJustEnded(false);
    setSession(found);
    setCountdownMs(found?.status === "starting" && found.countdown_ends_at ? Date.parse(found.countdown_ends_at) : null);
  }

  async function loadRoster(sessionId: string) {
    const { data } = await supabase
      .from("uno_participants")
      .select("user_id, ready, profiles(username, avatar_url)")
      .eq("session_id", sessionId)
      .is("abandoned_at", null)
      .order("joined_at", { ascending: true });
    setRoster((data as unknown as Seat[]) ?? []);
    const { data: stakes } = await supabase.from("game_pot_stakes").select("amount, status").eq("session_id", sessionId);
    setHeldTotal((stakes ?? []).filter((r) => r.status === "held").reduce((a, r) => a + r.amount, 0));
  }

  useEffect(() => {
    loadOpenSession();
    const channel = supabase
      .channel("uno-sessions-watch")
      .on("postgres_changes", { event: "*", schema: "public", table: "uno_sessions" }, (payload) => {
        const row = (payload.new ?? payload.old) as { id?: string; status?: string } | null;
        const current = sessionRef.current;
        if (current && row?.id === current.id && row?.status === "ended") {
          setSession(null);
          setJustEnded(true);
          return;
        }
        loadOpenSession();
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  const sessionId = session?.id;
  useEffect(() => {
    if (!sessionId) {
      setRoster([]);
      return;
    }
    loadRoster(sessionId);
    const channel = supabase
      .channel(`uno-lobby-roster-${sessionId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "uno_participants", filter: `session_id=eq.${sessionId}` }, () => loadRoster(sessionId))
      .on("broadcast", { event: "countdown_started" }, ({ payload }: { payload: { ends_at_ms: number } }) => {
        setCountdownMs(payload.ends_at_ms);
      })
      .subscribe();
    // Removals are announced on the session channel (a deleted seat doesn't reach the filtered listener above).
    const removals = supabase
      .channel(`uno-session-${sessionId}`)
      .on("broadcast", { event: "player_removed" }, ({ payload }: { payload: { user_id: string } }) => {
        if (payload.user_id === profile?.id) setError("You were removed from this lobby. You can join again when you're back.");
        loadRoster(sessionId);
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
      supabase.removeChannel(removals);
    };
  }, [sessionId, profile?.id]);

  const me = roster.find((s) => s.user_id === profile?.id);
  const iAmStarter = !!session && session.host_id === profile?.id;

  // Who has the room open and isn't seated: the Watching list.
  const present = useRoomPresence(
    "uno",
    sessionId,
    profile ? { id: profile.id, name: profile.username, avatar: profile.avatar_url ?? null, role: me ? "player" : "watcher" } : null
  );
  const seated = new Set(roster.map((s) => s.user_id));
  const watchers = present.filter((u) => !seated.has(u.id)).map((u) => ({ id: u.id, name: u.name, avatar: u.avatar }));

  // Once the cards are dealt, players go to the table.
  useEffect(() => {
    if (session && me && session.status === "live") {
      navigate(`/uno/play/${session.id}`, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.id, session?.status, me?.user_id]);

  // Heartbeat while seated, and the nudge that deals when the countdown ends.
  useUnoPacer(me ? sessionId : undefined, session?.status === "starting" ? countdownMs : null, () => {
    loadOpenSession();
    if (sessionId) loadRoster(sessionId);
  });

  // Redraw the countdown number.
  useEffect(() => {
    if (countdownMs === null) return;
    const t = window.setInterval(() => setTick((n) => n + 1), 250);
    return () => window.clearInterval(t);
  }, [countdownMs]);

  useEffect(() => {
    if (session && (session.status === "lobby" || session.status === "starting") && me) lobbyMusic.start();
    else lobbyMusic.stop();
    return () => lobbyMusic.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.status, !!me]);

  async function call(action: string, extra: Record<string, unknown> = {}) {
    if (!session) return null;
    setBusy(true);
    setError(null);
    const { data, error: err } = await invokeFunction("uno-play", { action, session_id: session.id, ...extra });
    setBusy(false);
    if (err) {
      setError(err);
      return null;
    }
    await loadOpenSession();
    await loadRoster(session.id);
    return data;
  }

  async function handleCancel() {
    if (!window.confirm("Cancel this game? Everyone in the lobby will be sent back.")) return;
    const ok = await call("cancel_game");
    if (ok) {
      setJustEnded(true);
      setSession(null);
    }
  }

  async function handlePot(nextBuyin: number, nextPayout: PotPayoutMode) {
    await call("set_pot", { buyin: nextBuyin, payout: nextPayout });
  }

  async function handleRemove(id: string, name: string) {
    if (!window.confirm(`Remove ${name} from the lobby? They can join again.`)) return;
    await call("remove_player", { target_user_id: id });
  }

  async function handleLeave() {
    const ok = await call("leave_lobby");
    if (ok) navigate("/games");
  }

  const readyCount = roster.filter((s) => s.ready).length;
  const buyin = session?.pot_buyin ?? 0;
  const payout: PotPayoutMode = session?.pot_payout ?? "winner";
  const needed = session ? playersNeeded(session.min_players, buyin, payout) : 0;
  const needMore = session ? Math.max(0, needed - roster.length) : 0;
  const secondsLeft = countdownMs !== null ? Math.max(0, Math.ceil((countdownMs - correctedNow()) / 1000)) : null;
  const starterName = session?.starter?.username ?? "Someone";
  const inProgress = !!session && session.status === "live";

  const railPlayers: RailPlayer[] = roster.map((s) => ({
    id: s.user_id,
    name: s.profiles?.username ?? "Player",
    avatar: s.profiles?.avatar_url ?? null,
    status: s.ready ? "Ready" : "Not ready",
    tone: s.ready ? "ready" : "muted",
    removable: (iAmStarter ? !!me : !!profile?.is_mod) && s.user_id !== profile?.id,
  }));
  const showRoom = !!session && !inProgress;

  return (
    <div className="app-shell">
      <AppHeader />
      <div className="container">
        <Link to="/games" className="page-back">
          <span aria-hidden="true">‹</span> Back to Reality Break
        </Link>

        {session === undefined && <p className="text-muted">Checking for a game…</p>}

        {session === null && (
          <div className="card text-center" style={{ maxWidth: 560, margin: "0 auto" }}>
            <div className="game-lobby-icon"><PixelIcon name="game-uno" size={64} /></div>
            <h1>UNO</h1>
            <p className="text-muted">
              {justEnded ? "That game has ended." : "Nobody is playing UNO right now. Start a game below and others can join."}
            </p>
            <button className="btn btn-secondary" onClick={() => navigate("/games")}>
              Back to games
            </button>
          </div>
        )}

        {session && (
          <div className="ur-grid">
            <div className="ur-main">
              <section className="ul-card" aria-labelledby="ul-title">
                <div className="ul-head">
                  <span className="ul-head__cards" aria-hidden="true">
                    <UnoCardView card={{ color: "red", value: "0" }} faceDown size="sm" />
                    <UnoCardView card={{ color: "yellow", value: "skip" }} size="sm" />
                  </span>
                  <div className="ul-head__text">
                    <h1 className="t-h1" id="ul-title" style={{ margin: 0 }}>UNO</h1>
                    <p className="text-muted t-subtitle" style={{ margin: 0 }}>{starterName} started a game · 2 to 10 players · best with 3 to 6</p>
                  </div>
                  <span className="ur-pill ur-pill--muted" style={{ marginLeft: "auto" }} role="status">{watchers.length} watching</span>
                </div>

                {inProgress && !me && (
                  <>
                    <p className="text-muted" style={{ margin: 0 }}>The cards are dealt, so new players can't join. You can watch it instead.</p>
                    <div className="ul-actions">
                      <button className="btn btn-primary" onClick={() => navigate(`/uno/play/${session.id}`)}>Watch the game</button>
                    </div>
                  </>
                )}
                {inProgress && me && <div className="spinner" />}

                {!inProgress && (
                  <>
                    <ul className="ul-seats" aria-label="Players in the lobby">
                      {roster.map((s) => (
                        <li key={s.user_id} className="ul-seat">
                          <Face name={s.profiles?.username ?? "?"} avatar={s.profiles?.avatar_url ?? null} size={48} />
                          <span className="ul-seat__name">{s.profiles?.username}</span>
                          <span className={"ur-pill " + (s.ready ? "ur-pill--ready" : "ur-pill--muted")}>{s.ready ? "Ready" : "Not ready"}</span>
                        </li>
                      ))}
                      {roster.length < 10 && (
                        <li className="ul-seat ul-seat--open">Open seat<br />up to 10 players</li>
                      )}
                    </ul>

                    {session.status === "starting" && secondsLeft !== null ? (
                      <p style={{ fontWeight: 700, fontSize: "1.25rem", margin: 0 }} role="status" aria-live="polite">
                        Dealing in {secondsLeft}…
                      </p>
                    ) : needMore > 0 ? (
                      <p className="hint" role="status" style={{ margin: 0 }}>
                        Need {needMore} more player{needMore === 1 ? "" : "s"} to start ({roster.length} of {needed}).
                      </p>
                    ) : (
                      <p className="hint" role="status" style={{ margin: 0 }}>
                        {readyCount} of {roster.length} ready. The game starts when everyone is ready{buyin > 0 ? " and the table pot is agreed" : ""}.
                      </p>
                    )}

                    <div className="ul-actions">
                      {!me ? (
                        <button className="btn btn-primary" disabled={busy} onClick={() => call("join_game")}>
                          {busy ? <span className="spinner" /> : "Join UNO"}
                        </button>
                      ) : (
                        <>
                          <button
                            className={"btn " + (me.ready ? "btn-secondary" : "btn-primary")}
                            disabled={busy}
                            aria-pressed={me.ready}
                            onClick={() => call("set_ready", { ready: !me.ready })}
                          >
                            {me.ready ? "Not ready" : "I'm ready"}
                          </button>
                          <button className="btn btn-ghost btn-sm" disabled={busy} onClick={handleLeave}>
                            Leave lobby
                          </button>
                          {iAmStarter && (
                            <button className="btn btn-ghost btn-sm" disabled={busy} onClick={handleCancel}>
                              Cancel game
                            </button>
                          )}
                        </>
                      )}
                      {liveRow && (
                        <span style={{ marginLeft: "auto" }}>
                          <PingModButton gameTitle="UNO" row={liveRow} />
                        </span>
                      )}
                    </div>
                  </>
                )}
                {error && <p className="error-text" style={{ margin: 0 }}>{error}</p>}
              </section>

              <div className="ul-pair">
              <section className="ul-card" aria-labelledby="ul-how">
                <h2 className="t-h2" id="ul-how" style={{ margin: 0 }}>How UNO works here</h2>
                <ol className="ul-steps">
                  <li className="ul-step"><span className="ul-step__n" aria-hidden="true">1</span><span>Everyone starts with seven cards. Match the top card by color, number or symbol.</span></li>
                  <li className="ul-step"><span className="ul-step__n" aria-hidden="true">2</span><span>No match? Draw a card. You have 60 seconds per turn.</span></li>
                  <li className="ul-step"><span className="ul-step__n" aria-hidden="true">3</span><span>Stack +2 and +4 cards to pass the draw on, or jump in with an identical card.</span></li>
                  <li className="ul-step"><span className="ul-step__n" aria-hidden="true">4</span><span>First player to empty their hand wins.</span></li>
                </ol>
                <div className="ul-special" aria-label="Special cards">
                  {SPECIALS.map((c) => (
                    <figure key={c.name}>
                      <UnoCardView card={c.card} size="md" />
                      <figcaption>{c.name}</figcaption>
                    </figure>
                  ))}
                </div>
              </section>
              <GameHallOfFame game="uno" gameName="UNO" myId={profile?.id} refreshKey={session.id} />
              </div>
              <GameHostPanel gameKey="uno" pingInRoom />
            </div>
            {showRoom && (
              <GameRail game="uno" players={railPlayers} sessionId={session.id} canReport={!!me} watchers={watchers} onRemove={handleRemove}>
                <PotPanel
                  phase="lobby"
                  buyin={buyin}
                  payout={payout}
                  heldTotal={heldTotal}
                  readyCount={readyCount}
                  canEdit={iAmStarter && session.status !== "live"}
                  busy={busy}
                  onChange={handlePot}
                />
                <RoomChat game="uno" sessionId={session.id} locked={false} clearNote="Clears when the game ends" />
              </GameRail>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

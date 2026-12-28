import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import AppHeader from "../../components/AppHeader";
import GameHostPanel from "../../components/GameHostPanel";
import PixelIcon from "../../components/PixelIcon";
import BuddySprite from "../../components/BuddySprite";
import GameRail, { Face, type RailPlayer } from "../../components/GameRail";
import PotPanel from "../../components/PotPanel";
import RoomChat from "../../components/RoomChat";
import GameHallOfFame from "../../components/GameHallOfFame";
import PingModButton from "../../components/PingModButton";
import { useLiveGames } from "../../lib/useLiveGames";
import { useRoomPresence } from "../../lib/useRoomPresence";
import { supabase, invokeFunction } from "../../lib/supabaseClient";
import { useAuth } from "../../contexts/AuthContext";
import { lobbyMusic } from "../../lib/sounds";
import { useImpostorPacer } from "../../lib/useImpostorPacer";
import { correctedNow } from "../../lib/clockSync";

// Impostor WHO?'s lobby. Nobody hosts: players take a seat, tag themselves
// "ready", and once enough are in and everyone is ready a 3-second countdown
// deals the cards. The member who started it can cancel while it's still a
// lobby; after the deal, leaving means abandoning (no rewards, no rejoining).

type OpenSession = {
  id: string;
  status: "lobby" | "starting" | "clue_giving" | "voting";
  host_id: string;
  category_name: string;
  min_players: number;
  countdown_ends_at: string | null;
  pot_buyin: number;
  starter: { username: string } | null;
};

type Seat = {
  user_id: string;
  ready: boolean;
  profiles: { username: string; avatar_url: string | null } | null;
};

export default function ImpostorLobbyPage() {
  const navigate = useNavigate();
  const { profile } = useAuth();
  const [session, setSession] = useState<OpenSession | null | undefined>(undefined); // undefined = loading
  const [roster, setRoster] = useState<Seat[]>([]);
  const [heldTotal, setHeldTotal] = useState(0);
  const { games: live } = useLiveGames();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [justEnded, setJustEnded] = useState(false);
  const [countdownMs, setCountdownMs] = useState<number | null>(null);
  const [, setTick] = useState(0);
  const sessionRef = useRef<OpenSession | null | undefined>(undefined);
  sessionRef.current = session;

  async function loadOpenSession() {
    const { data, error: err } = await supabase
      .from("impostor_sessions")
      .select("id, status, host_id, category_name, min_players, countdown_ends_at, pot_buyin, starter:profiles!host_id(username)")
      .in("status", ["lobby", "starting", "clue_giving", "voting"])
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
      .from("impostor_participants")
      .select("user_id, ready, profiles(username, avatar_url)")
      .eq("session_id", sessionId)
      .is("abandoned_at", null)
      .order("joined_at", { ascending: true });
    setRoster((data as unknown as Seat[]) ?? []);
    const { data: stakes } = await supabase.from("game_pot_stakes").select("amount, status").eq("session_id", sessionId);
    setHeldTotal((stakes ?? []).filter((r) => r.status === "held").reduce((acc, r) => acc + r.amount, 0));
  }

  useEffect(() => {
    loadOpenSession();
    const channel = supabase
      .channel("impostor-sessions-watch")
      .on("postgres_changes", { event: "*", schema: "public", table: "impostor_sessions" }, (payload) => {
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
      .channel(`impostor-lobby-roster-${sessionId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "impostor_participants", filter: `session_id=eq.${sessionId}` }, () => loadRoster(sessionId))
      .on("broadcast", { event: "countdown_started" }, ({ payload }: { payload: { ends_at_ms: number } }) => {
        setCountdownMs(payload.ends_at_ms);
      })
      .subscribe();
    // Removals are announced on the session channel (a deleted seat doesn't reach the filtered listener above).
    const removals = supabase
      .channel(`impostor-session-${sessionId}`)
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
  const inProgress = !!session && (session.status === "clue_giving" || session.status === "voting");
  const liveRow = session ? (live ?? []).find((g) => g.game === "impostor" && g.session_id === session.id) ?? null : null;
  const buyin = session?.pot_buyin ?? 0;

  // Who has the room open without a seat: the Watching list. Display only.
  const present = useRoomPresence(
    "impostor",
    session?.id,
    profile ? { id: profile.id, name: profile.username, avatar: profile.avatar_url ?? null, role: me ? "player" : "watcher" } : null
  );
  const watchers = present.filter((u) => u.role === "watcher").map((u) => ({ id: u.id, name: u.name, avatar: u.avatar }));

  // Once the cards are dealt, players go to the table.
  useEffect(() => {
    if (session && me && inProgress) navigate(`/impostor/play/${session.id}`, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.id, session?.status, me?.user_id]);

  // Heartbeat while seated, and the nudge that deals when the countdown ends.
  useImpostorPacer(me ? sessionId : undefined, session?.status === "starting" ? countdownMs : null, () => {
    loadOpenSession();
    if (sessionId) loadRoster(sessionId);
  });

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
    const { data, error: err } = await invokeFunction("impostor-play", { action, session_id: session.id, ...extra });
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

  async function handlePot(nextBuyin: number) {
    await call("set_pot", { buyin: nextBuyin });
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
  const needMore = session ? Math.max(0, session.min_players - roster.length) : 0;
  const secondsLeft = countdownMs !== null ? Math.max(0, Math.ceil((countdownMs - correctedNow()) / 1000)) : null;
  const starterName = session?.starter?.username ?? "Someone";

  const railPlayers: RailPlayer[] = roster.map((s) => ({
    id: s.user_id,
    name: s.profiles?.username ?? "Player",
    avatar: s.profiles?.avatar_url ?? null,
    status: s.ready ? "Ready" : "Not ready",
    tone: s.ready ? "ready" : "muted",
    removable: (iAmStarter || !!profile?.is_mod) && s.user_id !== profile?.id,
  }));
  const notReady = roster.length - readyCount;
  const hostLine =
    session?.status === "starting" && secondsLeft !== null
      ? `Dealing in ${secondsLeft}…`
      : needMore > 0
        ? `${needMore} more to join, then we deal!`
        : notReady > 0
          ? `${notReady} more to ready up, then we deal!`
          : "Everyone is ready!";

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
            <div className="game-lobby-icon"><PixelIcon name="game-impostor-who" size={64} /></div>
            <h1>Impostor WHO?</h1>
            <p className="text-muted">
              {justEnded ? "That game has ended." : "Nobody is playing Impostor WHO? right now. Start a game below and others can join."}
            </p>
            <button className="btn btn-secondary" onClick={() => navigate("/games")}>
              Back to games
            </button>
          </div>
        )}

        {session && (
          <div className="ur-grid">
            <div className="ur-main">
              <section className="ul-card" aria-labelledby="il-title">
                <div className="ul-head">
                  <div className="ul-head__text">
                    <h1 className="t-h1" id="il-title" style={{ margin: 0 }}>Impostor WHO?</h1>
                    <p className="text-muted t-subtitle" style={{ margin: 0 }}>
                      {starterName} started a game · Category: <strong>{session.category_name}</strong> · {session.min_players}+ players
                    </p>
                  </div>
                  {!inProgress && (
                    <div className="tq-host">
                      <BuddySprite id="foundie" found size={64} />
                      <p className="tq-host__bubble" role="status" style={{ margin: 0 }}>{hostLine}</p>
                    </div>
                  )}
                </div>

                {inProgress && !me && <p className="text-muted">The cards are dealt, so new players can't join. You can watch below.</p>}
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
                      <li className="ul-seat ul-seat--open">Open seat</li>
                    </ul>

                    <p className="hint" role="status" style={{ margin: 0 }}>
                      {needMore > 0
                        ? `Need ${needMore} more player${needMore === 1 ? "" : "s"} to start (${roster.length} of ${session.min_players}).`
                        : `${readyCount} of ${roster.length} ready. The game starts when everyone is ready${buyin > 0 ? " and the table pot is agreed" : ""}.`}
                    </p>

                    <div className="ul-actions">
                      {!me ? (
                        <button className="btn btn-primary" disabled={busy} onClick={() => call("join_game")}>
                          {busy ? <span className="spinner" /> : "Join game"}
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
                      {me && liveRow && (
                        <span className="fl-ping"><PingModButton gameTitle="Impostor WHO?" row={liveRow} /></span>
                      )}
                    </div>
                  </>
                )}
                {error && <p className="error-text" style={{ margin: 0 }}>{error}</p>}
              </section>

              <div className="ul-pair">
              <section className="ul-card" aria-labelledby="il-how">
                <h2 className="t-h2" id="il-how" style={{ margin: 0 }}>How Impostor WHO? works here</h2>
                <ol className="ul-steps">
                  <li className="ul-step"><span className="ul-step__n" aria-hidden="true">1</span><span>Everyone gets a secret word, except one Impostor who only sees the category.</span></li>
                  <li className="ul-step"><span className="ul-step__n" aria-hidden="true">2</span><span>Two rounds of typed clues.</span></li>
                  <li className="ul-step"><span className="ul-step__n" aria-hidden="true">3</span><span>Then vote on who is faking it.</span></li>
                  <li className="ul-step"><span className="ul-step__n" aria-hidden="true">4</span><span>If the Impostor leaves, the round ends and the others win.</span></li>
                </ol>
                <p className="text-muted t-body-sm" style={{ margin: 0 }}>Open Full rules in the room for the detailed version.</p>
              </section>
              <GameHallOfFame game="impostor" gameName="Impostor WHO?" myId={profile?.id} refreshKey={session.id} />
              </div>
              <GameHostPanel gameKey="impostor" pingInRoom />
            </div>
            {!inProgress && (
              <GameRail game="impostor" players={railPlayers} sessionId={session.id} canReport={!!me} watchers={watchers} onRemove={handleRemove}>
                <PotPanel
                  phase="lobby"
                  team
                  sideLabel="side"
                  buyin={buyin}
                  payout="winner"
                  heldTotal={heldTotal}
                  readyCount={readyCount}
                  canEdit={iAmStarter && !inProgress}
                  busy={busy}
                  onChange={(b) => handlePot(b)}
                />
                <RoomChat game="impostor" sessionId={session.id} locked={false} clearNote="Chat is paused while the game is on" />
              </GameRail>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

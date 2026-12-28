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
import { playersNeeded, type PotPayoutMode } from "../../lib/roomPot";
import { supabase, invokeFunction } from "../../lib/supabaseClient";
import { useAuth } from "../../contexts/AuthContext";
import { lobbyMusic, sounds } from "../../lib/sounds";
import { useRebusPacer } from "../../lib/useRebusPacer";
import { correctedNow } from "../../lib/clockSync";
import { REBUS_MAX_PLAYERS, REBUS_MAX_TEAMS, REBUS_MIN_PLAYERS, REBUS_MIN_TEAMS } from "../../lib/rebusConstants";
import type { RebusGameMode, RebusParticipant, RebusSessionStatus, RebusTeam } from "../../types";

// Type What You See's lobby. Nobody hosts: players take a seat (Solo) or join a
// team (Teams), tag themselves "ready", and once enough are in and everyone is
// ready a 3-second countdown starts the first puzzle. The member who started it
// can cancel while it's still a lobby; once the game has started, leaving means
// abandoning (no rewards, no rejoining).

type OpenSession = {
  id: string;
  status: RebusSessionStatus;
  host_id: string;
  game_mode: RebusGameMode;
  min_players: number;
  countdown_ends_at: string | null;
  pot_buyin: number;
  pot_payout: PotPayoutMode;
  starter: { username: string } | null;
};

export default function RebusLobbyPage() {
  const navigate = useNavigate();
  const { profile } = useAuth();
  const [session, setSession] = useState<OpenSession | null | undefined>(undefined); // undefined = loading
  const [roster, setRoster] = useState<RebusParticipant[]>([]);
  const [teams, setTeams] = useState<RebusTeam[]>([]);
  const [heldTotal, setHeldTotal] = useState(0);
  const { games: live } = useLiveGames();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [justEnded, setJustEnded] = useState(false);
  const [newTeamName, setNewTeamName] = useState("");
  const [countdownMs, setCountdownMs] = useState<number | null>(null);
  const [, setTick] = useState(0);
  const sessionRef = useRef<OpenSession | null | undefined>(undefined);
  sessionRef.current = session;

  async function loadOpenSession() {
    const { data, error: err } = await supabase
      .from("rebus_sessions")
      .select("id, status, host_id, game_mode, min_players, countdown_ends_at, pot_buyin, pot_payout, starter:profiles!host_id(username)")
      .neq("status", "ended")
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
      .from("rebus_participants")
      .select("user_id, team_id, ready, profiles(username, avatar_url)")
      .eq("session_id", sessionId)
      .is("abandoned_at", null)
      .order("joined_at");
    setRoster((data as unknown as RebusParticipant[]) ?? []);
    const { data: stakes } = await supabase.from("game_pot_stakes").select("amount, status").eq("session_id", sessionId);
    setHeldTotal((stakes ?? []).filter((r) => r.status === "held").reduce((acc, r) => acc + r.amount, 0));
  }

  async function loadTeams(sessionId: string) {
    const [{ data: teamRows }, { data: participantRows }] = await Promise.all([
      supabase.from("rebus_teams").select("*").eq("session_id", sessionId).order("created_at"),
      supabase.from("rebus_participants").select("user_id, team_id, profiles(username, avatar_url)").eq("session_id", sessionId).is("abandoned_at", null),
    ]);
    const built: RebusTeam[] = (teamRows ?? []).map((t) => ({
      id: t.id,
      session_id: t.session_id,
      name: t.name,
      created_at: t.created_at,
      members: ((participantRows ?? []) as unknown as RebusParticipant[]).filter((p) => p.team_id === t.id),
    }));
    setTeams(built);
  }

  useEffect(() => {
    loadOpenSession();
    const channel = supabase
      .channel("rebus-sessions-watch")
      .on("postgres_changes", { event: "*", schema: "public", table: "rebus_sessions" }, (payload) => {
        const row = (payload.new ?? payload.old) as { id?: string; status?: string } | null;
        const current = sessionRef.current;
        if (current && row?.id === current.id && row?.status === "ended") {
          sounds.sessionEndedByMod();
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
  const isTeamMode = session?.game_mode === "team";
  useEffect(() => {
    if (!sessionId) {
      setRoster([]);
      setTeams([]);
      return;
    }
    loadRoster(sessionId);
    if (isTeamMode) loadTeams(sessionId);
    const channel = supabase
      .channel(`rebus-lobby-watch-${sessionId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "rebus_participants", filter: `session_id=eq.${sessionId}` }, () => {
        loadRoster(sessionId);
        if (isTeamMode) loadTeams(sessionId);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "rebus_teams", filter: `session_id=eq.${sessionId}` }, () => loadTeams(sessionId))
      .on("broadcast", { event: "countdown_started" }, ({ payload }: { payload: { ends_at_ms: number } }) => {
        setCountdownMs(payload.ends_at_ms);
      })
      .subscribe();
    // Removals are announced on the session channel (a deleted seat doesn't reach the filtered listener above).
    const removals = supabase
      .channel(`rebus-session-${sessionId}`)
      .on("broadcast", { event: "player_removed" }, ({ payload }: { payload: { user_id: string } }) => {
        if (payload.user_id === profile?.id) setError("You were removed from this lobby. You can join again when you're back.");
        loadRoster(sessionId);
        if (isTeamMode) loadTeams(sessionId);
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
      supabase.removeChannel(removals);
    };
  }, [sessionId, isTeamMode, profile?.id]);

  const me = roster.find((p) => p.user_id === profile?.id);
  const iAmStarter = !!session && session.host_id === profile?.id;
  const inProgress = !!session && session.status !== "lobby" && session.status !== "starting";
  const liveRow = session ? (live ?? []).find((g) => g.game === "rebus" && g.session_id === session.id) ?? null : null;
  const buyin = session?.pot_buyin ?? 0;
  const payout: PotPayoutMode = isTeamMode ? "winner" : session?.pot_payout ?? "winner";

  // Who has the room open without a seat: the Watching list. Display only.
  const present = useRoomPresence(
    "rebus",
    session?.id,
    profile ? { id: profile.id, name: profile.username, avatar: profile.avatar_url ?? null, role: me ? "player" : "watcher" } : null
  );
  const watchers = present.filter((u) => u.role === "watcher").map((u) => ({ id: u.id, name: u.name, avatar: u.avatar }));

  // Once the first puzzle is up, players go to the play screen.
  useEffect(() => {
    if (session && me && inProgress) {
      sounds.sessionStart();
      navigate(`/rebus/play/${session.id}`, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.id, session?.status, me?.user_id]);

  // Heartbeat while seated, and the nudge that starts the game when the countdown ends.
  useRebusPacer(me ? sessionId : undefined, session?.status === "starting" ? countdownMs : null, () => {
    loadOpenSession();
    if (sessionId) {
      loadRoster(sessionId);
      if (isTeamMode) loadTeams(sessionId);
    }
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
    const { data, error: err } = await invokeFunction("rebus-play", { action, session_id: session.id, ...extra });
    setBusy(false);
    if (err) {
      setError(err);
      return null;
    }
    // Refetch right away so the person who acted sees their own change without waiting on realtime.
    await loadOpenSession();
    await loadRoster(session.id);
    if (session.game_mode === "team") await loadTeams(session.id);
    return data ?? {};
  }

  async function handlePot(nextBuyin: number, nextPayout: PotPayoutMode) {
    await call("set_pot", { buyin: nextBuyin, payout: isTeamMode ? "winner" : nextPayout });
  }

  async function handleCancel() {
    if (!window.confirm("Cancel this game? Everyone in the lobby will be sent back.")) return;
    const ok = await call("cancel_game");
    if (ok) {
      setJustEnded(true);
      setSession(null);
    }
  }

  async function handleRemove(id: string, name: string) {
    if (!window.confirm(`Remove ${name} from the lobby? They can join again.`)) return;
    await call("remove_player", { target_user_id: id });
  }

  async function handleLeave() {
    const ok = await call("leave_lobby");
    if (ok) navigate("/games");
  }

  async function handleCreateTeam() {
    if (!newTeamName.trim()) return;
    const data = await call("create_team", { name: newTeamName.trim() });
    if (data) setNewTeamName("");
  }

  const myTeam = teams.find((t) => t.members?.some((m) => m.user_id === profile?.id));
  const readyCount = roster.filter((p) => p.ready).length;
  const secondsLeft = countdownMs !== null ? Math.max(0, Math.ceil((countdownMs - correctedNow()) / 1000)) : null;
  const starterName = session?.starter?.username ?? "Someone";
  const starting = session?.status === "starting" && secondsLeft !== null;

  // What's still missing before the countdown can begin.
  let needText: string | null = null;
  if (session && !starting) {
    if (isTeamMode) {
      const needed = playersNeeded(REBUS_MIN_TEAMS, buyin, "winner");
      if (teams.length < REBUS_MIN_TEAMS) {
        const missing = REBUS_MIN_TEAMS - teams.length;
        needText = `Need ${missing} more team${missing === 1 ? "" : "s"} to start (${teams.length} of ${REBUS_MIN_TEAMS}).`;
      } else if (roster.length < needed) {
        const missing = needed - roster.length;
        needText = `Need ${missing} more player${missing === 1 ? "" : "s"} for the table pot (${roster.length} of ${needed}).`;
      }
    } else {
      const needed = playersNeeded(REBUS_MIN_PLAYERS, buyin, payout);
      if (roster.length < needed) {
        const missing = needed - roster.length;
        needText = `Need ${missing} more player${missing === 1 ? "" : "s"} to start (${roster.length} of ${needed}).`;
      }
    }
  }

  const railPlayers: RailPlayer[] = roster.map((p) => ({
    id: p.user_id,
    name: p.profiles?.username ?? "Player",
    avatar: p.profiles?.avatar_url ?? null,
    status: p.ready ? "Ready" : "Not ready",
    tone: p.ready ? "ready" : "muted",
    removable: (iAmStarter || !!profile?.is_mod) && p.user_id !== profile?.id,
  }));
  const hostLine = starting
    ? `Starting in ${secondsLeft}…`
    : needText
      ? "Almost there, we need a few more."
      : readyCount < roster.length
        ? `${roster.length - readyCount} more to ready up, then we start!`
        : "Everyone is ready!";

  const actions = (
    <div className="ul-actions">
      {me && (
        <>
          <button
            className={"btn " + (me.ready ? "btn-secondary" : "btn-primary")}
            disabled={busy}
            aria-pressed={!!me.ready}
            onClick={() => call("set_ready", { ready: !me.ready })}
          >
            {me.ready ? "Not ready" : "I'm ready"}
          </button>
          <button className="btn btn-ghost btn-sm" disabled={busy} onClick={handleLeave}>
            {isTeamMode ? "Leave team" : "Leave lobby"}
          </button>
        </>
      )}
      {!me && !isTeamMode && (
        <button className="btn btn-primary" disabled={busy || roster.length >= REBUS_MAX_PLAYERS} onClick={() => call("join_game")}>
          {roster.length >= REBUS_MAX_PLAYERS ? "Game is full" : busy ? <span className="spinner" /> : "Join game"}
        </button>
      )}
      {iAmStarter && session?.status === "lobby" && (
        <button className="btn btn-ghost btn-sm" disabled={busy} onClick={handleCancel}>
          Cancel game
        </button>
      )}
      {liveRow && (
        <span className="fl-ping"><PingModButton gameTitle="Type What You See" row={liveRow} /></span>
      )}
    </div>
  );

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
            <div className="game-lobby-icon"><PixelIcon name="game-type-what-you-see" size={64} /></div>
            <h1>Type What You See</h1>
            <p className="text-muted">
              {justEnded ? "That game has ended." : "Nobody is playing Type What You See right now. Start a game below and others can join."}
            </p>
            <button className="btn btn-secondary" onClick={() => navigate("/games")}>
              Back to games
            </button>
          </div>
        )}

        {session && (
          <div className="ur-grid">
            <div className="ur-main">
              <section className="ul-card" aria-labelledby="rl-title">
                <div className="ul-head">
                  <div className="ul-head__text">
                    <h1 className="t-h1" id="rl-title" style={{ margin: 0 }}>Type What You See</h1>
                    <p className="text-muted t-subtitle" style={{ margin: 0 }}>
                      {starterName} started a {isTeamMode ? "Teams" : "Solo"} game ·{" "}
                      {isTeamMode ? `${REBUS_MIN_TEAMS}-${REBUS_MAX_TEAMS} teams` : `${REBUS_MIN_PLAYERS} to ${REBUS_MAX_PLAYERS} players`}
                    </p>
                  </div>
                  {!inProgress && (
                    <div className="tq-host">
                      <BuddySprite id="foundie" found size={64} />
                      <p className="tq-host__bubble" role="status" style={{ margin: 0 }}>{hostLine}</p>
                    </div>
                  )}
                </div>

                {inProgress && !me && <p className="text-muted">The game has started, so new players can't join.</p>}
                {inProgress && me && <div className="spinner" />}

                {!inProgress && (
                  <>
                    {/* ---------------- Solo ---------------- */}
                    {!isTeamMode && (
                      <ul className="ul-seats" aria-label="Players in the lobby">
                        {roster.map((p) => (
                          <li key={p.user_id} className="ul-seat">
                            <Face name={p.profiles?.username ?? "?"} avatar={p.profiles?.avatar_url ?? null} size={48} />
                            <span className="ul-seat__name">{p.profiles?.username}</span>
                            <span className={"ur-pill " + (p.ready ? "ur-pill--ready" : "ur-pill--muted")}>{p.ready ? "Ready" : "Not ready"}</span>
                          </li>
                        ))}
                        {roster.length < REBUS_MAX_PLAYERS && <li className="ul-seat ul-seat--open">Open seat</li>}
                      </ul>
                    )}

                    {/* ---------------- Teams ---------------- */}
                    {isTeamMode && (
                      <>
                        {!me && (
                          <div className="card card--tight" style={{ textAlign: "left" }}>
                            <p className="hint" style={{ marginTop: 0 }}>Start a new team:</p>
                            <div className="row">
                              <input
                                type="text"
                                aria-label="Team name"
                                placeholder="Team name"
                                value={newTeamName}
                                maxLength={40}
                                onChange={(e) => setNewTeamName(e.target.value)}
                                onKeyDown={(e) => e.key === "Enter" && handleCreateTeam()}
                                style={{ flex: 1 }}
                              />
                              <button className="btn btn-primary btn-sm" disabled={busy || !newTeamName.trim() || teams.length >= REBUS_MAX_TEAMS} onClick={handleCreateTeam}>
                                Create
                              </button>
                            </div>
                          </div>
                        )}

                        <div className="stack" style={{ textAlign: "left" }}>
                          {teams.length === 0 && <p className="hint text-center">No teams yet. Be the first to create one!</p>}
                          {teams.map((t) => {
                            const isMine = t.id === myTeam?.id;
                            return (
                              <div key={t.id} className={`rebus-team-card ${isMine ? "rebus-team-card--mine" : ""}`}>
                                <div className="row-between">
                                  <strong>{isMine ? `${t.name} (your team)` : t.name}</strong>
                                  <span className="text-muted" style={{ fontSize: "0.85rem" }}>
                                    {(t.members ?? []).length} member{(t.members ?? []).length === 1 ? "" : "s"}
                                  </span>
                                </div>
                                <div className="rebus-team-card__members">
                                  {(t.members ?? []).map((m) => {
                                    const ready = roster.find((p) => p.user_id === m.user_id)?.ready;
                                    return (
                                      <span key={m.user_id} className="hint" style={{ margin: 0 }}>
                                        {m.profiles?.username} · {ready ? "ready" : "not ready"}
                                      </span>
                                    );
                                  })}
                                </div>
                                {!me && session.status === "lobby" && (
                                  <button className="btn btn-secondary btn-sm btn-block" disabled={busy || roster.length >= REBUS_MAX_PLAYERS} onClick={() => call("join_team", { team_id: t.id })}>
                                    Join {t.name}
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </>
                    )}

                    <p className="hint" role="status" style={{ margin: 0 }}>
                      {starting
                        ? `Starting in ${secondsLeft}…`
                        : needText ?? `${readyCount} of ${roster.length} ready. The game starts when everyone is ready${buyin > 0 ? " and the table pot is agreed" : ""}.`}
                    </p>
                    {actions}
                  </>
                )}
                {error && <p className="error-text" style={{ margin: 0 }}>{error}</p>}
              </section>

              <div className="ul-pair">
              <section className="ul-card" aria-labelledby="rl-how">
                <h2 className="t-h2" id="rl-how" style={{ margin: 0 }}>How Type What You See works here</h2>
                <ol className="ul-steps">
                  <li className="ul-step"><span className="ul-step__n" aria-hidden="true">1</span><span>Decode the picture puzzle and type the answer.</span></li>
                  <li className="ul-step"><span className="ul-step__n" aria-hidden="true">2</span><span>Warm-up, two scored rounds, then a head-to-head sprint.</span></li>
                  <li className="ul-step"><span className="ul-step__n" aria-hidden="true">3</span><span>The top scorer plays the final puzzle alone.</span></li>
                  <li className="ul-step"><span className="ul-step__n" aria-hidden="true">4</span><span>Answers must match exactly.</span></li>
                </ol>
                <p className="text-muted t-body-sm" style={{ margin: 0 }}>Open Full rules in the room for the detailed version.</p>
              </section>
              <GameHallOfFame game="rebus" gameName="Type What You See" myId={profile?.id} refreshKey={session.id} />
              </div>
              <GameHostPanel gameKey="rebus" pingInRoom />
            </div>
            {!inProgress && (
              <GameRail game="rebus" players={railPlayers} sessionId={session.id} canReport={!!me} watchers={watchers} onRemove={handleRemove}>
                <PotPanel
                  phase="lobby"
                  team={isTeamMode}
                  buyin={buyin}
                  payout={payout}
                  heldTotal={heldTotal}
                  readyCount={readyCount}
                  canEdit={iAmStarter && !inProgress}
                  busy={busy}
                  onChange={handlePot}
                />
                <RoomChat game="rebus" sessionId={session.id} locked={false} clearNote="Clears when the game ends" />
              </GameRail>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

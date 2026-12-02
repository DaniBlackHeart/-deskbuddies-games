import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import AppHeader from "../../components/AppHeader";
import GameHostPanel from "../../components/GameHostPanel";
import PixelIcon from "../../components/PixelIcon";
import { supabase, invokeFunction } from "../../lib/supabaseClient";
import { useAuth } from "../../contexts/AuthContext";
import { lobbyMusic } from "../../lib/sounds";
import { useWheelPacer } from "../../lib/useWheelPacer";
import { correctedNow } from "../../lib/clockSync";
import { WHEEL_MAX_PLAYERS, WHEEL_MAX_TEAM_SIZE, WHEEL_MAX_TEAMS, WHEEL_MIN_PLAYERS, WHEEL_MIN_TEAM_SIZE, WHEEL_MIN_TEAMS } from "../../lib/wheelConstants";
import type { WheelGameMode, WheelParticipant, WheelSessionStatus, WheelTeam } from "../../types";

// Wheel of Fortune's lobby. Nobody hosts: players take a seat (Solo) or join a
// team (Teams), tag themselves "ready", and once enough are in and everyone is
// ready a 3-second countdown starts the first round. The member who started it
// can cancel while it's still a lobby; once the game has started, leaving means
// abandoning (no rewards, no rejoining).

type OpenSession = {
  id: string;
  status: WheelSessionStatus;
  host_id: string;
  game_mode: WheelGameMode;
  min_players: number;
  countdown_ends_at: string | null;
  starter: { username: string } | null;
};

const IN_PLAY: WheelSessionStatus[] = ["live", "tiebreaker", "bonus_category_choice", "bonus_letter_choice", "bonus_solving"];

export default function WheelLobbyPage() {
  const navigate = useNavigate();
  const { profile } = useAuth();
  const [session, setSession] = useState<OpenSession | null | undefined>(undefined); // undefined = loading
  const [roster, setRoster] = useState<WheelParticipant[]>([]);
  const [teams, setTeams] = useState<WheelTeam[]>([]);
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
      .from("wheel_sessions")
      .select("id, status, host_id, game_mode, min_players, countdown_ends_at, starter:profiles!host_id(username)")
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
      .from("wheel_participants")
      .select("user_id, seat_order, total_points, team_id, line_position, ready, profiles(username, avatar_url)")
      .eq("session_id", sessionId)
      .is("abandoned_at", null)
      .order("seat_order");
    setRoster((data as unknown as WheelParticipant[]) ?? []);
  }

  async function loadTeams(sessionId: string) {
    const [{ data: teamRows }, { data: participantRows }] = await Promise.all([
      supabase.from("wheel_teams").select("*").eq("session_id", sessionId).order("seat_order"),
      supabase.from("wheel_participants").select("user_id, team_id, line_position, profiles(username, avatar_url)").eq("session_id", sessionId).is("abandoned_at", null),
    ]);
    const built: WheelTeam[] = (teamRows ?? []).map((t) => ({
      id: t.id,
      name: t.name,
      seat_order: t.seat_order,
      current_rep_index: t.current_rep_index,
      total_points: t.total_points,
      members: (participantRows ?? [])
        .filter((p: any) => p.team_id === t.id)
        .sort((a: any, b: any) => (a.line_position ?? 0) - (b.line_position ?? 0))
        .map((p: any) => ({ user_id: p.user_id, line_position: p.line_position ?? 0, profiles: p.profiles })),
    }));
    setTeams(built);
  }

  useEffect(() => {
    loadOpenSession();
    const channel = supabase
      .channel("wheel-sessions-watch")
      .on("postgres_changes", { event: "*", schema: "public", table: "wheel_sessions" }, (payload) => {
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
      .channel(`wheel-lobby-watch-${sessionId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "wheel_participants", filter: `session_id=eq.${sessionId}` }, () => {
        loadRoster(sessionId);
        if (isTeamMode) loadTeams(sessionId);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "wheel_teams", filter: `session_id=eq.${sessionId}` }, () => loadTeams(sessionId))
      .on("broadcast", { event: "countdown_started" }, ({ payload }: { payload: { ends_at_ms: number } }) => {
        setCountdownMs(payload.ends_at_ms);
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [sessionId, isTeamMode]);

  const me = roster.find((p) => p.user_id === profile?.id);
  const iAmStarter = !!session && session.host_id === profile?.id;
  const inProgress = !!session && IN_PLAY.includes(session.status);

  // Once the first round is dealt, players go to the board.
  useEffect(() => {
    if (session && me && inProgress) navigate(`/wheel/play/${session.id}`, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.id, session?.status, me?.user_id]);

  // Heartbeat while seated, and the nudge that starts the game when the countdown ends.
  useWheelPacer(me ? sessionId : undefined, session?.status === "starting" ? countdownMs : null, () => {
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
    const { data, error: err } = await invokeFunction("wheel-play", { action, session_id: session.id, ...extra });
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

  async function handleCancel() {
    if (!window.confirm("Cancel this game? Everyone in the lobby will be sent back.")) return;
    const ok = await call("cancel_game");
    if (ok) {
      setJustEnded(true);
      setSession(null);
    }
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

  const myTeam = teams.find((t) => t.members.some((m) => m.user_id === profile?.id));
  const readyCount = roster.filter((p) => p.ready).length;
  const secondsLeft = countdownMs !== null ? Math.max(0, Math.ceil((countdownMs - correctedNow()) / 1000)) : null;
  const starterName = session?.starter?.username ?? "Someone";
  const starting = session?.status === "starting" && secondsLeft !== null;

  // What's still missing before the countdown can begin.
  let needText: string | null = null;
  if (session && !starting) {
    if (isTeamMode) {
      const shortTeams = teams.filter((t) => t.members.length < WHEEL_MIN_TEAM_SIZE);
      if (teams.length < WHEEL_MIN_TEAMS) needText = `Need ${WHEEL_MIN_TEAMS - teams.length} more team${WHEEL_MIN_TEAMS - teams.length === 1 ? "" : "s"} to start (${teams.length} of ${WHEEL_MIN_TEAMS}).`;
      else if (shortTeams.length > 0) needText = `Every team needs at least ${WHEEL_MIN_TEAM_SIZE} players: ${shortTeams.map((t) => t.name).join(", ")}.`;
    } else if (roster.length < WHEEL_MIN_PLAYERS) {
      needText = `Need ${WHEEL_MIN_PLAYERS - roster.length} more player${WHEEL_MIN_PLAYERS - roster.length === 1 ? "" : "s"} to start (${roster.length} of ${WHEEL_MIN_PLAYERS}).`;
    }
  }

  const readyControls = me && (
    <div className="stack" style={{ gap: "8px", marginTop: "12px" }}>
      <button
        className={"btn btn-block " + (me.ready ? "btn-secondary" : "btn-primary")}
        disabled={busy}
        aria-pressed={!!me.ready}
        onClick={() => call("set_ready", { ready: !me.ready })}
      >
        {me.ready ? "Not ready" : "I'm ready"}
      </button>
      <div className="row" style={{ justifyContent: "center", gap: "8px" }}>
        <button className="btn btn-ghost btn-sm" disabled={busy} onClick={handleLeave}>
          {isTeamMode ? "Leave team" : "Leave lobby"}
        </button>
        {iAmStarter && (
          <button className="btn btn-ghost btn-sm" disabled={busy} onClick={handleCancel}>
            Cancel game
          </button>
        )}
      </div>
    </div>
  );

  const cancelOnly = !me && iAmStarter && session?.status === "lobby" && (
    <div className="row" style={{ justifyContent: "center", marginTop: "12px" }}>
      <button className="btn btn-ghost btn-sm" disabled={busy} onClick={handleCancel}>
        Cancel game
      </button>
    </div>
  );

  return (
    <div className="app-shell">
      <AppHeader />
      <div className="container container--narrow">
        <Link to="/games" className="page-back">
          <span aria-hidden="true">‹</span> Back to Reality Break
        </Link>
        <div className="card text-center">
          <div className="game-lobby-icon"><PixelIcon name="game-wheel-of-fortune" size={64} /></div>
          <h1>Wheel of Fortune</h1>

          {session === undefined && <p className="text-muted">Checking for a game…</p>}

          {session === null && (
            <>
              <p className="text-muted">
                {justEnded ? "That game has ended." : "Nobody is playing Wheel of Fortune right now. Start a game below and others can join."}
              </p>
              <button className="btn btn-secondary" onClick={() => navigate("/games")}>
                Back to games
              </button>
            </>
          )}

          {session && (
            <>
              <p className="text-muted">
                {starterName} started a {isTeamMode ? "Teams" : "Solo"} game ·{" "}
                {isTeamMode
                  ? `${WHEEL_MIN_TEAMS}-${WHEEL_MAX_TEAMS} teams, ${WHEEL_MIN_TEAM_SIZE}-${WHEEL_MAX_TEAM_SIZE} players each`
                  : `${WHEEL_MIN_PLAYERS}-${WHEEL_MAX_PLAYERS} players`}
              </p>

              {inProgress && !me && <p className="text-muted">The game has started, so new players can't join. You can watch below.</p>}
              {inProgress && me && <div className="spinner" />}

              {!inProgress && (
                <>
                  {/* ---------------- Solo ---------------- */}
                  {!isTeamMode && (
                    <>
                      <div className="uno-roster" aria-label="Players in the lobby">
                        {roster.map((p) => (
                          <div key={p.user_id} className="uno-roster__seat">
                            {p.profiles?.avatar_url && <img src={p.profiles.avatar_url} alt="" width={28} height={28} style={{ borderRadius: "50%" }} />}
                            <span>{p.profiles?.username}</span>
                            <span className={"badge " + (p.ready ? "badge-live" : "badge-neutral")}>{p.ready ? "Ready" : "Not ready"}</span>
                          </div>
                        ))}
                      </div>
                      {!me && (
                        <button className="btn btn-primary btn-block" disabled={busy || roster.length >= WHEEL_MAX_PLAYERS} onClick={() => call("join_game")}>
                          {roster.length >= WHEEL_MAX_PLAYERS ? "Game is full" : busy ? <span className="spinner" /> : "Join game"}
                        </button>
                      )}
                    </>
                  )}

                  {/* ---------------- Teams ---------------- */}
                  {isTeamMode && (
                    <>
                      {!me && (
                        <div className="card card--tight" style={{ marginBottom: "16px", textAlign: "left" }}>
                          <p className="hint" style={{ marginTop: 0 }}>Start a new team:</p>
                          <div className="row">
                            <input
                              type="text"
                              placeholder="Team name"
                              value={newTeamName}
                              maxLength={40}
                              onChange={(e) => setNewTeamName(e.target.value)}
                              onKeyDown={(e) => e.key === "Enter" && handleCreateTeam()}
                              style={{ flex: 1 }}
                            />
                            <button className="btn btn-primary btn-sm" disabled={busy || !newTeamName.trim() || teams.length >= WHEEL_MAX_TEAMS} onClick={handleCreateTeam}>
                              Create
                            </button>
                          </div>
                        </div>
                      )}

                      <div className="stack" style={{ textAlign: "left" }}>
                        {teams.length === 0 && <p className="hint text-center">No teams yet — be the first to create one!</p>}
                        {teams.map((t) => {
                          const isMine = t.id === myTeam?.id;
                          const isFull = t.members.length >= WHEEL_MAX_TEAM_SIZE;
                          return (
                            <div key={t.id} className={`wheel-team-card ${isMine ? "wheel-team-card--mine" : ""}`}>
                              <div className="row-between">
                                <strong>{isMine ? `${t.name} (your team)` : t.name}</strong>
                                <span className="text-muted" style={{ fontSize: "0.85rem" }}>
                                  {t.members.length}/{WHEEL_MAX_TEAM_SIZE}
                                </span>
                              </div>
                              <div className="wheel-team-card__members">
                                {t.members.map((m) => {
                                  const ready = roster.find((p) => p.user_id === m.user_id)?.ready;
                                  return (
                                    <span key={m.user_id} className="hint" style={{ margin: 0 }}>
                                      {m.profiles?.username} · {ready ? "ready" : "not ready"}
                                    </span>
                                  );
                                })}
                              </div>
                              {!me && !isFull && session.status === "lobby" && (
                                <button className="btn btn-secondary btn-sm btn-block" disabled={busy} onClick={() => call("join_team", { team_id: t.id })}>
                                  Join {t.name}
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}

                  {starting ? (
                    <p style={{ fontWeight: 700, fontSize: "1.25rem" }} role="status" aria-live="polite">
                      Starting in {secondsLeft}…
                    </p>
                  ) : needText ? (
                    <p className="hint" role="status">{needText}</p>
                  ) : (
                    <p className="hint" role="status">
                      {readyCount} of {roster.length} ready. The game starts when everyone is ready.
                    </p>
                  )}

                  {readyControls}
                  {cancelOnly}
                </>
              )}
              {error && <p className="error-text">{error}</p>}
            </>
          )}
        </div>

        <GameHostPanel gameKey="wheel" />
      </div>
    </div>
  );
}

import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import AppHeader from "../../components/AppHeader";
import GameHostPanel from "../../components/GameHostPanel";
import PixelIcon from "../../components/PixelIcon";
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
      .select("id, status, host_id, category_name, min_players, countdown_ends_at, starter:profiles!host_id(username)")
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
    return () => {
      supabase.removeChannel(channel);
    };
  }, [sessionId]);

  const me = roster.find((s) => s.user_id === profile?.id);
  const iAmStarter = !!session && session.host_id === profile?.id;
  const inProgress = !!session && (session.status === "clue_giving" || session.status === "voting");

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

  async function handleLeave() {
    const ok = await call("leave_lobby");
    if (ok) navigate("/games");
  }

  const readyCount = roster.filter((s) => s.ready).length;
  const needMore = session ? Math.max(0, session.min_players - roster.length) : 0;
  const secondsLeft = countdownMs !== null ? Math.max(0, Math.ceil((countdownMs - correctedNow()) / 1000)) : null;
  const starterName = session?.starter?.username ?? "Someone";

  return (
    <div className="app-shell">
      <AppHeader />
      <div className="container container--narrow">
        <Link to="/games" className="page-back">
          <span aria-hidden="true">‹</span> Back to Reality Break
        </Link>
        <div className="card text-center">
          <div className="game-lobby-icon"><PixelIcon name="game-impostor-who" size={64} /></div>
          <h1>Impostor WHO?</h1>

          {session === undefined && <p className="text-muted">Checking for a game…</p>}

          {session === null && (
            <>
              <p className="text-muted">
                {justEnded ? "That game has ended." : "Nobody is playing Impostor WHO? right now. Start a game below and others can join."}
              </p>
              <button className="btn btn-secondary" onClick={() => navigate("/games")}>
                Back to games
              </button>
            </>
          )}

          {session && (
            <>
              <p className="text-muted">
                {starterName} started a game · Category: <strong>{session.category_name}</strong> · 3+ players
              </p>

              {inProgress && !me && <p className="text-muted">The cards are dealt, so new players can't join. You can watch below.</p>}
              {inProgress && me && <div className="spinner" />}

              {!inProgress && (
                <>
                  <div className="impostor-card impostor-card--back" style={{ maxWidth: "200px", minHeight: "120px", margin: "16px auto", cursor: "default" }}>
                    <span className="impostor-card__back-icon">🂠</span>
                  </div>
                  <div className="uno-roster" aria-label="Players in the lobby">
                    {roster.map((s) => (
                      <div key={s.user_id} className="uno-roster__seat">
                        {s.profiles?.avatar_url && <img src={s.profiles.avatar_url} alt="" width={28} height={28} style={{ borderRadius: "50%" }} />}
                        <span>{s.profiles?.username}</span>
                        <span className={"badge " + (s.ready ? "badge-live" : "badge-neutral")}>{s.ready ? "Ready" : "Not ready"}</span>
                      </div>
                    ))}
                  </div>

                  {session.status === "starting" && secondsLeft !== null ? (
                    <p style={{ fontWeight: 700, fontSize: "1.25rem" }} role="status" aria-live="polite">
                      Dealing in {secondsLeft}…
                    </p>
                  ) : needMore > 0 ? (
                    <p className="hint" role="status">
                      Need {needMore} more player{needMore === 1 ? "" : "s"} to start ({roster.length} of {session.min_players}).
                    </p>
                  ) : (
                    <p className="hint" role="status">
                      {readyCount} of {roster.length} ready. The game starts when everyone is ready.
                    </p>
                  )}

                  {!me ? (
                    <button className="btn btn-primary btn-block" disabled={busy} onClick={() => call("join_game")}>
                      {busy ? <span className="spinner" /> : "Join game"}
                    </button>
                  ) : (
                    <div className="stack" style={{ gap: "8px" }}>
                      <button
                        className={"btn btn-block " + (me.ready ? "btn-secondary" : "btn-primary")}
                        disabled={busy}
                        aria-pressed={me.ready}
                        onClick={() => call("set_ready", { ready: !me.ready })}
                      >
                        {me.ready ? "Not ready" : "I'm ready"}
                      </button>
                      <div className="row" style={{ justifyContent: "center", gap: "8px" }}>
                        <button className="btn btn-ghost btn-sm" disabled={busy} onClick={handleLeave}>
                          Leave lobby
                        </button>
                        {iAmStarter && (
                          <button className="btn btn-ghost btn-sm" disabled={busy} onClick={handleCancel}>
                            Cancel game
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </>
              )}
              {error && <p className="error-text">{error}</p>}
            </>
          )}
        </div>

        <GameHostPanel gameKey="impostor" />
      </div>
    </div>
  );
}

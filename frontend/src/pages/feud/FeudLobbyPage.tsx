import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import AppHeader from "../../components/AppHeader";
import GameHostPanel from "../../components/GameHostPanel";
import { supabase, invokeFunction } from "../../lib/supabaseClient";
import { useAuth } from "../../contexts/AuthContext";
import { lobbyMusic, sounds } from "../../lib/sounds";
import { useFeudPacer } from "../../lib/useFeudPacer";
import { correctedNow } from "../../lib/clockSync";
import type { FeudParticipant, FeudSession, Team } from "../../types";
import PingModButton from "../../components/PingModButton";
import { useLiveGames } from "../../lib/useLiveGames";
import PixelIcon from "../../components/PixelIcon";
import BuddySprite from "../../components/BuddySprite";
import GameRail, { type RailPlayer } from "../../components/GameRail";
import PotPanel from "../../components/PotPanel";
import RoomChat from "../../components/RoomChat";
import GameHallOfFame from "../../components/GameHallOfFame";
import { useRoomPresence } from "../../lib/useRoomPresence";

// Family Feud's lobby. Nobody hosts: players pick a team, tag themselves "ready", and once there are
// enough players on both teams and everyone is ready, a 3-second countdown starts the game. The member
// who started it can cancel while it's still a lobby; after that, leaving means abandoning.

const MIN_PLAYERS = 4;

type OpenSession = Pick<FeudSession, "id" | "status" | "team_a_name" | "team_b_name" | "feud_set_id" | "host_id" | "min_players" | "countdown_ends_at" | "pot_buyin"> & {
  feud_sets: { name: string } | null;
};

export default function FeudLobbyPage() {
  const navigate = useNavigate();
  const { profile } = useAuth();
  const [session, setSession] = useState<OpenSession | null | undefined>(undefined);
  const [justEnded, setJustEnded] = useState(false);
  const [rosterA, setRosterA] = useState<FeudParticipant[]>([]);
  const [rosterB, setRosterB] = useState<FeudParticipant[]>([]);
  const [heldTotal, setHeldTotal] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [countdownMs, setCountdownMs] = useState<number | null>(null);
  const [, setTick] = useState(0);
  const { games: live } = useLiveGames();
  const sessionRef = useRef<OpenSession | null | undefined>(session);
  sessionRef.current = session;

  async function loadOpenSession() {
    const { data } = await supabase
      .from("feud_sessions")
      .select("id, status, team_a_name, team_b_name, feud_set_id, host_id, min_players, countdown_ends_at, pot_buyin, feud_sets(name)")
      .neq("status", "ended")
      .eq("server_run", true)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const found = (data as unknown as OpenSession) ?? null;
    if (found) setJustEnded(false);
    setSession(found);
    setCountdownMs(found?.status === "starting" && found.countdown_ends_at ? Date.parse(found.countdown_ends_at) : null);
  }

  async function loadRosters(sessionId: string) {
    const [{ data: a }, { data: b }] = await Promise.all([
      supabase.from("feud_participants").select("user_id, line_position, ready, profiles(username, avatar_url)").eq("session_id", sessionId).eq("team", "A").is("abandoned_at", null).order("line_position"),
      supabase.from("feud_participants").select("user_id, line_position, ready, profiles(username, avatar_url)").eq("session_id", sessionId).eq("team", "B").is("abandoned_at", null).order("line_position"),
    ]);
    setRosterA((a as unknown as FeudParticipant[]) ?? []);
    setRosterB((b as unknown as FeudParticipant[]) ?? []);
    const { data: stakes } = await supabase.from("game_pot_stakes").select("amount, status").eq("session_id", sessionId);
    setHeldTotal((stakes ?? []).filter((r) => r.status === "held").reduce((acc, r) => acc + r.amount, 0));
  }

  useEffect(() => {
    loadOpenSession();
    const channel = supabase
      .channel("feud-sessions-watch")
      .on("postgres_changes", { event: "*", schema: "public", table: "feud_sessions" }, (payload) => {
        const row = (payload.new ?? payload.old) as { id?: string; status?: string } | null;
        const current = sessionRef.current;
        // The session we're actively looking at just got cancelled — say so
        // and play the sound, instead of silently falling back to
        // loadOpenSession(), which filters out "ended" rows and would
        // otherwise just go quiet with no explanation.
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

  useEffect(() => {
    if (!session) return;
    loadRosters(session.id);
    if (session.status !== "lobby" && session.status !== "starting") {
      sounds.sessionStart();
      navigate(`/feud/play/${session.id}`, { replace: true });
      return;
    }
    const channel = supabase
      .channel(`feud-lobby-watch-${session.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "feud_participants", filter: `session_id=eq.${session.id}` }, () => loadRosters(session.id))
      .on("broadcast", { event: "countdown_started" }, ({ payload }: { payload: { ends_at_ms: number } }) => setCountdownMs(payload.ends_at_ms))
      .subscribe();
    // Removals are announced on the session channel (a deleted seat doesn't reach the filtered listener above).
    const removals = supabase
      .channel(`feud-session-${session.id}`)
      .on("broadcast", { event: "player_removed" }, ({ payload }: { payload: { user_id: string } }) => {
        if (payload.user_id === profile?.id) setError("You were removed from this lobby. You can join again when you're back.");
        loadRosters(session.id);
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
      supabase.removeChannel(removals);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.id, session?.status, profile?.id]);

  const myTeam: Team | null =
    rosterA.some((p) => p.user_id === profile?.id) ? "A" : rosterB.some((p) => p.user_id === profile?.id) ? "B" : null;
  const inLobby = myTeam !== null;
  const myRow = [...rosterA, ...rosterB].find((p) => p.user_id === profile?.id);
  const iAmStarter = !!session && session.host_id === profile?.id;

  // Who has the room open and isn't seated: the Watching list.
  const present = useRoomPresence(
    "feud",
    session?.id,
    profile ? { id: profile.id, name: profile.username, avatar: profile.avatar_url ?? null, role: myTeam ? "player" : "watcher" } : null
  );
  const seated = new Set([...rosterA, ...rosterB].map((p) => p.user_id));
  const watchers = present.filter((u) => !seated.has(u.id)).map((u) => ({ id: u.id, name: u.name, avatar: u.avatar }));

  // Heartbeat while seated, and the nudge that starts the game when the countdown ends.
  useFeudPacer(inLobby ? session?.id : undefined, session?.status === "starting" ? countdownMs : null, () => {
    loadOpenSession();
    if (session) loadRosters(session.id);
  });

  // Redraw the countdown number.
  useEffect(() => {
    if (countdownMs === null) return;
    const t = window.setInterval(() => setTick((n) => n + 1), 250);
    return () => window.clearInterval(t);
  }, [countdownMs]);

  // Lobby BGM — plays only once you've actually clicked in (matching
  // Trivia's "waiting" screen, which only starts once you're past its own
  // join button), and only while the session is genuinely still "lobby".
  useEffect(() => {
    if (session && session.status === "lobby" && inLobby) {
      lobbyMusic.start();
    } else {
      lobbyMusic.stop();
    }
    return () => lobbyMusic.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.status, inLobby]);



  async function call(action: string, extra: Record<string, unknown> = {}) {
    if (!session) return null;
    setBusy(true);
    setError(null);
    const { data, error: err } = await invokeFunction("feud-play", { action, session_id: session.id, ...extra });
    setBusy(false);
    if (err) {
      setError(err);
      return null;
    }
    await loadOpenSession();
    await loadRosters(session.id);
    return data ?? {};
  }

  const handleJoinTeam = (team: Team) => call("join_team", { team });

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

  async function handleCancel() {
    if (!window.confirm("Cancel this game? Everyone in the lobby will be sent back.")) return;
    const ok = await call("cancel_game");
    if (ok) {
      setJustEnded(true);
      setSession(null);
    }
  }

  const liveRow = session ? (live ?? []).find((g) => g.game === "feud" && g.session_id === session.id) ?? null : null;
  const total = rosterA.length + rosterB.length;
  const everyone = [...rosterA, ...rosterB];
  const readyCount = everyone.filter((p) => p.ready).length;
  const minPlayers = session?.min_players ?? MIN_PLAYERS;
  const buyin = session?.pot_buyin ?? 0;
  const teamsShort = rosterA.length < 2 || rosterB.length < 2;
  const secondsLeft = countdownMs !== null ? Math.max(0, Math.ceil((countdownMs - correctedNow()) / 1000)) : null;
  const railPlayers: RailPlayer[] = [
    ...rosterA.map((p) => ({ id: p.user_id, name: p.profiles?.username ?? "Player", removable: (iAmStarter || !!profile?.is_mod) && p.user_id !== profile?.id, avatar: p.profiles?.avatar_url ?? null, status: p.ready ? "Ready" : "Not ready", tone: p.ready ? ("ready" as const) : ("muted" as const) })),
    ...rosterB.map((p) => ({ id: p.user_id, name: p.profiles?.username ?? "Player", removable: (iAmStarter || !!profile?.is_mod) && p.user_id !== profile?.id, avatar: p.profiles?.avatar_url ?? null, status: p.ready ? "Ready" : "Not ready", tone: p.ready ? ("ready" as const) : ("muted" as const) })),
  ];
  const hostLine =
    session?.status === "starting" && secondsLeft !== null
      ? `Starting in ${secondsLeft}…`
      : !myTeam
        ? "Pick a team to join the game!"
        : total < minPlayers
          ? `${minPlayers - total} more to join, then we start!`
          : teamsShort
            ? "Each team needs at least 2 players."
            : readyCount < total
              ? `${total - readyCount} more to ready up, then we start!`
              : "Everyone is ready!";

  function teamCard(name: string, roster: FeudParticipant[]) {
    return (
      <div className="fl-team">
        <h3 className="fl-team__name">{name}</h3>
        {roster.length === 0 && <p className="text-muted t-body-sm" style={{ margin: 0 }}>No one yet</p>}
        <ul className="fl-team__list">
          {roster.map((p) => (
            <li key={p.user_id}>
              {p.profiles?.username}{p.user_id === profile?.id ? " (you)" : ""}
              <span className={"ur-pill " + (p.ready ? "ur-pill--ready" : "ur-pill--muted")} style={{ marginLeft: "auto" }}>{p.ready ? "Ready" : "Not ready"}</span>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <AppHeader />
      <div className="container">
        <Link to="/games" className="page-back">
          <span aria-hidden="true">‹</span> Back to Reality Break
        </Link>

        {session === undefined && <p className="text-muted">Checking for a live game…</p>}

        {session === null && (
          <div className="card text-center" style={{ maxWidth: 560, margin: "0 auto" }}>
            <div className="game-lobby-icon"><PixelIcon name="game-family-feud" size={64} /></div>
            <h1>Family Feud</h1>
            <p className="text-muted">
              {justEnded ? "That game has ended." : "Nobody is playing Family Feud right now. Start a game from the Games page and others can join."}
            </p>
            <button className="btn btn-secondary" onClick={() => navigate("/games")}>Back to games</button>
          </div>
        )}

        {session && (
          <div className="ur-grid">
            <div className="ur-main">
              <section className="ul-card" aria-labelledby="fl-title">
                <div className="ul-head">
                  <div className="ul-head__text">
                    <h1 className="t-h1" id="fl-title" style={{ margin: 0 }}>Family Feud</h1>
                    <p className="text-muted t-subtitle" style={{ margin: 0 }}>
                      {liveRow?.host_username ? <>{liveRow.host_username} started a game · </> : null}{session.feud_sets?.name ? <>{session.feud_sets.name} · </> : null}4 to 20 players · at least 2 per team
                    </p>
                  </div>
                  <div className="tq-host">
                    <BuddySprite id="foundie" found size={64} />
                    <p className="tq-host__bubble" role="status" style={{ margin: 0 }}>{hostLine}</p>
                  </div>
                </div>

                <div className="fl-teams">
                  {teamCard(session.team_a_name, rosterA)}
                  {teamCard(session.team_b_name, rosterB)}
                </div>

                <p className="text-muted t-body-sm" style={{ margin: 0 }}>Pick a team, tap "I'm ready", and the game starts by itself once both teams have at least 2 players and everyone is ready{buyin > 0 ? " and the table pot is agreed" : ""}.</p>
                {error && <p className="error-text" style={{ margin: 0 }}>{error}</p>}
                <div className="ul-actions">
                  {myTeam !== "A" && session.status === "lobby" && (
                    <button className="btn btn-primary" disabled={busy} onClick={() => handleJoinTeam("A")}>
                      {myTeam ? `Switch to ${session.team_a_name}` : `Join ${session.team_a_name}`}
                    </button>
                  )}
                  {myTeam !== "B" && session.status === "lobby" && (
                    <button className={"btn " + (myTeam ? "btn-secondary" : "btn-primary")} disabled={busy} onClick={() => handleJoinTeam("B")}>
                      {myTeam ? `Switch to ${session.team_b_name}` : `Join ${session.team_b_name}`}
                    </button>
                  )}
                  {myTeam && (
                    <button
                      className={"btn " + (myRow?.ready ? "btn-secondary" : "btn-primary")}
                      disabled={busy}
                      aria-pressed={!!myRow?.ready}
                      onClick={() => call("set_ready", { ready: !myRow?.ready })}
                    >
                      {myRow?.ready ? "Not ready" : "I'm ready"}
                    </button>
                  )}
                  {myTeam && (
                    <button className="btn btn-ghost btn-sm" disabled={busy} onClick={handleLeave}>Leave lobby</button>
                  )}
                  {iAmStarter && (
                    <button className="btn btn-ghost btn-sm" disabled={busy} onClick={handleCancel}>Cancel game</button>
                  )}
                  {liveRow && (
                    <span className="fl-ping"><PingModButton gameTitle="Family Feud" row={liveRow} /></span>
                  )}
                </div>
              </section>

              <div className="ul-pair">
              <section className="ul-card" aria-labelledby="fl-how">
                <h2 className="t-h2" id="fl-how" style={{ margin: 0 }}>How Family Feud works here</h2>
                <ol className="ul-steps">
                  <li className="ul-step"><span className="ul-step__n" aria-hidden="true">1</span><span>Each round starts with a face-off: you have 7 seconds to buzz in, then 10 seconds to answer.</span></li>
                  <li className="ul-step"><span className="ul-step__n" aria-hidden="true">2</span><span>The winning team plays the board, one teammate at a time.</span></li>
                  <li className="ul-step"><span className="ul-step__n" aria-hidden="true">3</span><span>Every answer gets 10 seconds. Three strikes and the other team can steal with one answer.</span></li>
                  <li className="ul-step"><span className="ul-step__n" aria-hidden="true">4</span><span>The leading team plays Fast Money: 5 questions, 200 points to win.</span></li>
                </ol>
                <p className="text-muted t-body-sm" style={{ margin: 0 }}>Open Full rules in the room for the detailed version.</p>
              </section>
              <GameHallOfFame game="feud" gameName="Family Feud" myId={profile?.id} refreshKey={session.id} />
              </div>
              <GameHostPanel gameKey="feud" pingInRoom />
            </div>
            <GameRail game="feud" players={railPlayers} sessionId={session.id} canReport={!!myTeam} watchers={watchers} onRemove={handleRemove}>
              <PotPanel
                phase="lobby"
                team
                buyin={buyin}
                payout="winner"
                heldTotal={heldTotal}
                readyCount={readyCount}
                canEdit={iAmStarter && session.status !== "live"}
                busy={busy}
                onChange={(b) => handlePot(b)}
              />
              <RoomChat game="feud" sessionId={session.id} locked={false} clearNote="Clears when the game ends" />
            </GameRail>
          </div>
        )}
      </div>
    </div>
  );
}

import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import AppHeader from "../../components/AppHeader";
import GameHostPanel from "../../components/GameHostPanel";
import { supabase, invokeFunction } from "../../lib/supabaseClient";
import { useAuth } from "../../contexts/AuthContext";
import { lobbyMusic, sounds } from "../../lib/sounds";
import type { FeudParticipant, FeudSession, Team } from "../../types";
import PingModButton from "../../components/PingModButton";
import { useLiveGames } from "../../lib/useLiveGames";
import PixelIcon from "../../components/PixelIcon";
import BuddySprite from "../../components/BuddySprite";
import GameRail, { type RailPlayer } from "../../components/GameRail";

type OpenSession = Pick<FeudSession, "id" | "status" | "team_a_name" | "team_b_name" | "feud_set_id"> & {
  feud_sets: { name: string } | null;
};

export default function FeudLobbyPage() {
  const navigate = useNavigate();
  const { profile } = useAuth();
  const [session, setSession] = useState<OpenSession | null | undefined>(undefined);
  const [justEnded, setJustEnded] = useState(false);
  const [rosterA, setRosterA] = useState<FeudParticipant[]>([]);
  const [rosterB, setRosterB] = useState<FeudParticipant[]>([]);
  const [busy, setBusy] = useState(false);
  const { games: live } = useLiveGames();
  const sessionRef = useRef<OpenSession | null | undefined>(session);
  sessionRef.current = session;

  async function loadOpenSession() {
    const { data } = await supabase
      .from("feud_sessions")
      .select("id, status, team_a_name, team_b_name, feud_set_id, feud_sets(name)")
      .neq("status", "ended")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const found = (data as unknown as OpenSession) ?? null;
    if (found) setJustEnded(false);
    setSession(found);
  }

  async function loadRosters(sessionId: string) {
    const [{ data: a }, { data: b }] = await Promise.all([
      supabase.from("feud_participants").select("user_id, line_position, profiles(username, avatar_url)").eq("session_id", sessionId).eq("team", "A").order("line_position"),
      supabase.from("feud_participants").select("user_id, line_position, profiles(username, avatar_url)").eq("session_id", sessionId).eq("team", "B").order("line_position"),
    ]);
    setRosterA((a as unknown as FeudParticipant[]) ?? []);
    setRosterB((b as unknown as FeudParticipant[]) ?? []);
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

  useEffect(() => {
    if (!session) return;
    loadRosters(session.id);
    if (session.status !== "lobby") {
      sounds.sessionStart();
      navigate(`/feud/play/${session.id}`);
      return;
    }
    const channel = supabase
      .channel(`feud-lobby-watch-${session.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "feud_participants", filter: `session_id=eq.${session.id}` }, () => loadRosters(session.id))
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.id, session?.status]);

  const myTeam: Team | null =
    rosterA.some((p) => p.user_id === profile?.id) ? "A" : rosterB.some((p) => p.user_id === profile?.id) ? "B" : null;
  const inLobby = myTeam !== null;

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



  async function handleJoinTeam(team: Team) {
    if (!session) return;
    setBusy(true);
    const { error } = await invokeFunction("feud-play", { action: "join_team", session_id: session.id, team });
    setBusy(false);
    if (error) {
      alert(error);
    }
  }

  async function handleLeave() {
    if (!session) return;
    setBusy(true);
    const { error } = await invokeFunction("feud-play", { action: "leave_lobby", session_id: session.id });
    setBusy(false);
    if (error) alert(error);
    else loadRosters(session.id);
  }

  const liveRow = session ? (live ?? []).find((g) => g.game === "feud" && g.session_id === session.id) ?? null : null;
  const total = rosterA.length + rosterB.length;
  const railPlayers: RailPlayer[] = [
    ...rosterA.map((p) => ({ id: p.user_id, name: p.profiles?.username ?? "Player", avatar: p.profiles?.avatar_url ?? null, status: session?.team_a_name ?? "Team A", tone: "turn" as const })),
    ...rosterB.map((p) => ({ id: p.user_id, name: p.profiles?.username ?? "Player", avatar: p.profiles?.avatar_url ?? null, status: session?.team_b_name ?? "Team B", tone: "muted" as const })),
  ];
  const hostLine = !myTeam ? "Pick a team. The host starts when everyone is set!" : total < 4 ? `${4 - total} more to join, then the host can start!` : "Teams are set. Waiting for the host to start!";

  function teamCard(name: string, roster: FeudParticipant[]) {
    return (
      <div className="fl-team">
        <h3 className="fl-team__name">{name}</h3>
        {roster.length === 0 && <p className="text-muted t-body-sm" style={{ margin: 0 }}>No one yet</p>}
        <ul className="fl-team__list">
          {roster.map((p) => (
            <li key={p.user_id}>
              {p.profiles?.username}{p.user_id === profile?.id ? " (you)" : ""}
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
              {justEnded ? "This session was cancelled by the mod." : "No Family Feud game happening right now. Keep an eye on Discord for the next announcement!"}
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
                      {liveRow?.host_username ? <>Hosted by {liveRow.host_username} · </> : session.feud_sets?.name ? <>{session.feud_sets.name} · </> : null}4+ players · best with 6 to 12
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

                <p className="text-muted t-body-sm" style={{ margin: 0 }}>Players join from the lobby and pick a team. The host starts the game.</p>
                <div className="ul-actions">
                  {myTeam !== "A" && (
                    <button className="btn btn-primary" disabled={busy} onClick={() => handleJoinTeam("A")}>
                      {myTeam ? `Switch to ${session.team_a_name}` : `Join ${session.team_a_name}`}
                    </button>
                  )}
                  {myTeam !== "B" && (
                    <button className={"btn " + (myTeam ? "btn-secondary" : "btn-primary")} disabled={busy} onClick={() => handleJoinTeam("B")}>
                      {myTeam ? `Switch to ${session.team_b_name}` : `Join ${session.team_b_name}`}
                    </button>
                  )}
                  {myTeam && (
                    <button className="btn btn-ghost btn-sm" disabled={busy} onClick={handleLeave}>Leave lobby</button>
                  )}
                  {liveRow && (
                    <span className="fl-ping"><PingModButton gameTitle="Family Feud" row={liveRow} /></span>
                  )}
                </div>
              </section>

              <section className="ul-card" aria-labelledby="fl-how">
                <h2 className="t-h2" id="fl-how" style={{ margin: 0 }}>How Family Feud works here</h2>
                <ol className="ul-steps">
                  <li className="ul-step"><span className="ul-step__n" aria-hidden="true">1</span><span>Each round starts with a face-off: buzz in and answer.</span></li>
                  <li className="ul-step"><span className="ul-step__n" aria-hidden="true">2</span><span>The winning team plays the board, one teammate at a time.</span></li>
                  <li className="ul-step"><span className="ul-step__n" aria-hidden="true">3</span><span>Three strikes and the other team can steal with one answer.</span></li>
                  <li className="ul-step"><span className="ul-step__n" aria-hidden="true">4</span><span>The leading team plays Fast Money: 5 questions, 200 points to win.</span></li>
                </ol>
                <p className="text-muted t-body-sm" style={{ margin: 0 }}>Open Full rules in the room for the detailed version.</p>
              </section>
              <GameHostPanel gameKey="feud" />
            </div>
            <GameRail game="feud" players={railPlayers} sessionId={session.id} canReport={!!myTeam} />
          </div>
        )}
      </div>
    </div>
  );
}

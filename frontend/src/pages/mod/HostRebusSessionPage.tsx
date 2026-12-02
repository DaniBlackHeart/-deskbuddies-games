import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import AppHeader from "../../components/AppHeader";
import Leaderboard from "../../components/Leaderboard";
import PixelIcon from "../../components/PixelIcon";
import RebusTeamLeaderboard from "../../components/RebusTeamLeaderboard";
import { supabase, invokeFunction } from "../../lib/supabaseClient";
import type { RebusGameMode, RebusLeaderboardEntry, RebusSessionStatus, RebusTeamLeaderboardEntry } from "../../types";

// MOD view of a Type What You See game. Nobody hosts it any more: the server runs
// the countdown, the puzzles, the Sprint and the Final Round. A MOD can watch and
// end it if something goes wrong. Puzzle text and answers are never shown here
// (use "Watch as spectator" on the MOD dashboard to watch it live).

type SessionRow = {
  id: string;
  status: RebusSessionStatus;
  mode: "chill" | "hard";
  game_mode: RebusGameMode;
  current_puzzle_index: number;
  end_reason: string | null;
};

type RosterRow = { user_id: string; ready: boolean; abandoned_at: string | null; team_id: string | null; profiles: { username: string; avatar_url: string | null } | null };

const STATUS_LABELS: Record<string, string> = {
  lobby: "Waiting in the lobby",
  starting: "Everyone is ready — starting",
  live: "Playing a puzzle",
  reveal: "Showing the answer",
  round_ended: "Rounds 1-3 are done",
  sprint_setup: "Sprint — getting ready",
  sprint_p1: "Sprint — first player",
  sprint_p2: "Sprint — second player",
  sprint_done: "Sprint is done",
  final_live: "Final Round",
  final_reveal: "Final Round — showing the answer",
  ended: "Ended",
};

export default function HostRebusSessionPage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();

  const [session, setSession] = useState<SessionRow | null>(null);
  const [roster, setRoster] = useState<RosterRow[]>([]);
  const [leaderboard, setLeaderboard] = useState<RebusLeaderboardEntry[]>([]);
  const [teamLeaderboard, setTeamLeaderboard] = useState<RebusTeamLeaderboardEntry[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  async function loadSession() {
    const { data } = await supabase
      .from("rebus_sessions")
      .select("id, status, mode, game_mode, current_puzzle_index, end_reason")
      .eq("id", sessionId)
      .single();
    setSession((data as SessionRow) ?? null);
  }

  async function loadRoster() {
    const { data } = await supabase
      .from("rebus_participants")
      .select("user_id, ready, abandoned_at, team_id, profiles(username, avatar_url)")
      .eq("session_id", sessionId)
      .order("joined_at");
    setRoster((data as unknown as RosterRow[]) ?? []);
  }

  async function loadStandings() {
    const { data } = await supabase.functions.invoke("get-rebus-state", { body: { session_id: sessionId, spectator: true } });
    if (!data || data.error) return;
    setLeaderboard(data.leaderboard ?? []);
    setTeamLeaderboard(data.team_leaderboard ?? null);
  }

  useEffect(() => {
    (async () => {
      await Promise.all([loadSession(), loadRoster(), loadStandings()]);
      setLoading(false);
    })();
    const channel = supabase
      .channel(`rebus-host-watch-${sessionId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "rebus_sessions", filter: `id=eq.${sessionId}` }, () => {
        loadSession();
        loadStandings();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "rebus_participants", filter: `session_id=eq.${sessionId}` }, () => loadRoster())
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  async function handleEndSession() {
    if (!confirm("End this game for everyone? Players earn nothing from a game ended this way.")) return;
    setBusy(true);
    const { error } = await invokeFunction("rebus-host", { action: "end_session", session_id: sessionId });
    setBusy(false);
    if (error) alert(error);
    loadSession();
    loadStandings();
  }

  if (loading || !session) {
    return (
      <div className="center-screen">
        <div className="spinner" />
      </div>
    );
  }

  const isTeamMode = session.game_mode === "team";

  return (
    <div className="app-shell">
      <AppHeader />
      <div className="container container--narrow">
        <div className="row-between">
          <h1>
            <PixelIcon name="game-type-what-you-see" size={32} className="px-inline" />
            Type What You See — MOD controls
          </h1>
          {session.status !== "ended" && (
            <button className="btn btn-danger btn-sm" disabled={busy} onClick={handleEndSession}>
              End game now
            </button>
          )}
        </div>

        <p className="hint">
          {STATUS_LABELS[session.status] ?? session.status} · {isTeamMode ? "Teams" : "Solo"} · {session.mode === "hard" ? "Hard" : "Chill"}
          {(session.status === "live" || session.status === "reveal") && ` · Puzzle ${session.current_puzzle_index + 1}`}
        </p>

        <div className="card">
          {session.status === "ended" ? (
            <p style={{ margin: 0 }}>This game has ended{session.end_reason ? ` (${session.end_reason})` : ""}.</p>
          ) : (
            <p className="hint" style={{ margin: 0 }}>
              The server runs this game. The only thing to do here is end it if something goes wrong. To watch it live, use "Watch as spectator" on the MOD dashboard.
            </p>
          )}
        </div>

        <div className="card" style={{ marginTop: "16px" }}>
          <h3 style={{ marginTop: 0 }}>Players</h3>
          {roster.length === 0 ? (
            <p className="hint" style={{ margin: 0 }}>No one has joined yet.</p>
          ) : (
            <div className="stack">
              {roster.map((p) => (
                <div key={p.user_id} className="row-between">
                  <span>{p.profiles?.username ?? "Unknown"}</span>
                  <span className="text-muted" style={{ fontSize: "0.85rem" }}>
                    {p.abandoned_at ? "left the game" : session.status === "lobby" || session.status === "starting" ? (p.ready ? "ready" : "not ready") : "playing"}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {leaderboard.length > 0 && session.status !== "lobby" && session.status !== "starting" && (
          <div className="card" style={{ marginTop: "16px" }}>
            <h3 style={{ marginTop: 0 }}>Standings</h3>
            {isTeamMode && teamLeaderboard && <RebusTeamLeaderboard entries={teamLeaderboard} />}
            <div style={{ marginTop: isTeamMode ? "16px" : 0 }}>
              <Leaderboard entries={leaderboard} />
            </div>
          </div>
        )}

        {session.status === "ended" && (
          <button className="btn btn-secondary" style={{ marginTop: "16px" }} onClick={() => navigate("/games")}>
            Back to games
          </button>
        )}
      </div>
    </div>
  );
}

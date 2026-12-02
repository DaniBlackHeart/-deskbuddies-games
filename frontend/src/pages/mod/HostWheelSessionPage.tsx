import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import AppHeader from "../../components/AppHeader";
import PixelIcon from "../../components/PixelIcon";
import WheelScoreboard from "../../components/WheelScoreboard";
import WheelTeamScoreboard from "../../components/WheelTeamScoreboard";
import { supabase, invokeFunction } from "../../lib/supabaseClient";
import type { WheelGameMode, WheelParticipant, WheelSessionStatus, WheelTeam } from "../../types";

// MOD view of a Wheel of Fortune game. Nobody hosts it any more: the server runs
// the countdown, the rounds, the tiebreaker and the Bonus Round. A MOD can watch
// and end it if something goes wrong. Everything shown here is public game state
// (the phrases themselves never leave the server), so the plain tables are read.

type SessionRow = {
  id: string;
  status: WheelSessionStatus;
  game_mode: WheelGameMode;
  current_round_index: number;
  winner_user_id: string | null;
  winner_team_id: string | null;
  end_reason: string | null;
};

const STATUS_LABELS: Record<string, string> = {
  lobby: "Waiting in the lobby",
  starting: "Everyone is ready — starting",
  live: "Playing the main rounds",
  tiebreaker: "Do-or-Die tiebreaker",
  bonus_category_choice: "Bonus Round — choosing a category",
  bonus_letter_choice: "Bonus Round — choosing letters",
  bonus_solving: "Bonus Round — solving",
  ended: "Ended",
};

export default function HostWheelSessionPage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();

  const [session, setSession] = useState<SessionRow | null>(null);
  const [roster, setRoster] = useState<WheelParticipant[]>([]);
  const [teams, setTeams] = useState<WheelTeam[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  async function loadSession() {
    const { data } = await supabase
      .from("wheel_sessions")
      .select("id, status, game_mode, current_round_index, winner_user_id, winner_team_id, end_reason")
      .eq("id", sessionId)
      .single();
    setSession((data as SessionRow) ?? null);
  }

  async function loadRoster() {
    const { data } = await supabase
      .from("wheel_participants")
      .select("user_id, seat_order, total_points, team_id, line_position, ready, abandoned_at, profiles(username, avatar_url)")
      .eq("session_id", sessionId)
      .order("seat_order");
    const rows = (data as unknown as WheelParticipant[]) ?? [];
    setRoster(rows);
    const { data: teamRows } = await supabase.from("wheel_teams").select("*").eq("session_id", sessionId).order("seat_order");
    setTeams(
      (teamRows ?? []).map((t) => ({
        id: t.id,
        name: t.name,
        seat_order: t.seat_order,
        current_rep_index: t.current_rep_index,
        total_points: t.total_points,
        members: rows
          .filter((p) => p.team_id === t.id)
          .sort((a, b) => (a.line_position ?? 0) - (b.line_position ?? 0))
          .map((p) => ({ user_id: p.user_id, line_position: p.line_position ?? 0, abandoned_at: p.abandoned_at, profiles: p.profiles })),
      }))
    );
  }

  useEffect(() => {
    (async () => {
      await Promise.all([loadSession(), loadRoster()]);
      setLoading(false);
    })();
    const channel = supabase
      .channel(`wheel-host-watch-${sessionId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "wheel_sessions", filter: `id=eq.${sessionId}` }, () => loadSession())
      .on("postgres_changes", { event: "*", schema: "public", table: "wheel_participants", filter: `session_id=eq.${sessionId}` }, () => loadRoster())
      .on("postgres_changes", { event: "*", schema: "public", table: "wheel_teams", filter: `session_id=eq.${sessionId}` }, () => loadRoster())
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  async function handleEndSession() {
    if (!confirm("End this game for everyone? Players earn nothing from a game ended this way.")) return;
    setBusy(true);
    const { error } = await invokeFunction("wheel-host", { action: "end_session", session_id: sessionId });
    setBusy(false);
    if (error) alert(error);
    loadSession();
  }

  if (loading || !session) {
    return (
      <div className="center-screen">
        <div className="spinner" />
      </div>
    );
  }

  const isTeamMode = session.game_mode === "team";
  const nameOf = (userId: string | null) => roster.find((p) => p.user_id === userId)?.profiles?.username ?? "Someone";

  return (
    <div className="app-shell">
      <AppHeader />
      <div className="container container--narrow">
        <div className="row-between">
          <h1>
            <PixelIcon name="game-wheel-of-fortune" size={32} className="px-inline" />
            Wheel of Fortune — MOD controls
          </h1>
          {session.status !== "ended" && (
            <button className="btn btn-danger btn-sm" disabled={busy} onClick={handleEndSession}>
              End game now
            </button>
          )}
        </div>

        <p className="hint">
          {STATUS_LABELS[session.status] ?? session.status} · {isTeamMode ? "Teams" : "Solo"}
          {(session.status === "live" || session.status === "tiebreaker") && ` · Round ${session.current_round_index + 1}`}
        </p>

        <div className="card">
          {session.status === "ended" ? (
            <p style={{ margin: 0 }}>
              This game has ended{session.end_reason ? ` (${session.end_reason})` : ""}.
              {session.winner_user_id && ` Bonus Round player: ${nameOf(session.winner_user_id)}.`}
            </p>
          ) : (
            <p className="hint" style={{ margin: 0 }}>
              The server runs this game. The only thing to do here is end it if something goes wrong. To watch it live, use "Watch as spectator" on the MOD dashboard.
            </p>
          )}
        </div>

        <div style={{ marginTop: "16px" }}>
          {roster.length === 0 ? (
            <p className="hint">No one has joined yet.</p>
          ) : isTeamMode ? (
            <WheelTeamScoreboard teams={teams} />
          ) : (
            <WheelScoreboard roster={roster} />
          )}
        </div>

        {session.status === "ended" && (
          <button className="btn btn-secondary" style={{ marginTop: "16px" }} onClick={() => navigate("/games")}>
            Back to games
          </button>
        )}
      </div>
    </div>
  );
}

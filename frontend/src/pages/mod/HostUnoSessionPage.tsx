import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import AppHeader from "../../components/AppHeader";
import BackToModDashboardLink from "../../components/BackToModDashboardLink";
import UnoCardView from "../../components/UnoCardView";
import { supabase, invokeFunction } from "../../lib/supabaseClient";
import type { UnoCard, UnoParticipant, UnoSessionPublic } from "../../types";
import PixelIcon from "../../components/PixelIcon";

// MOD view of a UNO game. Nobody hosts UNO any more: the server deals, keeps
// time and ends the game. This page lets a MOD watch the table and, if needed,
// end the game for everyone. It reads the same public state as every player
// (never anyone's hand or the draw pile).
type SessionRow = Omit<UnoSessionPublic, "draw_pile_count">;

const STATUS_LABELS: Record<string, string> = {
  lobby: "Waiting in the lobby",
  starting: "Everyone is ready — starting",
  live: "Live",
  ended: "Ended",
};

export default function HostUnoSessionPage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();

  const [session, setSession] = useState<SessionRow | null>(null);
  const [roster, setRoster] = useState<UnoParticipant[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  async function loadSession() {
    const { data } = await supabase.from("uno_sessions").select("*").eq("id", sessionId).single();
    setSession(data);
  }

  async function loadRoster() {
    const { data } = await supabase
      .from("uno_participants")
      .select("user_id, seat_order, hand_count, has_called_uno, finished_at, finish_rank, ready, abandoned_at, profiles(username, avatar_url)")
      .eq("session_id", sessionId)
      .order("seat_order");
    setRoster((data as unknown as UnoParticipant[]) ?? []);
  }

  useEffect(() => {
    (async () => {
      await Promise.all([loadSession(), loadRoster()]);
      setLoading(false);
    })();

    const channel = supabase
      .channel(`uno-mod-watch-${sessionId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "uno_sessions", filter: `id=eq.${sessionId}` }, () => loadSession())
      .on("postgres_changes", { event: "*", schema: "public", table: "uno_participants", filter: `session_id=eq.${sessionId}` }, () => loadRoster())
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  function usernameFor(userId: string | null): string {
    if (!userId) return "";
    return roster.find((p) => p.user_id === userId)?.profiles?.username ?? "Someone";
  }

  async function handleEndSession() {
    if (!confirm("End this game for everyone? Players earn nothing from a game ended this way.")) return;
    setBusy(true);
    const { error } = await invokeFunction("uno-host", { action: "end_session", session_id: sessionId });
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

  return (
    <div className="app-shell">
      <AppHeader />
      <div className="container">
        <BackToModDashboardLink />
        <div className="row-between">
          <h1><PixelIcon name="game-uno" size={32} className="px-inline" />UNO — MOD controls</h1>
          {session.status !== "ended" && (
            <button className="btn btn-danger btn-sm" disabled={busy} onClick={handleEndSession}>
              End game now
            </button>
          )}
        </div>

        {session.status !== "ended" && <p className="hint">{STATUS_LABELS[session.status] ?? session.status}</p>}

        <div className="card">
          {session.status === "live" && (
            <>
              <div className="row-between">
                <span className={`uno-direction ${session.direction === -1 ? "uno-direction--reversed" : ""}`}>➜</span>
                <span className="badge badge-neutral">{usernameFor(session.current_turn_user_id)}'s turn</span>
                {session.current_color && <span className="badge badge-neutral" style={{ textTransform: "capitalize" }}>{session.current_color}</span>}
              </div>
              {session.discard_top && (
                <div className="text-center" style={{ margin: "16px 0" }}>
                  <UnoCardView card={session.discard_top as UnoCard} size="lg" />
                </div>
              )}
            </>
          )}
          <div className="uno-roster">
            {roster.map((p) => (
              <div
                key={p.user_id}
                className={`uno-roster__seat ${p.user_id === session.current_turn_user_id ? "uno-roster__seat--active" : ""} ${p.finished_at || p.abandoned_at ? "uno-roster__seat--finished" : ""}`}
              >
                <span>{p.profiles?.username}</span>
                <span className="hint">
                  {p.abandoned_at
                    ? "left the game"
                    : session.status === "lobby" || session.status === "starting"
                      ? p.ready ? "ready" : "not ready"
                      : `${p.hand_count} card${p.hand_count === 1 ? "" : "s"}`}
                </span>
              </div>
            ))}
          </div>
          <p className="hint text-center" style={{ marginTop: "12px" }}>
            The server runs this game. The only thing to do here is end it if something goes wrong.
          </p>
        </div>

        {session.status === "ended" && (
          <div className="card text-center" style={{ marginTop: "12px" }}>
            <h2>Game ended</h2>
            <button className="btn btn-secondary" style={{ marginTop: "12px" }} onClick={() => navigate("/mod")}>
              Back to MOD dashboard
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

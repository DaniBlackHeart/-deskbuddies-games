import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import AppHeader from "../../components/AppHeader";
import PixelIcon from "../../components/PixelIcon";
import { supabase, invokeFunction } from "../../lib/supabaseClient";
import { useAuth } from "../../contexts/AuthContext";
import type { TriviaSession } from "../../types";

// Trivia Night has no host any more: the server runs every game. This page is
// what a MOD gets for a running game: its state, who is in it, and one button
// to end it if it is stuck or has to be stopped. (The route keeps its old
// /mod/host/:sessionId address so the existing code splitting and links still work.)

type Seat = { user_id: string; ready: boolean; abandoned_at: string | null; profiles: { username: string } | null };

export default function HostSessionPage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const { profile } = useAuth();
  const [session, setSession] = useState<TriviaSession | null | undefined>(undefined);
  const [seats, setSeats] = useState<Seat[]>([]);
  const [total, setTotal] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    const { data } = await supabase.from("trivia_sessions").select("*").eq("id", sessionId).maybeSingle();
    setSession((data as TriviaSession | null) ?? null);
    const { data: rows } = await supabase
      .from("session_participants")
      .select("user_id, ready, abandoned_at, profiles(username)")
      .eq("session_id", sessionId)
      .order("joined_at", { ascending: true });
    setSeats((rows as unknown as Seat[]) ?? []);
    const { count } = await supabase
      .from("trivia_session_questions")
      .select("id", { count: "exact", head: true })
      .eq("session_id", sessionId);
    setTotal(count ?? 0);
  }

  useEffect(() => {
    load();
    const channel = supabase
      .channel(`trivia-mod-view-${sessionId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "trivia_sessions", filter: `id=eq.${sessionId}` }, () => load())
      .on("postgres_changes", { event: "*", schema: "public", table: "session_participants", filter: `session_id=eq.${sessionId}` }, () => load())
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  async function endGame() {
    if (!window.confirm("End this game now? Everyone playing is sent to the final results.")) return;
    setBusy(true);
    setError(null);
    const { error: err } = await invokeFunction("trivia-host", { action: "end_session", session_id: sessionId });
    setBusy(false);
    if (err) {
      setError(err);
      return;
    }
    load();
  }

  const active = seats.filter((s) => !s.abandoned_at);
  const left = seats.filter((s) => s.abandoned_at);

  return (
    <div className="app-shell">
      <AppHeader />
      <div className="container container--narrow">
        <Link to="/mod" className="page-back">
          <span aria-hidden="true">‹</span> Back to MOD Dashboard
        </Link>
        <div className="card">
          <div className="row" style={{ gap: "12px", alignItems: "center" }}>
            <PixelIcon name="game-trivia" size={48} />
            <div>
              <h1 style={{ margin: 0 }}>Trivia Night game</h1>
              <p className="text-muted" style={{ margin: 0 }}>Run by the server. Nobody hosts it.</p>
            </div>
          </div>

          {!profile?.is_mod && <p className="error-text">Only MODs can open this page.</p>}

          {profile?.is_mod && session === undefined && <div className="spinner" />}
          {profile?.is_mod && session === null && <p className="text-muted">That game wasn't found.</p>}

          {profile?.is_mod && session && (
            <div className="stack" style={{ marginTop: "12px" }}>
              <div className="row" style={{ gap: "8px", flexWrap: "wrap" }}>
                <span className={"badge " + (session.status === "ended" ? "badge-neutral" : "badge-live")}>{session.status}</span>
                <span className="badge badge-neutral">{session.mode === "hard" ? "🔥 Hard" : "😌 Chill"}</span>
                {session.status !== "lobby" && session.status !== "starting" && total > 0 && (
                  <span className="badge badge-neutral">
                    Question {Math.max(0, session.current_question_index + 1)} / {total}
                  </span>
                )}
              </div>

              <div>
                <h3 style={{ margin: "0 0 4px" }}>Players ({active.length})</h3>
                {active.length === 0 ? (
                  <p className="text-muted" style={{ margin: 0 }}>Nobody is seated.</p>
                ) : (
                  <p style={{ margin: 0 }}>{active.map((s) => s.profiles?.username ?? "Unknown").join(", ")}</p>
                )}
                {left.length > 0 && (
                  <p className="text-muted t-body-sm" style={{ margin: "4px 0 0" }}>
                    Left the game: {left.map((s) => s.profiles?.username ?? "Unknown").join(", ")}
                  </p>
                )}
              </div>

              <div className="row" style={{ gap: "8px", flexWrap: "wrap" }}>
                {session.status !== "ended" && (
                  <Link to={`/mod/spectate/${session.id}`} className="btn btn-secondary btn-sm">
                    👀 Watch as spectator
                  </Link>
                )}
                {session.status !== "ended" && (
                  <button className="btn btn-primary btn-sm" disabled={busy} onClick={endGame}>
                    End game now
                  </button>
                )}
                {session.status === "ended" && (
                  <button className="btn btn-secondary btn-sm" onClick={() => navigate("/mod")}>
                    Back to MOD Dashboard
                  </button>
                )}
              </div>
              {error && <p className="error-text">{error}</p>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

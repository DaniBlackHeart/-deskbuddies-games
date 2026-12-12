import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import AppHeader from "../../components/AppHeader";
import TeamScoreboard from "../../components/TeamScoreboard";
import Timer from "../../components/Timer";
import { supabase, invokeFunction } from "../../lib/supabaseClient";
import type { FeudAnswer, FeudFastMoneyQuestion, FeudParticipant, FeudRoundQuestion, FeudSession, Team } from "../../types";
import BuddySprite from "../../components/BuddySprite";
import GameRail, { type RailPlayer } from "../../components/GameRail";

type RoundRow = {
  id: string;
  round_index: number;
  status: string;
  pair_index: number;
  face_off_active_a_user_id: string | null;
  face_off_active_b_user_id: string | null;
  face_off_buzz_user_id: string | null;
  face_off_singleton_user_id: string | null;
  controlling_team: Team | null;
  opposing_team: Team | null;
  current_turn_user_id: string | null;
  strikes: number;
  revealed_indices: number[];
  points_pot: number;
  reveal_count: number;
  outcome: string | null;
  awarded_to_team: Team | null;
};

type RevealedFm = {
  question_index: number;
  prompt: string;
  player1_answer: string | null;
  player1_points: number;
  player2_answer: string | null;
  player2_points: number;
  round_points: number;
};

const STATUS_LABELS: Record<string, string> = {
  lobby: "Not started yet",
  live: "Live",
  main_ended: "Main game over — set up Fast Money below",
  tiebreaker: "Tiebreaker round!",
  fastmoney_setup: "Fast Money — ready to start",
  fastmoney_p1: "Fast Money — Player 1 answering",
  fastmoney_p2: "Fast Money — Player 2 answering",
  fastmoney_reveal: "Fast Money — revealing answers",
};

export default function HostFeudSessionPage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();

  const [session, setSession] = useState<FeudSession | null>(null);
  const [rosterA, setRosterA] = useState<FeudParticipant[]>([]);
  const [rosterB, setRosterB] = useState<FeudParticipant[]>([]);
  const [round, setRound] = useState<RoundRow | null>(null);
  const [roundQuestion, setRoundQuestion] = useState<FeudRoundQuestion | null>(null);
  const [fmQuestions, setFmQuestions] = useState<FeudFastMoneyQuestion[]>([]);
  const [totalRoundQuestions, setTotalRoundQuestions] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [fmTeamChoice, setFmTeamChoice] = useState<Team>("A");
  const [fmPlayer1, setFmPlayer1] = useState("");
  const [fmPlayer2, setFmPlayer2] = useState("");
  const [revealedFm, setRevealedFm] = useState<Record<number, RevealedFm>>({});

  async function loadSession() {
    const { data } = await supabase.from("feud_sessions").select("*").eq("id", sessionId).single();
    setSession(data);
    return data as FeudSession | null;
  }

  async function loadRosters() {
    const [{ data: a }, { data: b }] = await Promise.all([
      supabase.from("feud_participants").select("user_id, line_position, profiles(username, avatar_url)").eq("session_id", sessionId).eq("team", "A").order("line_position"),
      supabase.from("feud_participants").select("user_id, line_position, profiles(username, avatar_url)").eq("session_id", sessionId).eq("team", "B").order("line_position"),
    ]);
    setRosterA((a as unknown as FeudParticipant[]) ?? []);
    setRosterB((b as unknown as FeudParticipant[]) ?? []);
  }

  async function loadRound(currentSession: FeudSession | null) {
    if (!currentSession || currentSession.current_round_index < 0) {
      setRound(null);
      setRoundQuestion(null);
      return;
    }
    const { data: roundRow } = await supabase
      .from("feud_rounds")
      .select("*")
      .eq("session_id", sessionId)
      .eq("round_index", currentSession.current_round_index)
      .maybeSingle();
    setRound(roundRow);

    if (roundRow) {
      const { data: rq } = await supabase
        .from("feud_round_questions")
        .select("*")
        .eq("feud_set_id", currentSession.feud_set_id)
        .eq("order_index", roundRow.round_index)
        .single();
      setRoundQuestion(rq);
    }
  }

  async function loadFmQuestions(currentSession: FeudSession | null) {
    if (!currentSession) return;
    const { data } = await supabase.from("feud_fastmoney_questions").select("*").eq("feud_set_id", currentSession.feud_set_id).order("order_index");
    setFmQuestions(data ?? []);
  }

  // Needed to tell "no round in progress because none has started yet" apart
  // from "no round in progress because the set is out of rounds" — the host
  // controls show a different next action for each (see renderLive).
  async function loadRoundQuestionCount(currentSession: FeudSession | null) {
    if (!currentSession) return;
    const { count } = await supabase
      .from("feud_round_questions")
      .select("id", { count: "exact", head: true })
      .eq("feud_set_id", currentSession.feud_set_id)
      .eq("is_tiebreaker", false);
    setTotalRoundQuestions(count ?? null);
  }

  async function loadAll() {
    setLoading(true);
    const s = await loadSession();
    await Promise.all([loadRosters(), loadRound(s), loadFmQuestions(s), loadRoundQuestionCount(s)]);
    setLoading(false);
  }

  useEffect(() => {
    loadAll();

    const channel = supabase
      .channel(`feud-host-watch-${sessionId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "feud_sessions", filter: `id=eq.${sessionId}` }, async () => {
        const s = await loadSession();
        loadRound(s);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "feud_participants", filter: `session_id=eq.${sessionId}` }, () => loadRosters())
      .on("postgres_changes", { event: "*", schema: "public", table: "feud_rounds", filter: `session_id=eq.${sessionId}` }, async () => {
        const s = session ?? (await loadSession());
        loadRound(s);
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  function usernameFor(userId: string | null): string {
    if (!userId) return "";
    return [...rosterA, ...rosterB].find((p) => p.user_id === userId)?.profiles?.username ?? "Someone";
  }

  async function callHost(action: string, extra: Record<string, unknown> = {}) {
    setBusy(true);
    const { data, error } = await invokeFunction("feud-host", { action, session_id: sessionId, ...extra });
    setBusy(false);
    if (error) {
      alert(error);
      return null;
    }
    return data;
  }

  async function moveLine(team: Team, userId: string, direction: -1 | 1) {
    const roster = team === "A" ? rosterA : rosterB;
    const ids = roster.map((p) => p.user_id);
    const idx = ids.indexOf(userId);
    const swapWith = idx + direction;
    if (swapWith < 0 || swapWith >= ids.length) return;
    [ids[idx], ids[swapWith]] = [ids[swapWith], ids[idx]];
    await callHost("set_line_order", { team, ordered_user_ids: ids });
  }

  async function handleEndSession() {
    const message =
      session?.status === "lobby" ? "Cancel this session before it starts?" : "End the session for everyone?";
    if (!confirm(message)) return;
    await callHost("end_session");
    loadSession();
  }

  if (loading || !session) {
    return (
      <div className="center-screen">
        <div className="spinner" />
      </div>
    );
  }

  const railPlayers: RailPlayer[] = [
    ...rosterA.map((p) => ({ id: p.user_id, name: p.profiles?.username ?? "Player", avatar: p.profiles?.avatar_url ?? null, status: session.team_a_name, tone: "turn" as const })),
    ...rosterB.map((p) => ({ id: p.user_id, name: p.profiles?.username ?? "Player", avatar: p.profiles?.avatar_url ?? null, status: session.team_b_name, tone: "muted" as const })),
  ];
  const hostLine =
    session.status === "lobby"
      ? rosterA.length === 0 || rosterB.length === 0
        ? "Waiting for players on both teams. Start when everyone is set!"
        : "Teams look ready. Start the game when you are!"
      : session.status === "ended"
        ? "That's a wrap. Thanks for hosting!"
        : STATUS_LABELS[session.status] ?? session.status;

  return (
    <div className="app-shell">
      <AppHeader />
      <div className="container">
        <div className="ur-grid">
          <div className="ur-main">
            <section className="ul-card" aria-labelledby="hf-title">
              <div className="ul-head">
                <div className="ul-head__text">
                  <h1 className="t-h1" id="hf-title" style={{ margin: 0 }}>Family Feud</h1>
                  <p className="text-muted t-subtitle" style={{ margin: 0 }}>
                    Hosting · Code {session.join_code} · 4+ players · best with 6 to 12
                  </p>
                </div>
                <div className="tq-host">
                  <BuddySprite id="foundie" found size={64} />
                  <p className="tq-host__bubble" role="status" style={{ margin: 0 }}>{hostLine}</p>
                </div>
              </div>

              {session.status === "lobby" && renderLobby()}
              {session.status === "ended" && renderEnded()}
            </section>

            {session.status !== "lobby" && session.status !== "ended" && (
              <>
                <TeamScoreboard
                  teamAName={session.team_a_name}
                  teamBName={session.team_b_name}
                  teamAScore={session.team_a_score}
                  teamBScore={session.team_b_score}
                  highlightTeam={round?.controlling_team ?? null}
                />
                <div className="up-bar">
                  <span className="up-chip">{STATUS_LABELS[session.status] ?? session.status}</span>
                  <button className="btn btn-ghost btn-sm" disabled={busy} onClick={handleEndSession}>
                    End session
                  </button>
                </div>
              </>
            )}

            {(session.status === "live" || session.status === "tiebreaker") && renderLive()}
            {session.status === "main_ended" && renderMainEnded()}
            {(session.status === "fastmoney_setup" || session.status === "fastmoney_p1" || session.status === "fastmoney_p2") && renderFastMoneyControl()}
            {session.status === "fastmoney_reveal" && renderFastMoneyReveal()}

            <section className="ul-card" aria-labelledby="hf-how">
              <h2 className="t-h2" id="hf-how" style={{ margin: 0 }}>How Family Feud works here</h2>
              <ol className="ul-steps">
                <li className="ul-step"><span className="ul-step__n" aria-hidden="true">1</span><span>Each round starts with a face-off: buzz in and answer.</span></li>
                <li className="ul-step"><span className="ul-step__n" aria-hidden="true">2</span><span>The winning team plays the board, one teammate at a time.</span></li>
                <li className="ul-step"><span className="ul-step__n" aria-hidden="true">3</span><span>Three strikes and the other team can steal with one answer.</span></li>
                <li className="ul-step"><span className="ul-step__n" aria-hidden="true">4</span><span>The leading team plays Fast Money: 5 questions, 200 points to win.</span></li>
              </ol>
            </section>
          </div>
          <GameRail game="feud" players={railPlayers} sessionId={session.id} canReport={false} />
        </div>
      </div>
    </div>
  );

  function renderRoster(team: Team) {
    const roster = team === "A" ? rosterA : rosterB;
    return (
      <div className="fl-team">
        <h3 className="fl-team__name">{team === "A" ? session!.team_a_name : session!.team_b_name}</h3>
        {roster.length === 0 && <p className="text-muted t-body-sm" style={{ margin: 0 }}>No one yet</p>}
        <ul className="fl-team__list">
          {roster.map((p, i) => (
            <li key={p.user_id} className="fl-team__row">
              <span style={{ flex: 1 }}>{i + 1}. {p.profiles?.username}</span>
              <button className="btn btn-ghost btn-sm" aria-label={`Move ${p.profiles?.username} up`} disabled={i === 0} onClick={() => moveLine(team, p.user_id, -1)}>↑</button>
              <button className="btn btn-ghost btn-sm" aria-label={`Move ${p.profiles?.username} down`} disabled={i === roster.length - 1} onClick={() => moveLine(team, p.user_id, 1)}>↓</button>
              <button className="btn btn-ghost btn-sm" aria-label={`Remove ${p.profiles?.username}`} onClick={() => callHost("remove_player", { user_id: p.user_id })}>✕</button>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  function renderLobby() {
    return (
      <>
        <div className="fl-teams">
          {renderRoster("A")}
          {renderRoster("B")}
        </div>
        <p className="text-muted t-body-sm" style={{ margin: 0 }}>
          Players join from the Family Feud lobby and pick a team. Reorder with ↑↓ to set who faces off first.
        </p>
        <div className="ul-actions">
          <button className="btn btn-primary" disabled={rosterA.length === 0 || rosterB.length === 0 || busy} onClick={() => callHost("start_game")}>
            ▶ Start game
          </button>
          <button className="btn btn-ghost btn-sm" disabled={busy} onClick={handleEndSession}>Cancel game</button>
        </div>
      </>
    );
  }

  function renderLive() {
    const isTiebreaker = session!.status === "tiebreaker";
    const roundInProgress = round && round.status !== "complete";
    // null totalRoundQuestions just means the count hasn't loaded yet — default
    // to "assume more rounds" so we don't flash the wrong button on load.
    const hasMoreRounds = totalRoundQuestions === null || session!.current_round_index + 1 < totalRoundQuestions;
    const mainGameJustFinished = !isTiebreaker && !roundInProgress && round !== null && !hasMoreRounds;
    // A tiebreaker round always exists the moment status flips to
    // "tiebreaker" (start_tiebreaker_round creates it in the same
    // transaction), so there's never a "start it" step here — only a
    // "wrap it up" one once it completes.
    const tiebreakerJustFinished = isTiebreaker && !roundInProgress && round !== null;

    return (
      <div className="card">
        {isTiebreaker && <span className="badge badge-neutral" style={{ marginBottom: "12px" }}>⚡ Tiebreaker round</span>}

        {!isTiebreaker && !roundInProgress && !mainGameJustFinished && (
          <div className="text-center">
            <button className="btn btn-primary" disabled={busy} onClick={async () => {
              const result = await callHost("start_round");
              if (result?.done) alert(result.message);
            }}>
              ▶ Start round {session!.current_round_index + 2 <= 0 ? 1 : session!.current_round_index + 2}
            </button>
          </div>
        )}

        {round && roundQuestion && (
          <div style={{ marginTop: roundInProgress ? 0 : "20px" }}>
            <p className="hint text-center">Round {round.round_index + 1} · {round.status}</p>
            <h3 className="text-center">{roundQuestion.prompt}</h3>

            {/* Full answer key — host always sees everything */}
            <div className="stack" style={{ margin: "12px 0" }}>
              {(roundQuestion.answers as FeudAnswer[]).map((a, i) => (
                <div
                  key={i}
                  className="row-between card card--tight"
                  style={{
                    opacity: round.revealed_indices.includes(i) ? 1 : 0.55,
                    background: round.revealed_indices.includes(i) ? "var(--color-primary-soft)" : undefined,
                  }}
                >
                  <span>{round.revealed_indices.includes(i) ? "✅" : "⬜"} {a.text}</span>
                  <strong>{a.points}</strong>
                </div>
              ))}
            </div>

            {round.status === "faceoff" && (
              <p className="text-center hint">
                {usernameFor(round.face_off_active_a_user_id)} vs {usernameFor(round.face_off_active_b_user_id)}
                {round.face_off_buzz_user_id && ` — ${usernameFor(round.face_off_singleton_user_id ?? round.face_off_buzz_user_id)} is answering`}
              </p>
            )}

            {round.status === "board" && (
              <div className="feud-strikes">
                {[0, 1, 2].map((i) => (
                  <div key={i} className={`feud-strike ${i < round.strikes ? "feud-strike--hit" : ""}`}>
                    {i < round.strikes ? "✕" : ""}
                  </div>
                ))}
              </div>
            )}

            {round.status === "lost_reveal" && (
              <div className="text-center">
                <button className="btn btn-secondary" disabled={busy} onClick={() => callHost("reveal_next_lost_answer")}>
                  Reveal next answer ({round.reveal_count}/{(roundQuestion.answers as FeudAnswer[]).length})
                </button>
              </div>
            )}

            {round.status === "complete" && (
              <p className="text-center" style={{ fontWeight: 700 }}>
                {round.outcome === "cleared" && "🎉 Board cleared!"}
                {round.outcome === "stolen" && "🕵️ Stolen!"}
                {round.outcome === "defended" && "🛡️ Defended!"}
                {round.outcome === "lost_no_control" && "No points awarded."}
              </p>
            )}
          </div>
        )}

        {mainGameJustFinished && (
          <div className="card text-center" style={{ marginTop: "20px" }}>
            <p style={{ fontWeight: 700, marginTop: 0 }}>🏁 That was the last round!</p>
            <button className="btn btn-primary btn-block" disabled={busy} onClick={() => callHost("end_main_game")}>
              Proceed to the Fast Money round →
            </button>
          </div>
        )}

        {tiebreakerJustFinished && (
          <div className="card text-center" style={{ marginTop: "20px" }}>
            <p style={{ fontWeight: 700, marginTop: 0 }}>⚡ Tiebreaker round over!</p>
            <button className="btn btn-primary btn-block" disabled={busy} onClick={() => callHost("end_main_game")}>
              See the result →
            </button>
          </div>
        )}

        {!mainGameJustFinished && !tiebreakerJustFinished && (
          <button className="btn btn-ghost btn-block" style={{ marginTop: "20px" }} disabled={busy} onClick={() => {
            const message = isTiebreaker ? "End the tiebreaker round early?" : "End the main game early and move to Fast Money setup?";
            if (confirm(message)) callHost("end_main_game");
          }}>
            {isTiebreaker ? "End tiebreaker early →" : "End main game early →"}
          </button>
        )}
      </div>
    );
  }

  function renderMainEnded() {
    // Fast Money is only for the team that actually won the main game — a
    // tie is the one case where the host genuinely has to pick.
    const winningTeam: Team | null =
      session!.team_a_score === session!.team_b_score ? null : session!.team_a_score > session!.team_b_score ? "A" : "B";
    const effectiveTeam: Team = winningTeam ?? fmTeamChoice;
    const roster = effectiveTeam === "A" ? rosterA : rosterB;

    return (
      <div className="card">
        <h3>Pick your Fast Money team</h3>

        {winningTeam ? (
          <p className="text-muted">
            <strong>{effectiveTeam === "A" ? session!.team_a_name : session!.team_b_name}</strong> won the main game (
            {session!.team_a_score}–{session!.team_b_score}) and plays Fast Money.
          </p>
        ) : (
          <>
            <p className="text-muted">
              It's a tie ({session!.team_a_score}–{session!.team_b_score}).
            </p>
            <button
              className="btn btn-primary btn-block"
              disabled={busy}
              onClick={() => callHost("start_tiebreaker_round")}
            >
              ⚡ Start tiebreaker round
            </button>
            <p className="hint text-center" style={{ margin: "10px 0" }}>
              No tiebreaker round in this set? Pick a team for Fast Money manually instead:
            </p>
            <div className="row">
              <button className={`btn btn-sm ${fmTeamChoice === "A" ? "btn-primary" : "btn-secondary"}`} onClick={() => setFmTeamChoice("A")}>
                {session!.team_a_name} ({session!.team_a_score})
              </button>
              <button className={`btn btn-sm ${fmTeamChoice === "B" ? "btn-primary" : "btn-secondary"}`} onClick={() => setFmTeamChoice("B")}>
                {session!.team_b_name} ({session!.team_b_score})
              </button>
            </div>
          </>
        )}

        <div className="row" style={{ marginTop: "12px" }}>
          <div className="field" style={{ flex: 1 }}>
            <label>Player 1 (answers first, 20s)</label>
            <select value={fmPlayer1} onChange={(e) => setFmPlayer1(e.target.value)}>
              <option value="">Choose…</option>
              {roster.map((p) => (
                <option key={p.user_id} value={p.user_id}>
                  {p.profiles?.username}
                </option>
              ))}
            </select>
          </div>
          <div className="field" style={{ flex: 1 }}>
            <label>Player 2 (sequestered, 25s)</label>
            <select value={fmPlayer2} onChange={(e) => setFmPlayer2(e.target.value)}>
              <option value="">Choose…</option>
              {roster.map((p) => (
                <option key={p.user_id} value={p.user_id}>
                  {p.profiles?.username}
                </option>
              ))}
            </select>
          </div>
        </div>

        <button
          className="btn btn-primary btn-block"
          style={{ marginTop: "12px" }}
          disabled={!fmPlayer1 || !fmPlayer2 || fmPlayer1 === fmPlayer2 || fmQuestions.length < 5 || busy}
          onClick={() => callHost("select_fastmoney_players", { team: effectiveTeam, player1_id: fmPlayer1, player2_id: fmPlayer2 })}
        >
          Set Fast Money players
        </button>
        {fmQuestions.length < 5 && <p className="error-text">This set is missing Fast Money questions — add all 5 in the set editor first.</p>}
      </div>
    );
  }

  function renderFastMoneyControl() {
    return (
      <div className="card text-center">
        <h3>💰 Fast Money</h3>
        <p className="text-muted">
          {usernameFor(session!.fastmoney_player1_id)} (P1) & {usernameFor(session!.fastmoney_player2_id)} (P2) —{" "}
          {session!.fastmoney_team === "A" ? session!.team_a_name : session!.team_b_name}
        </p>

        {session!.status === "fastmoney_setup" && (
          <button className="btn btn-primary" disabled={busy} onClick={() => callHost("start_fastmoney_player", { player_slot: 1 })}>
            ▶ Start Player 1 (20s)
          </button>
        )}
        {session!.status === "fastmoney_p1" && (
          <>
            {(session as any).fastmoney_p1_deadline && <Timer deadline={new Date((session as any).fastmoney_p1_deadline).getTime()} />}
            <button className="btn btn-primary" style={{ marginTop: "12px" }} disabled={busy} onClick={() => callHost("start_fastmoney_player", { player_slot: 2 })}>
              Start Player 2 (25s) →
            </button>
          </>
        )}
        {session!.status === "fastmoney_p2" && (
          <>
            {(session as any).fastmoney_p2_deadline && <Timer deadline={new Date((session as any).fastmoney_p2_deadline).getTime()} />}
            <button className="btn btn-primary" style={{ marginTop: "12px" }} disabled={busy} onClick={() => callHost("end_fastmoney_play")}>
              Move to reveal →
            </button>
          </>
        )}
      </div>
    );
  }

  function renderFastMoneyReveal() {
    const revealedIndices = session!.fastmoney_revealed_indices ?? [];
    return (
      <div className="card">
        <h3 className="text-center">💰 Reveal answers</h3>
        <p className="feud-pot text-center" style={{ display: "block" }}>
          Running total: {session!.fastmoney_total_points} / 200
        </p>
        <div className="stack" style={{ marginTop: "12px" }}>
          {fmQuestions.map((q) => {
            const done = revealedIndices.includes(q.order_index);
            const r = revealedFm[q.order_index];
            return (
              <div key={q.id} className="card card--tight">
                <strong>{q.prompt}</strong>
                {done && r ? (
                  <>
                    <p style={{ margin: "4px 0" }}>P1: {r.player1_answer ?? "—"} ({r.player1_points} pts)</p>
                    <p style={{ margin: 0 }}>P2: {r.player2_answer ?? "—"} ({r.player2_points} pts)</p>
                  </>
                ) : (
                  <button
                    className="btn btn-secondary btn-sm"
                    style={{ marginTop: "8px" }}
                    disabled={busy || done}
                    onClick={async () => {
                      const data = await callHost("reveal_fastmoney_answer", { question_index: q.order_index });
                      if (data && !data.error) setRevealedFm((prev) => ({ ...prev, [q.order_index]: data }));
                    }}
                  >
                    Reveal
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {revealedIndices.length === 5 && (
          <button className="btn btn-primary btn-block" style={{ marginTop: "16px" }} disabled={busy} onClick={() => callHost("end_session")}>
            🏁 End session
          </button>
        )}
      </div>
    );
  }

  function renderEnded() {
    return (
      <div className="ul-actions">
        <p style={{ margin: 0, fontWeight: 700 }}>Session ended.</p>
        <button className="btn btn-secondary" onClick={() => navigate("/games")}>
          Back to Feud sets
        </button>
      </div>
    );
  }
}

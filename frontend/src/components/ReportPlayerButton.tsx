import { useEffect, useRef, useState } from "react";
import { invokeFunction } from "../lib/supabaseClient";

// "Report a player" on every live game screen. The member picks another player in the same game, a reason and (optionally)
// a short note. The server checks that both people are in that game; the page only offers who the server says can be reported.
// Reports go to the Mod/Admin queue. Nothing happens to the reported player automatically, and they are never told who reported.

export type ReportGame = "trivia" | "uno" | "impostor" | "wheel" | "rebus" | "feud" | "in_between" | "bomb_party";
type Player = { user_id: string; username: string };

const REASONS: { key: string; label: string }[] = [
  { key: "cheating", label: "Cheating or sharing answers" },
  { key: "abuse", label: "Rude or harassing" },
  { key: "spoiling", label: "Spoiling the game on purpose" },
  { key: "other", label: "Something else" },
];

const DONE_TEXT: Record<string, string> = {
  ok: "Thanks. The Mods will take a look. The other player is not told who reported.",
  duplicate: "You have already reported this player in this game.",
  limit: "You have sent a few reports today already. Try again tomorrow, or message a Mod on Discord.",
  too_old: "That game ended a while ago, so it can't be reported here. Message a Mod on Discord instead.",
  not_in_game: "Only players in the same game can report each other.",
  own: "You can't report yourself.",
};

export default function ReportPlayerButton({ game, sessionId }: { game: ReportGame; sessionId?: string }) {
  const [open, setOpen] = useState(false);
  const [players, setPlayers] = useState<Player[] | null>(null);
  const [who, setWho] = useState("");
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open || !sessionId) return;
    setPlayers(null);
    void invokeFunction<{ players: Player[] }>("report-player", { action: "players", game, session_id: sessionId }).then(({ data, error: err }) => {
      if (err || !data) { setError(err ?? "The player list didn’t load."); setPlayers([]); }
      else setPlayers(data.players);
    });
    closeRef.current?.focus();
  }, [open, game, sessionId]);

  function close() {
    setOpen(false); setWho(""); setReason(""); setNote(""); setResult(null); setError(null);
  }

  async function send() {
    if (!sessionId) return;
    setBusy(true);
    setError(null);
    const { data, error: err } = await invokeFunction<{ status: string }>("report-player", {
      action: "report", game, session_id: sessionId, reported_user_id: who, reason, note: note.trim() || undefined,
    });
    setBusy(false);
    if (err || !data) setError(err ?? "That didn’t send. Please try again.");
    else setResult(DONE_TEXT[data.status] ?? "That didn’t work.");
  }

  if (!sessionId) return null;
  const canSend = !!who && !!reason && (reason !== "other" || note.trim().length >= 3) && !busy;

  return (
    <>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(true)}>
        🚩 Report a player
      </button>
      {open && (
        <div
          style={{ position: "fixed", inset: 0, background: "rgba(61, 50, 41, 0.4)", display: "flex", alignItems: "center", justifyContent: "center", padding: "20px", zIndex: 50 }}
          onClick={close}
          onKeyDown={(e) => { if (e.key === "Escape") close(); }}
        >
          <div
            className="card stack"
            role="dialog"
            aria-modal="true"
            aria-labelledby="report-title"
            style={{ maxWidth: "460px", width: "100%", maxHeight: "85vh", overflowY: "auto", gap: 12 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="row-between">
              <h2 id="report-title" style={{ margin: 0 }}>Report a player</h2>
              <button ref={closeRef} className="btn btn-ghost btn-sm" onClick={close} aria-label="Close" style={{ padding: "4px 8px" }}>✕</button>
            </div>

            {result ? (
              <>
                <p style={{ margin: 0 }}>{result}</p>
                <div><button type="button" className="btn btn-sm" onClick={close}>Done</button></div>
              </>
            ) : (
              <>
                <p className="text-muted t-body-sm" style={{ margin: 0 }}>
                  Only the Mods see this. Nothing happens to the other player automatically, and they are not told it was you.
                </p>
                {players === null ? (
                  <p className="text-muted" style={{ margin: 0 }}>Loading players…</p>
                ) : players.length === 0 ? (
                  <p style={{ margin: 0 }}>{error ?? "There is nobody else in this game to report."}</p>
                ) : (
                  <>
                    <div className="field" style={{ margin: 0 }}>
                      <label htmlFor="report-who">Who</label>
                      <select id="report-who" value={who} onChange={(e) => setWho(e.target.value)}>
                        <option value="">Choose a player…</option>
                        {players.map((p) => <option key={p.user_id} value={p.user_id}>{p.username}</option>)}
                      </select>
                    </div>
                    <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
                      <legend className="t-body-sm" style={{ marginBottom: 4 }}>What happened</legend>
                      <div className="stack" style={{ gap: 4 }}>
                        {REASONS.map((r) => (
                          <label key={r.key} className="row" style={{ gap: 8, alignItems: "center" }}>
                            <input type="radio" name="report-reason" value={r.key} checked={reason === r.key} onChange={() => setReason(r.key)} />
                            {r.label}
                          </label>
                        ))}
                      </div>
                    </fieldset>
                    <div className="field" style={{ margin: 0 }}>
                      <label htmlFor="report-note">{reason === "other" ? "Tell us what happened" : "Anything to add? (optional)"}</label>
                      <input id="report-note" type="text" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
                    </div>
                    {error && <p role="alert" className="t-body-sm" style={{ margin: 0 }}>{error}</p>}
                    <div className="row" style={{ gap: 8 }}>
                      <button type="button" className="btn btn-sm" disabled={!canSend} onClick={() => void send()}>{busy ? "Sending…" : "Send report"}</button>
                      <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={close}>Cancel</button>
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}

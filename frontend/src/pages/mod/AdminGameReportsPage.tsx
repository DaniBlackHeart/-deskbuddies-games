import { useCallback, useEffect, useState } from "react";
import { invokeFunction } from "../../lib/supabaseClient";
import { whenManila } from "../../lib/adminLog";

// Player reports from the live games. Mods and Admins. One card per game and reported player, with how many people reported,
// the reasons and the short notes. Reporter names are never shown. Nothing here removes anyone or changes a reward: to take a
// player out or end a session, use the MOD controls for that game. Opening a new report marks it read; marking one done, or
// putting it back to new, needs a reason and is saved with your name.

type Status = "new" | "read" | "done";
type Group = {
  game: string; session_id: string; reported_id: string; reported_name: string | null; status: Status; first_at: string;
  reporters: number; reasons: string[]; notes: string[]; handled_by: string | null; handled_at: string | null; handled_reason: string | null;
};
type Page = { rows: Group[]; next_before: string | null; counts: Record<Status, number> };

const GAME: Record<string, string> = {
  trivia: "Trivia Night", uno: "UNO", impostor: "Impostor WHO?", wheel: "Wheel of Fortune", rebus: "Type What You See", feud: "Family Feud",
};
const REASON: Record<string, string> = {
  cheating: "Cheating or sharing answers", abuse: "Rude or harassing", spoiling: "Spoiling the game on purpose", other: "Something else",
};
const TABS: { key: Status; label: string }[] = [{ key: "new", label: "New" }, { key: "read", label: "Read" }, { key: "done", label: "Done" }];

function GroupCard({ g, onChanged }: { g: Group; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toStatus = g.status === "done" ? "new" : "done";
  const ids = { session_id: g.session_id, reported_id: g.reported_id };

  async function expand() {
    setOpen(true);
    if (g.status === "new") {
      await invokeFunction("staff-queue", { action: "game_report_read", ...ids });
      onChanged();
    }
  }

  async function set() {
    setBusy(true);
    setError(null);
    const { error: err } = await invokeFunction("staff-queue", { action: "game_report_set", ...ids, status: toStatus, reason: reason.trim() });
    setBusy(false);
    if (err) setError(err);
    else { setAsking(false); setReason(""); onChanged(); }
  }

  return (
    <li className="card stack" style={{ gap: 8 }}>
      <div className="row-between" style={{ flexWrap: "wrap", gap: 8 }}>
        <span>
          <b>{g.reported_name ?? "A member who has left"}</b>
          <span className="t-body-sm text-muted"> · {GAME[g.game] ?? g.game} · game {g.session_id.slice(0, 8)}</span>
        </span>
        <span className="t-body-sm text-muted">{whenManila(g.first_at)}</span>
      </div>
      <p className="t-body-sm" style={{ margin: 0 }}>
        <span className="badge">{g.reporters} {g.reporters === 1 ? "report" : "reports"}</span>{" "}
        {g.reasons.map((r) => REASON[r] ?? r).join(" · ")}
      </p>
      {open && g.notes.length > 0 && (
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          {g.notes.map((n, i) => <li key={i} style={{ overflowWrap: "anywhere", whiteSpace: "pre-wrap" }}>{n}</li>)}
        </ul>
      )}
      {open && g.notes.length === 0 && <p className="t-body-sm text-muted" style={{ margin: 0 }}>No notes were added.</p>}
      {g.status === "done" && (
        <p className="t-body-sm" style={{ margin: 0 }}>
          Done by <b>{g.handled_by ?? "a staff member"}</b>{g.handled_at ? `, ${whenManila(g.handled_at)}` : ""}{g.handled_reason ? ` — ${g.handled_reason}` : ""}
        </p>
      )}
      {!open && <div><button type="button" className="btn btn-secondary btn-sm" onClick={() => void expand()}>Open</button></div>}
      {open && !asking && (
        <div className="row" style={{ gap: 8 }}>
          <button type="button" className="btn btn-sm" onClick={() => setAsking(true)}>{g.status === "done" ? "Put back to new…" : "Mark done…"}</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(false)}>Close</button>
        </div>
      )}
      {open && asking && (
        <div className="stack" style={{ gap: 8 }}>
          <div className="field" style={{ margin: 0 }}>
            <label htmlFor={`gr-${g.session_id}-${g.reported_id}`}>Reason (needed, saved with your name). Don’t copy the reporters’ notes into it.</label>
            <input id={`gr-${g.session_id}-${g.reported_id}`} type="text" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={toStatus === "done" ? "For example: spoke to them on Discord" : ""} />
          </div>
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn btn-sm" disabled={reason.trim().length < 3 || busy} onClick={() => void set()}>{toStatus === "done" ? "Mark done" : "Put back to new"}</button>
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => setAsking(false)}>Cancel</button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="t-body-sm" style={{ margin: 0 }}>{error}</p>}
    </li>
  );
}

export default function AdminGameReportsPage() {
  const [tab, setTab] = useState<Status>("new");
  const [rows, setRows] = useState<Group[] | null>(null);
  const [counts, setCounts] = useState<Record<Status, number> | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (status: Status, before: string | null, replace: boolean) => {
    setBusy(true);
    const { data, error: err } = await invokeFunction<Page>("staff-queue", { action: "game_reports", status, before, limit: 25 });
    setBusy(false);
    if (err || !data) { setError(err ?? "The reports didn’t load."); return; }
    setError(null);
    setCounts(data.counts);
    setRows((prev) => (replace || !prev ? data.rows : [...prev, ...data.rows]));
    setNext(data.next_before);
  }, []);

  useEffect(() => {
    document.title = "Game reports · DeskBuddies";
    setRows(null);
    void load(tab, null, true);
  }, [tab, load]);

  const changed = useCallback(() => void load(tab, null, true), [tab, load]);

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div>
        <h1 style={{ margin: 0 }}>Game reports</h1>
        <p className="text-muted" style={{ margin: "4px 0 0" }}>
          Members reporting another player in a live game. Reporter names are not shown. Nothing happens to the reported player automatically: to remove a player or end a session, use the MOD controls for that game. Marking a report done needs a reason and is saved with your name.
        </p>
      </div>

      <div className="row" style={{ gap: 8, flexWrap: "wrap" }} role="group" aria-label="Show reports">
        {TABS.map((t) => (
          <button key={t.key} type="button" className={`btn btn-sm${tab === t.key ? "" : " btn-secondary"}`} aria-pressed={tab === t.key} onClick={() => setTab(t.key)}>
            {t.label}{counts ? ` (${counts[t.key]})` : ""}
          </button>
        ))}
      </div>

      {error && !rows ? (
        <section className="card">
          <p role="alert" style={{ margin: 0 }}>{error}</p>
          <button type="button" className="btn btn-sm" style={{ marginTop: 8 }} onClick={() => void load(tab, null, true)}>Try again</button>
        </section>
      ) : !rows ? (
        <section className="card" aria-busy="true"><p className="text-muted" style={{ margin: 0 }}>Loading…</p></section>
      ) : rows.length === 0 ? (
        <p className="card text-muted" style={{ margin: 0 }}>{tab === "new" ? "No new reports. Nothing waiting." : tab === "read" ? "No reports in Read." : "No reports marked done yet."}</p>
      ) : (
        <>
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 10 }}>
            {rows.map((g) => <GroupCard key={`${g.session_id}-${g.reported_id}-${g.status}`} g={g} onChanged={changed} />)}
          </ul>
          {error && <p role="alert" className="t-body-sm" style={{ margin: 0 }}>{error}</p>}
          {next && <div><button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void load(tab, next, false)}>{busy ? "Loading…" : "Older reports"}</button></div>}
        </>
      )}
    </div>
  );
}

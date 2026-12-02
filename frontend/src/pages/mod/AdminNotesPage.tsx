import { useCallback, useEffect, useState } from "react";
import { invokeFunction } from "../../lib/supabaseClient";
import { whenManila } from "../../lib/adminLog";

// The A Note for Debbie inbox. Mods and Admins. Plain list like the Desk Sticky reports queue (the canvas has no inbox board).
// A sender is named only if they said it is okay to reply on Discord. Opening a new note marks it read. Marking done, or putting a
// note back to new, needs a reason and is recorded with the person's name. Notes are never edited, deleted or posted anywhere.

type Status = "new" | "read" | "done";
type Note = {
  id: string; kind: "idea" | "broke" | "liked" | "else"; page: string | null; body: string; reply_ok: boolean; sender: string | null;
  status: Status; created_at: string; handled_by: string | null; handled_at: string | null; handled_reason: string | null;
};
type Page = { rows: Note[]; next_before: string | null; counts: Record<Status, number> };

const KIND: Record<Note["kind"], string> = { idea: "A suggestion", broke: "Something broke", liked: "Something they like", else: "Something else" };
const TABS: { key: Status; label: string }[] = [{ key: "new", label: "New" }, { key: "read", label: "Read" }, { key: "done", label: "Done" }];

function NoteCard({ n, onChanged }: { n: Note; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toStatus = n.status === "done" ? "new" : "done";

  async function expand() {
    setOpen(true);
    if (n.status === "new") {
      await invokeFunction("staff-queue", { action: "note_read", id: n.id });
      onChanged();
    }
  }

  async function set() {
    setBusy(true);
    setError(null);
    const { error: err } = await invokeFunction("staff-queue", { action: "note_set", id: n.id, status: toStatus, reason: reason.trim() });
    setBusy(false);
    if (err) setError(err);
    else { setAsking(false); setReason(""); onChanged(); }
  }

  return (
    <li className="card stack" style={{ gap: 8 }}>
      <div className="row-between" style={{ flexWrap: "wrap", gap: 8 }}>
        <span>
          <span className="badge">{KIND[n.kind]}</span>
          {n.page && <span className="t-body-sm text-muted"> · about {n.page}</span>}
        </span>
        <span className="t-body-sm text-muted">{whenManila(n.created_at)}</span>
      </div>
      <p style={{ margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere", ...(open ? {} : { display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden" }) }}>{n.body}</p>
      <p className="t-body-sm text-muted" style={{ margin: 0 }}>
        {n.reply_ok ? `Okay to reply on Discord${n.sender ? `: ${n.sender}` : ""}` : "They asked for no reply, so no name is shown."}
      </p>
      {n.status === "done" && (
        <p className="t-body-sm" style={{ margin: 0 }}>
          Done by <b>{n.handled_by ?? "a staff member"}</b>{n.handled_at ? `, ${whenManila(n.handled_at)}` : ""}{n.handled_reason ? ` — ${n.handled_reason}` : ""}
        </p>
      )}
      {!open && <div><button type="button" className="btn btn-secondary btn-sm" onClick={() => void expand()}>Open</button></div>}
      {open && !asking && (
        <div className="row" style={{ gap: 8 }}>
          <button type="button" className="btn btn-sm" onClick={() => setAsking(true)}>{n.status === "done" ? "Put back to new…" : "Mark done…"}</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(false)}>Close</button>
        </div>
      )}
      {open && asking && (
        <div className="stack" style={{ gap: 8 }}>
          <div className="field" style={{ margin: 0 }}>
            <label htmlFor={`nr-${n.id}`}>Reason (needed, saved with your name). Don’t copy the note into it.</label>
            <input id={`nr-${n.id}`} type="text" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={toStatus === "done" ? "For example: answered on Discord" : ""} />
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

export default function AdminNotesPage() {
  const [tab, setTab] = useState<Status>("new");
  const [rows, setRows] = useState<Note[] | null>(null);
  const [counts, setCounts] = useState<Record<Status, number> | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (status: Status, before: string | null, replace: boolean) => {
    setBusy(true);
    const { data, error: err } = await invokeFunction<Page>("staff-queue", { action: "notes", status, before, limit: 25 });
    setBusy(false);
    if (err || !data) { setError(err ?? "The notes didn’t load."); return; }
    setError(null);
    setCounts(data.counts);
    setRows((prev) => (replace || !prev ? data.rows : [...prev, ...data.rows]));
    setNext(data.next_before);
  }, []);

  useEffect(() => {
    document.title = "A Note for Debbie · DeskBuddies";
    setRows(null);
    void load(tab, null, true);
  }, [tab, load]);

  // After opening or changing a note, show the tab fresh. Opening a new note moves it to Read, so it leaves the New list.
  const changed = useCallback(() => void load(tab, null, true), [tab, load]);

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div>
        <h1 style={{ margin: 0 }}>A Note for Debbie</h1>
        <p className="text-muted" style={{ margin: "4px 0 0" }}>
          Notes members sent to the team. Only the team reads them; they are not posted anywhere. Opening a new note marks it read. Marking one done needs a reason and is saved with your name.
        </p>
      </div>

      <div className="row" style={{ gap: 8, flexWrap: "wrap" }} role="group" aria-label="Show notes">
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
        <p className="card text-muted" style={{ margin: 0 }}>{tab === "new" ? "No new notes. Nothing waiting." : tab === "read" ? "No notes in Read." : "No notes marked done yet."}</p>
      ) : (
        <>
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 10 }}>
            {rows.map((n) => <NoteCard key={`${n.id}-${n.status}`} n={n} onChanged={changed} />)}
          </ul>
          {error && <p role="alert" className="t-body-sm" style={{ margin: 0 }}>{error}</p>}
          {next && <div><button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void load(tab, next, false)}>{busy ? "Loading…" : "Older notes"}</button></div>}
        </>
      )}
    </div>
  );
}

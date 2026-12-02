import { useCallback, useEffect, useState } from "react";
import { invokeFunction } from "../../lib/supabaseClient";
import { describeLog, whenManila, type LogRow } from "../../lib/adminLog";

// The Admin log (design: Shell, Records). Every staff action: who, when, what and why. Admins only.
// Read-only: nothing here can be edited or deleted. Opening a member record is in the log too (who and when, no reason needed).

type Page = { rows: LogRow[]; next_before: string | null };

export default function AdminLogPage() {
  const [rows, setRows] = useState<LogRow[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (before: string | null, replace: boolean) => {
    setBusy(true);
    const { data, error: err } = await invokeFunction<Page>("admin-money", { action: "log", before, limit: 50 });
    setBusy(false);
    if (err || !data) { setError(err ?? "The log didn’t load."); return; }
    setError(null);
    setRows((prev) => (replace || !prev ? data.rows : [...prev, ...data.rows]));
    setNext(data.next_before);
  }, []);

  useEffect(() => {
    document.title = "Admin log · DeskBuddies";
    void load(null, true);
  }, [load]);

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div>
        <h1 style={{ margin: 0 }}>Admin log</h1>
        <p className="text-muted" style={{ margin: "4px 0 0" }}>Every staff action, newest first: who, when, what and why. Nothing here can be edited or deleted. Times are Philippine time.</p>
      </div>
      {error && !rows ? (
        <section className="card">
          <p role="alert" style={{ margin: 0 }}>{error}</p>
          <button type="button" className="btn btn-sm" style={{ marginTop: 8 }} onClick={() => void load(null, true)}>Try again</button>
        </section>
      ) : !rows ? (
        <section className="card" aria-busy="true"><p className="text-muted" style={{ margin: 0 }}>Loading…</p></section>
      ) : rows.length === 0 ? (
        <p className="card text-muted" style={{ margin: 0 }}>No actions yet.</p>
      ) : (
        <section className="card stack" style={{ gap: 10 }}>
          <ul style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 8 }}>
            {rows.map((l, i) => (
              <li key={`${l.at}-${i}`} className="t-body-sm">
                {whenManila(l.at)} · <b>{l.actor ?? "A staff member"}</b> · {describeLog(l)}{l.reason ? ` — ${l.reason}` : ""}
              </li>
            ))}
          </ul>
          {error && <p role="alert" className="t-body-sm" style={{ margin: 0 }}>{error}</p>}
          {next && (
            <div><button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void load(next, false)}>{busy ? "Loading…" : "Older actions"}</button></div>
          )}
        </section>
      )}
    </div>
  );
}

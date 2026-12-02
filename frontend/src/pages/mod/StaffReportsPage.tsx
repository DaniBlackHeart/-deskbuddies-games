import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import AppHeader from "../../components/AppHeader";
import { invokeFunction } from "../../lib/supabaseClient";

// Staff queue: reported Desk Stickies (Mods and Admins). Decided in claude/Debbie_Admin_Decisions_2026-12-01.md.
// Everything is decided and checked on the server (staff-queue function). This page only asks and shows.
// Every action needs a short reason and is recorded with the staff member's name. Reporter names are never shown.

type Report = {
  sticky_id: string;
  text: string;
  sender_name: string;
  owner_name: string;
  reports: number;
  first_reported_at: string;
  sender_removed_before: number;
  sender_restricted: boolean;
};
type Restriction = { id: string; member_name: string; until_at: string | null; created_at: string; reason: string };
type LogRow = { at: string; actor: string | null; action: string; member: string | null; reason: string | null };
type Data = { reports: Report[]; restrictions: Restriction[]; log: LogRow[] };

const ACTION_TEXT: Record<string, string> = {
  sticky_report_dismiss: "Dismissed a report",
  sticky_report_remove: "Removed a sticky",
  sticky_report_remove_restrict: "Removed a sticky and restricted the sender",
  sticky_restriction_lift: "Lifted a restriction",
};

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function ReportCard({ r, onDone }: { r: Report; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [days, setDays] = useState("7");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ok = reason.trim().length >= 3;

  async function act(outcome: "dismiss" | "remove" | "remove_restrict") {
    setBusy(true);
    setError(null);
    const { error: err } = await invokeFunction("staff-queue", {
      action: "resolve",
      sticky_id: r.sticky_id,
      outcome,
      days: outcome === "remove_restrict" && days !== "until" ? Number(days) : null,
      reason: reason.trim(),
    });
    setBusy(false);
    if (err) setError(err);
    else onDone();
  }

  return (
    <li className="card stack" style={{ gap: 10 }}>
      <div className="row-between" style={{ flexWrap: "wrap", gap: 8 }}>
        <span className="t-body-sm text-muted">
          Left by <b>{r.sender_name}</b> on {r.owner_name}’s desk · reported {r.reports} {r.reports === 1 ? "time" : "times"} · {when(r.first_reported_at)}
        </span>
        {r.sender_restricted && <span className="badge badge-neutral">Already restricted</span>}
      </div>
      <blockquote style={{ margin: 0, padding: "10px 12px", borderLeft: "4px solid var(--color-border)", background: "var(--color-bg-alt)", borderRadius: 8, overflowWrap: "anywhere" }}>
        {r.text}
      </blockquote>
      {r.sender_removed_before > 0 && (
        <p className="t-body-sm" style={{ margin: 0 }}>
          {r.sender_name} has had {r.sender_removed_before} earlier {r.sender_removed_before === 1 ? "sticky" : "stickies"} removed.
        </p>
      )}
      <div className="field" style={{ margin: 0 }}>
        <label htmlFor={`why-${r.sticky_id}`}>Reason (needed, saved with your name)</label>
        <input id={`why-${r.sticky_id}`} type="text" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
      </div>
      <div className="row" style={{ flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        <button type="button" className="btn btn-secondary btn-sm" disabled={!ok || busy} onClick={() => void act("dismiss")}>Dismiss</button>
        <button type="button" className="btn btn-danger btn-sm" disabled={!ok || busy} onClick={() => void act("remove")}>Remove sticky</button>
        <span className="row" style={{ gap: 6, alignItems: "center" }}>
          <button type="button" className="btn btn-danger btn-sm" disabled={!ok || busy} onClick={() => void act("remove_restrict")}>Remove and restrict sender</button>
          <label className="t-body-sm" htmlFor={`days-${r.sticky_id}`}>for</label>
          <select id={`days-${r.sticky_id}`} value={days} onChange={(e) => setDays(e.target.value)}>
            <option value="7">7 days</option>
            <option value="30">30 days</option>
            <option value="until">until lifted</option>
          </select>
        </span>
      </div>
      {error && <p role="alert" className="t-body-sm" style={{ margin: 0 }}>{error}</p>}
    </li>
  );
}

function RestrictionRow({ x, onDone }: { x: Restriction; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function lift() {
    setBusy(true);
    setError(null);
    const { error: err } = await invokeFunction("staff-queue", { action: "lift", id: x.id, reason: reason.trim() });
    setBusy(false);
    if (err) setError(err);
    else onDone();
  }
  return (
    <li className="stack" style={{ gap: 6 }}>
      <span>
        <b>{x.member_name}</b> · {x.until_at ? `until ${when(x.until_at)}` : "until lifted"} · set {when(x.created_at)}
      </span>
      <span className="t-body-sm text-muted">Reason: {x.reason}</span>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <label className="t-body-sm" htmlFor={`lift-${x.id}`} style={{ alignSelf: "center" }}>Reason to lift</label>
        <input id={`lift-${x.id}`} type="text" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
        <button type="button" className="btn btn-secondary btn-sm" disabled={reason.trim().length < 3 || busy} onClick={() => void lift()}>Lift</button>
      </div>
      {error && <p role="alert" className="t-body-sm" style={{ margin: 0 }}>{error}</p>}
    </li>
  );
}

export default function StaffReportsPage() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data: d, error: err } = await invokeFunction<Data>("staff-queue", { action: "reports" });
    if (err || !d) setError(err ?? "The reports didn’t load.");
    else {
      setData(d);
      setError(null);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="app-shell">
      <AppHeader />
      <main className="container stack" style={{ gap: 20 }}>
        <Link to="/mod" className="page-back">
          <span aria-hidden="true">‹</span> Back to MOD Dashboard
        </Link>
        <div>
          <h1 style={{ margin: 0 }}>Reports</h1>
          <p className="text-muted" style={{ margin: "4px 0 0" }}>
            Reported Desk Stickies. The text shown is what the sticky said when it was reported. A removed sticky’s sender is not told. Restricting only pauses Desk Stickies for them.
          </p>
        </div>

        {error && !data ? (
          <section className="card">
            <p role="alert" style={{ margin: 0 }}>{error}</p>
            <button type="button" className="btn btn-sm" style={{ marginTop: 8 }} onClick={() => void load()}>Try again</button>
          </section>
        ) : !data ? (
          <section className="card" aria-busy="true"><p className="text-muted" style={{ margin: 0 }}>Loading…</p></section>
        ) : (
          <>
            <section aria-labelledby="sr-open" className="stack" style={{ gap: 12 }}>
              <h2 id="sr-open" className="t-h2" style={{ margin: 0 }}>Open reports ({data.reports.length})</h2>
              {data.reports.length === 0 ? (
                <p className="card text-muted" style={{ margin: 0 }}>Nothing to review right now.</p>
              ) : (
                <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 12 }}>
                  {data.reports.map((r) => <ReportCard key={r.sticky_id} r={r} onDone={() => void load()} />)}
                </ul>
              )}
            </section>

            <section aria-labelledby="sr-res" className="card stack" style={{ gap: 10 }}>
              <h2 id="sr-res" className="t-h2" style={{ margin: 0 }}>Restricted from leaving stickies</h2>
              {data.restrictions.length === 0 ? (
                <p className="text-muted" style={{ margin: 0 }}>Nobody right now.</p>
              ) : (
                <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 14 }}>
                  {data.restrictions.map((x) => <RestrictionRow key={x.id} x={x} onDone={() => void load()} />)}
                </ul>
              )}
            </section>

            <section aria-labelledby="sr-log" className="card stack" style={{ gap: 10 }}>
              <h2 id="sr-log" className="t-h2" style={{ margin: 0 }}>Recent staff actions</h2>
              {data.log.length === 0 ? (
                <p className="text-muted" style={{ margin: 0 }}>No actions yet.</p>
              ) : (
                <ul style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 6 }}>
                  {data.log.map((l, i) => (
                    <li key={i} className="t-body-sm">
                      {when(l.at)} · <b>{l.actor ?? "A staff member"}</b> · {ACTION_TEXT[l.action] ?? l.action}
                      {l.member ? ` (${l.member})` : ""}{l.reason ? ` — ${l.reason}` : ""}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}

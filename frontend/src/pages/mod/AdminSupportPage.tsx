import { useCallback, useEffect, useState } from "react";
import { invokeFunction } from "../../lib/supabaseClient";
import { whenManila } from "../../lib/adminLog";

// Support checks (Admins only). A member says they sent support; an Admin compares the receipt reference and screenshot with the
// payment in the payee account, then confirms it or marks it unmatched (a reason is needed for unmatched). Confirming adds the member
// to The Thank-You Board list (their own choice). The 30-day Lamplighter role is given BY HAND in Discord: role sync is not built.
// The screenshot link expires in 2 minutes. References and screenshots are deleted 30 days after the check (set in the database).

type Claim = {
  id: string; member: string; amount: number; reference: string | null; proof_url: string | null; note: string | null;
  board: "named" | "unnamed"; status: "waiting" | "confirmed" | "unmatched"; at: string; checked_at: string | null; checked_by: string | null; reason: string | null;
};
const peso = (n: number) => "₱ " + String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

function ClaimCard({ c, onChanged }: { c: Claim; onChanged: () => void }) {
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function set(outcome: "confirm" | "unmatched") {
    setBusy(true); setError(null);
    const { error: err } = await invokeFunction("admin-support", { action: "set", id: c.id, outcome, reason: reason.trim() || undefined });
    setBusy(false);
    if (err) setError(err); else { setAsking(false); setReason(""); onChanged(); }
  }

  return (
    <li className="card stack adm-claim" style={{ gap: 8 }}>
      <div className="row-between" style={{ flexWrap: "wrap", gap: 8 }}>
        <span><b>{c.member}</b> · {peso(c.amount)}</span>
        <span className="t-body-sm text-muted">{whenManila(c.at)}</span>
      </div>
      <p className="t-body-sm" style={{ margin: 0 }}>Receipt reference: <b>{c.reference ?? "(cleared)"}</b> · Board: {c.board === "named" ? "wants their name shown" : "unnamed"}</p>
      {c.note && <p className="t-body-sm" style={{ margin: 0, overflowWrap: "anywhere" }}>Shoutout note: “{c.note}”</p>}
      {c.proof_url ? <a href={c.proof_url} target="_blank" rel="noopener noreferrer"><img src={c.proof_url} alt={`Payment screenshot from ${c.member}`} /></a>
        : <p className="t-body-sm text-muted" style={{ margin: 0 }}>Screenshot removed after the retention period.</p>}
      {c.status === "waiting" ? (
        asking ? (
          <div className="stack field" style={{ gap: 8 }}>
            <label htmlFor={`r-${c.id}`}>Why it couldn’t be matched (3 to 200 characters, kept in the Admin log)</label>
            <input id={`r-${c.id}`} type="text" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
            <div className="row" style={{ gap: 8 }}>
              <button type="button" className="btn btn-primary" disabled={busy || reason.trim().length < 3} onClick={() => void set("unmatched")}>Mark unmatched</button>
              <button type="button" className="btn btn-secondary" onClick={() => setAsking(false)}>Cancel</button>
            </div>
          </div>
        ) : (
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void set("confirm")}>Confirm</button>
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setAsking(true)}>Couldn’t match it</button>
          </div>
        )
      ) : (
        <p className="t-body-sm" style={{ margin: 0 }}>{c.status === "confirmed" ? "Confirmed" : "Couldn’t be matched"} by <b>{c.checked_by ?? "an admin"}</b>{c.checked_at ? `, ${whenManila(c.checked_at)}` : ""}{c.reason ? ` — ${c.reason}` : ""}</p>
      )}
      {c.status === "confirmed" && <p className="t-body-sm text-muted" style={{ margin: 0 }}>Remember to give the Lamplighter role in Discord (30 days).</p>}
      {error && <p role="alert" className="t-body-sm" style={{ margin: 0 }}>{error}</p>}
    </li>
  );
}

export default function AdminSupportPage() {
  const [tab, setTab] = useState<"waiting" | "checked">("waiting");
  const [rows, setRows] = useState<Claim[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error: err } = await invokeFunction<{ rows: Claim[] }>("admin-support", { action: "queue", status: tab });
    if (err) setError(err); else { setError(null); setRows(data?.rows ?? []); }
  }, [tab]);
  useEffect(() => { setRows(null); void load(); }, [load]);

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div>
        <h1 className="t-h1" style={{ margin: 0 }}>Support checks</h1>
        <p className="text-muted" style={{ margin: "4px 0 0" }}>Check each “I sent my support” against the payment in the account. Admins only. Screenshots and references are private and deleted 30 days after the check.</p>
      </div>
      <div className="row" style={{ gap: 8 }}>
        {(["waiting", "checked"] as const).map((t) => (
          <button key={t} type="button" aria-pressed={tab === t} className={"btn " + (tab === t ? "btn-primary" : "btn-secondary")} onClick={() => setTab(t)}>{t === "waiting" ? "Waiting" : "Checked"}</button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      {rows === null ? <p className="text-muted" role="status">Loading…</p> : rows.length === 0 ? <p className="text-muted">{tab === "waiting" ? "Nothing waiting." : "Nothing checked yet."}</p> : (
        <ul className="stack" style={{ gap: 12, listStyle: "none", padding: 0, margin: 0 }}>{rows.map((c) => <ClaimCard key={c.id} c={c} onChanged={() => void load()} />)}</ul>
      )}
    </div>
  );
}

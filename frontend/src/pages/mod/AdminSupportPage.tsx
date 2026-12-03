import { useCallback, useEffect, useState } from "react";
import { invokeFunction } from "../../lib/supabaseClient";
import { whenManila } from "../../lib/adminLog";

// Keep the Desk Lit supporters (design: Debbie | Admin and back-end views, Keep the Desk Lit supporters). Admins only (the route and every function behind it check that).
// A member says they sent a one-time support; an Admin compares the reference with the payment in the payee account, then gives the 30-day supporter role
// or marks it not verified (a reason is needed for both). Each confirmed support adds 30 days: if the role is still active the days go on the end date,
// otherwise they start from the check. The role itself is still given and removed BY HAND in Discord (role sync is not built); this page tracks the dates
// and lets an Admin record "role removed". A reference already used is refused when SUPPORT_REF_SECRET is set on the server (reuse_check).
// Differences from the design, stated honestly: the member form still collects amount, reference, screenshot and a shoutout note, so the Admin sees them here
// until they are deleted 30 days after the check. The verifier is the Admin for now (who the verifier is, is still open).

type Claim = {
  id: string; member: string; amount: number; reference: string | null; proof_url: string | null; note: string | null;
  board: "named" | "unnamed"; status: "waiting" | "confirmed" | "unmatched"; at: string; checked_at: string | null; checked_by: string | null; reason: string | null;
};
type Role = { user_id: string; member: string; ends_at: string; removed_at: string | null };
type Overview = { waiting: number; active: number; ending_soon: number; roles: Role[]; reuse_check: boolean };

const peso = (n: number) => "₱ " + String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const REUSED = "Reference ID already used";
const label = (c: Claim) => c.status === "waiting" ? "Waiting to check" : c.status === "confirmed" ? "Checked, role active" : c.reason === REUSED ? "Refused: ID already used" : "Not verified";
const dayOf = (iso: string) => new Date(iso).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", day: "numeric", month: "short" });
const tileLabel = { fontWeight: 700, letterSpacing: "0.04em" } as const;

function CheckPanel({ claim, reuseCheck, onDone }: { claim: Claim | null; reuseCheck: boolean; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => { setReason(""); setError(null); }, [claim?.id]);
  const ok = !!claim && claim.status === "waiting" && reason.trim().length >= 3 && !busy;

  async function set(outcome: "confirm" | "unmatched") {
    if (!claim || !ok) return;
    setBusy(true); setError(null); setNote(null);
    const { data, error: err } = await invokeFunction<{ ok: boolean; reused?: boolean }>("admin-support", { action: "set", id: claim.id, outcome, reason: reason.trim() });
    setBusy(false);
    if (err) setError(err);
    else if (data?.reused) { setNote("That reference ID was already used, so it was refused and marked not matched."); onDone(); }
    else { setNote(outcome === "confirm" ? "Checked. Now give the supporter role in Discord (30 days from the end date shown)." : "Marked not verified."); onDone(); }
  }
  return (
    <section className="card stack" style={{ gap: 12 }} aria-labelledby="sp-check">
      <div className="row-between" style={{ gap: 8 }}><h2 id="sp-check" className="t-h3" style={{ margin: 0 }}>Check the reference ID</h2><span className="badge">Admin</span></div>
      <div className="card stack" style={{ gap: 4, background: "var(--color-bg-alt)" }}>
        <b>Kept 30 days after the check, then deleted</b>
        <span className="t-body-sm">Screenshot and reference are private to Admins and removed automatically. The Admin log never keeps them.</span>
      </div>
      {!claim || claim.status !== "waiting" ? <p className="text-muted" style={{ margin: 0 }}>{claim ? "That support has been checked already." : "Choose a support that is waiting."}</p> : (
        <>
          <p style={{ margin: 0 }}><b>{claim.member}</b> · {peso(claim.amount)} · {whenManila(claim.at)}</p>
          <div className="field" style={{ margin: 0 }}>
            <label htmlFor="sp-ref">Reference ID (verifier only)</label>
            <input id="sp-ref" type="text" readOnly value={claim.reference ?? "(cleared)"} />
          </div>
          {claim.note && <p className="t-body-sm" style={{ margin: 0, overflowWrap: "anywhere" }}>Shoutout note: “{claim.note}” · Board: {claim.board === "named" ? "wants their name shown" : "unnamed"}</p>}
          {claim.proof_url ? <a href={claim.proof_url} target="_blank" rel="noopener noreferrer"><img src={claim.proof_url} alt={`Payment screenshot from ${claim.member}`} style={{ maxWidth: "100%", borderRadius: 8 }} /></a>
            : <p className="t-body-sm text-muted" style={{ margin: 0 }}>No screenshot kept.</p>}
          <div className="field" style={{ margin: 0 }}>
            <label htmlFor="sp-why">Reason (required)</label>
            <textarea id="sp-why" rows={3} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
            <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>Kept in the Admin log with your name. Do not write payment details.</p>
          </div>
          <p className="t-body-sm text-muted" style={{ margin: 0 }}>Each new support adds 30 days to the end date if the role is still active. If the role has ended, the 30 days start from the check.</p>
          {error && <p role="alert" className="t-body-sm" style={{ margin: 0 }}>{error}</p>}
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-sm" disabled={!ok} onClick={() => void set("confirm")}>Checked: give 30-day role</button>
            <button type="button" className="btn btn-secondary btn-sm" disabled={!ok} onClick={() => void set("unmatched")}>Not verified</button>
          </div>
        </>
      )}
      {note && <p role="status" className="t-body-sm" style={{ margin: 0 }}>{note}</p>}
      <p className="t-body-sm text-muted" style={{ margin: 0 }}>Reuse check: {reuseCheck ? "on. A reference ID already checked is refused." : "off. Set SUPPORT_REF_SECRET on the server to turn it on."}</p>
    </section>
  );
}

function RolesTable({ roles, onChanged }: { roles: Role[]; onChanged: () => void }) {
  const [asking, setAsking] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function remove(uid: string) {
    setBusy(true); setError(null);
    const { error: err } = await invokeFunction("admin-support", { action: "role_removed", user_id: uid, reason: reason.trim() });
    setBusy(false);
    if (err) setError(err); else { setAsking(null); setReason(""); onChanged(); }
  }
  const now = Date.now();
  return (
    <section className="card stack" style={{ gap: 8 }} aria-labelledby="sp-roles">
      <h2 id="sp-roles" className="t-body" style={{ margin: 0, fontWeight: 700 }}>Supporter roles and when they end</h2>
      {roles.length === 0 ? <p className="text-muted" style={{ margin: 0 }}>No supporter roles yet.</p> : (
        <div style={{ overflowX: "auto" }}>
          <table className="adm-table">
            <thead><tr><th scope="col">MEMBER</th><th scope="col">ROLE ENDS</th><th scope="col">REMOVAL</th></tr></thead>
            <tbody>
              {roles.map((r) => {
                const ended = new Date(r.ends_at).getTime() <= now;
                return (
                  <tr key={r.user_id}>
                    <th scope="row" style={{ textAlign: "left" }}>{r.member}</th>
                    <td>{dayOf(r.ends_at)}</td>
                    <td>
                      {r.removed_at ? <span className="badge badge-neutral">Removed, recorded</span>
                        : !ended ? <span className="badge">Scheduled</span>
                        : asking === r.user_id ? (
                          <span className="stack" style={{ gap: 6 }}>
                            <label htmlFor={`sp-rm-${r.user_id}`} className="t-body-sm">Reason (3 to 200 characters)</label>
                            <input id={`sp-rm-${r.user_id}`} type="text" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
                            <span className="row" style={{ gap: 6 }}>
                              <button type="button" className="btn btn-sm" disabled={busy || reason.trim().length < 3} onClick={() => void remove(r.user_id)}>Record removed</button>
                              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAsking(null)}>Cancel</button>
                            </span>
                          </span>
                        ) : <button type="button" className="adm-linkbtn" onClick={() => { setAsking(r.user_id); setReason(""); }}>Ended: remove in Discord, then record</button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {error && <p role="alert" className="t-body-sm" style={{ margin: 0 }}>{error}</p>}
      <p className="t-body-sm text-muted" style={{ margin: 0 }}>The role is given and removed by hand in Discord. Role sync is not built, so this list is the reminder.</p>
    </section>
  );
}

export default function AdminSupportPage() {
  const [claims, setClaims] = useState<Claim[] | null>(null);
  const [ov, setOv] = useState<Overview | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [w, c, o] = await Promise.all([
      invokeFunction<{ rows: Claim[] }>("admin-support", { action: "queue", status: "waiting" }),
      invokeFunction<{ rows: Claim[] }>("admin-support", { action: "queue", status: "checked" }),
      invokeFunction<Overview>("admin-support", { action: "overview" }),
    ]);
    const err = w.error ?? c.error ?? o.error;
    if (err || !o.data) { setError(err ?? "The list didn’t load."); return; }
    setError(null);
    setClaims([...(w.data?.rows ?? []), ...(c.data?.rows ?? [])]);
    setOv(o.data);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const picked = claims?.find((c) => c.id === sel) ?? null;

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div>
        <p className="t-body-sm text-muted" style={{ margin: 0, ...tileLabel }}>ADMIN · BETA LAUNCH GRANTS</p>
        <h1 style={{ margin: "2px 0 0" }}>Keep the Desk Lit supporters</h1>
        <p className="text-muted" style={{ margin: "4px 0 0", maxWidth: "62ch" }}>Check a one-time support, give the 30-day supporter role, and see when each role ends. Support gives a thank-you and a role, never XP, deskbits or any advantage.</p>
        <div className="row" style={{ gap: 8, marginTop: 8 }}><span className="badge">Admin only</span></div>
      </div>

      {error && !ov ? (
        <section className="card"><p role="alert" style={{ margin: 0 }}>{error}</p><button type="button" className="btn btn-sm" style={{ marginTop: 8 }} onClick={() => void load()}>Try again</button></section>
      ) : !ov || !claims ? (
        <section className="card" aria-busy="true"><p className="text-muted" style={{ margin: 0 }}>Loading…</p></section>
      ) : (
        <div className="adm-df">
          <div className="stack" style={{ gap: 16, minWidth: 0 }}>
            <div className="adm-tiers">
              <div className="card adm-tile"><span className="t-body-sm text-muted" style={tileLabel}>WAITING</span><div className="adm-tile__count">{ov.waiting}</div><span className="t-body-sm text-muted">to check</span></div>
              <div className="card adm-tile"><span className="t-body-sm text-muted" style={tileLabel}>ROLE ACTIVE</span><div className="adm-tile__count">{ov.active}</div><span className="t-body-sm text-muted">supporters now</span></div>
              <div className="card adm-tile"><span className="t-body-sm text-muted" style={tileLabel}>ENDING SOON</span><div className="adm-tile__count">{ov.ending_soon}</div><span className="t-body-sm text-muted">within 3 days</span></div>
            </div>

            <section className="card stack" style={{ gap: 8 }} aria-labelledby="sp-list">
              <h2 id="sp-list" className="t-body" style={{ margin: 0, fontWeight: 700 }}>Support to check · one-time support only</h2>
              {claims.length === 0 ? <p className="text-muted" style={{ margin: 0 }}>No one has said they sent support yet.</p> : (
                <div style={{ overflowX: "auto" }}>
                  <table className="adm-table">
                    <thead><tr><th scope="col">MEMBER</th><th scope="col">SENT</th><th scope="col">STATUS</th></tr></thead>
                    <tbody>
                      {claims.map((c) => (
                        <tr key={c.id} className={sel === c.id ? "adm-row--on" : undefined}>
                          <th scope="row" style={{ textAlign: "left" }}>
                            <button type="button" className="adm-linkbtn" aria-pressed={sel === c.id} onClick={() => setSel(c.id)}>{c.member}</button>
                          </th>
                          <td>{dayOf(c.at)}</td>
                          <td><span className={c.status === "confirmed" ? "badge" : "badge badge-neutral"}>{label(c)}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <RolesTable roles={ov.roles} onChanged={() => void load()} />
          </div>

          <div className="stack" style={{ gap: 16, minWidth: 0 }}>
            <CheckPanel claim={picked} reuseCheck={ov.reuse_check} onDone={() => void load()} />
            <section className="card stack" style={{ gap: 6 }}>
              <h2 className="t-h3" style={{ margin: 0 }}>Reuse check</h2>
              <p className="t-body-sm" style={{ margin: 0 }}>A one-way fingerprint of each checked reference ID is kept so the same ID can’t be used twice. It can’t be turned back into the ID. How long fingerprints are kept is still open, so for now they stay.</p>
            </section>
            <section className="card stack" style={{ gap: 6 }}>
              <h2 className="t-h3" style={{ margin: 0 }}>What this role is</h2>
              <p className="t-body-sm" style={{ margin: 0 }}>A thank-you for supporting the Desk Lit, for 30 days per support. It gives no XP, deskbits, rank or access inside Debbie.</p>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}

import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { invokeFunction } from "../../lib/supabaseClient";
import { whenManila } from "../../lib/adminLog";

// Trophies, starting with Beta Tester (design: Debbie | Admin and back-end views, Trophies). Admins only (admin-trophies checks that on every call).
// One list, one preview, one reason: paste members or Discord IDs, preview what will happen to each line, then grant. Nothing is saved until Grant trophy.
// A Discord ID with no Debbie account yet waits and attaches at first sign-in. A repeat of the same trophy and round is refused by the database.
// Founding Member is not here (it comes from a Foundie claim). The round label and the reason are admin-only; the shelf shows the trophy and its count only.
// Taking a grant back keeps both entries in the Admin log. Differences from the design: a "Preview first" button (the preview is a server check, so it
// runs on request, not on every keystroke), and the Take back panel opens in place. Trophy art is placeholder v0.

type TrophyDef = { key: string; name: string; label_fmt: string | null };
type Overview = { trophies: TrophyDef[]; granted: number; waiting: number; rounds: number };
type PRow = { entry: string; status: string; name: string | null };
type Grant = { key: string; trophy: string; round: string; at: string; waiting: boolean };
type MemberGrants = { name: string | null; user_id: string | null; discord_id: string | null; grants: Grant[] };
type Hit = { id: string; name: string; state: "member" | "left" };

const FOUND_AS: Record<string, string> = {
  will_grant: "Member with account", already: "Member with account", held: "In the server, no Debbie account yet", already_held: "In the server, no Debbie account yet",
  not_in_server: "Not in the server", not_found: "No member with that name", ambiguous: "More than one member with that name", unchecked: "Discord could not be checked",
};
const RESULT: Record<string, { text: string; ok: boolean }> = {
  will_grant: { text: "Will be granted", ok: true }, already: { text: "Already has this round, skipped", ok: false },
  held: { text: "Held until first sign-in", ok: false }, already_held: { text: "Already waiting, skipped", ok: false },
  not_in_server: { text: "Not found, skipped", ok: false }, not_found: { text: "Not found, skipped", ok: false },
  ambiguous: { text: "Unclear, skipped", ok: false }, unchecked: { text: "Could not check, skipped", ok: false },
};
const isId = (s: string) => /^\d{15,25}$/.test(s.trim());
const entryText = (s: string) => (isId(s) ? `Discord ID ending ${s.trim().slice(-4)}` : s);
const lines = (t: string) => t.split("\n").map((x) => x.trim()).filter(Boolean);
const SearchIcon = () => (
  <svg width="20" height="20" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square" aria-hidden="true" style={{ flex: "none", display: "block" }}>
    <circle cx="8" cy="8" r="4.5" /><path d="M11.5 11.5L15 15" />
  </svg>
);

function TakeBack({ defs, onDone }: { defs: TrophyDef[]; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [mg, setMg] = useState<MemberGrants | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  async function load(body: { user_id?: string; discord_id?: string }) {
    setError(null);
    const { data, error: err } = await invokeFunction<MemberGrants>("admin-trophies", { action: "member_grants", ...body });
    if (err) { setError(err); setMg(null); } else setMg(data);
  }
  async function find(e: FormEvent) {
    e.preventDefault(); setNote(null); setError(null);
    if (isId(q)) { setHits(null); await load({ discord_id: q.trim() }); return; }
    if (q.trim().length < 2) return;
    const { data, error: err } = await invokeFunction<{ members: Hit[] }>("admin-money", { action: "search", q: q.trim() });
    if (err) setError(err); else { setHits(data?.members ?? []); setMg(null); }
  }
  async function revoke(g: Grant) {
    if (!mg) return;
    setBusy(true); setError(null);
    const { error: err } = await invokeFunction("admin-trophies", { action: "revoke", user_id: mg.user_id ?? undefined, discord_id: mg.discord_id ?? undefined, key: g.key, round: g.round, reason: reason.trim() });
    setBusy(false);
    if (err) { setError(err); return; }
    setNote("Taken back and recorded."); setReason("");
    await load(mg.user_id ? { user_id: mg.user_id } : { discord_id: mg.discord_id ?? "" });
    onDone();
  }
  const why = reason.trim().length >= 3;
  void defs;
  return (
    <section className="card stack" style={{ gap: 10 }} aria-labelledby="tr-back">
      <h2 id="tr-back" className="t-h3" style={{ margin: 0 }}>Take a trophy back</h2>
      <p style={{ margin: 0 }}>A wrong grant is removed with a reason. The count updates and the history keeps both entries.</p>
      {!open ? (
        <button type="button" className="btn btn-secondary" onClick={() => setOpen(true)}>Take back a grant</button>
      ) : (
        <div className="stack" style={{ gap: 10 }}>
          <form onSubmit={(e) => void find(e)} className="stack" style={{ gap: 6 }}>
            <label htmlFor="tr-bfind" style={{ fontWeight: 700 }}>Member or Discord ID</label>
            <div className="adm-search">
              <input id="tr-bfind" type="text" className="adm-search__input" maxLength={60} autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} />
              <button type="submit" className="adm-search__btn" disabled={q.trim().length < 2} aria-label="Find"><SearchIcon /></button>
            </div>
          </form>
          {hits && (hits.length === 0 ? <p className="t-body-sm text-muted" style={{ margin: 0 }}>No one found.</p> : (
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 6 }}>
              {hits.map((h) => <li key={h.id}><button type="button" className="adm-hit" onClick={() => void load({ user_id: h.id })}><b>{h.name}</b></button></li>)}
            </ul>
          ))}
          {mg && (
            <div className="stack" style={{ gap: 8 }}>
              <p style={{ margin: 0 }}>Grants for <b>{mg.name ?? `Discord ID ending ${(mg.discord_id ?? "").slice(-4)}`}</b>{mg.discord_id ? " (not signed in yet)" : ""}:</p>
              {mg.grants.length === 0 ? <p className="t-body-sm text-muted" style={{ margin: 0 }}>No trophies granted.</p> : (
                <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid" }}>
                  {mg.grants.map((g) => (
                    <li key={`${g.key}-${g.round}`} className="row-between" style={{ gap: 8, padding: "8px 0", borderTop: "1px solid var(--color-border)", flexWrap: "wrap" }}>
                      <span><b>{g.trophy}</b> · {g.round}{g.waiting ? " · waiting for sign-in" : ""}<span className="t-body-sm text-muted"> · {whenManila(g.at)}</span></span>
                      <button type="button" className="btn btn-secondary btn-sm" disabled={!why || busy} title={why ? undefined : "Add a reason first"} onClick={() => void revoke(g)}>Take back</button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="field" style={{ margin: 0 }}>
                <label htmlFor="tr-bwhy">Reason (required)</label>
                <textarea id="tr-bwhy" rows={2} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
              </div>
            </div>
          )}
          {error && <p role="alert" className="t-body-sm" style={{ margin: 0 }}>{error}</p>}
          {note && <p role="status" className="t-body-sm" style={{ margin: 0 }}>{note}</p>}
          <div><button type="button" className="btn btn-secondary btn-sm" onClick={() => { setOpen(false); setQ(""); setHits(null); setMg(null); setReason(""); setError(null); setNote(null); }}>Close</button></div>
        </div>
      )}
    </section>
  );
}

export default function AdminTrophiesPage() {
  const [key, setKey] = useState("beta_tester");
  const [ov, setOv] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [round, setRound] = useState("");
  const [text, setText] = useState("");
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<{ sig: string; rows: PRow[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [gerr, setGerr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const load = useCallback(async (k: string) => {
    const { data, error: err } = await invokeFunction<Overview>("admin-trophies", { action: "overview", key: k });
    if (err || !data) setError(err ?? "The trophies didn’t load."); else { setOv(data); setError(null); }
  }, []);
  useEffect(() => { void load(key); }, [load, key]);

  const entries = lines(text);
  const sig = JSON.stringify([key, round.trim(), entries]);
  const fresh = preview?.sig === sig ? preview : null;
  const grantable = fresh ? fresh.rows.filter((r) => r.status === "will_grant" || r.status === "held").length : 0;
  const def = ov?.trophies.find((t) => t.key === key);
  const canPreview = entries.length >= 1 && entries.length <= 50 && round.trim().length >= 1 && !busy;
  const canGrant = !!fresh && grantable > 0 && reason.trim().length >= 3 && !busy;

  async function runPreview() {
    setBusy(true); setGerr(null); setDone(null);
    const { data, error: err } = await invokeFunction<{ rows: PRow[] }>("admin-trophies", { action: "preview", key, round: round.trim(), entries });
    setBusy(false);
    if (err) setGerr(err); else setPreview({ sig, rows: data?.rows ?? [] });
  }
  async function grant() {
    setBusy(true); setGerr(null);
    const { data, error: err } = await invokeFunction<{ granted: number; held: number; skipped: number }>("admin-trophies", { action: "grant", key, round: round.trim(), entries, reason: reason.trim() });
    setBusy(false);
    if (err) { setGerr(err); return; }
    setDone(`Granted to ${data?.granted ?? 0}, held for sign-in ${data?.held ?? 0}, skipped ${data?.skipped ?? 0}.`);
    setPreview(null); setText(""); setReason(""); setRound("");
    void load(key);
  }
  const discard = () => { setRound(""); setText(""); setReason(""); setPreview(null); setGerr(null); setDone(null); };

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div>
        <p className="t-body-sm text-muted" style={{ margin: 0, fontWeight: 700, letterSpacing: "0.04em" }}>ADMIN · BETA LAUNCH GRANTS</p>
        <h1 style={{ margin: "2px 0 0" }}>Trophies, starting with Beta Tester</h1>
        <p className="text-muted" style={{ margin: "4px 0 0", maxWidth: "62ch" }}>
          Give a Brag Shelf trophy to a member, or to a Discord ID that has not signed in yet. It appears on the shelf when they sign in.
        </p>
        <div style={{ marginTop: 8 }}><span className="badge">Admin only</span></div>
      </div>

      {error && !ov ? (
        <section className="card"><p role="alert" style={{ margin: 0 }}>{error}</p><button type="button" className="btn btn-sm" style={{ marginTop: 8 }} onClick={() => void load(key)}>Try again</button></section>
      ) : !ov ? (
        <section className="card" aria-busy="true"><p className="text-muted" style={{ margin: 0 }}>Loading…</p></section>
      ) : (
        <div className="adm-df">
          <div className="stack" style={{ gap: 16, minWidth: 0 }}>
            <div className="adm-tiers">
              <div className="card adm-tile"><span className="t-body-sm text-muted" style={{ fontWeight: 700, letterSpacing: "0.04em" }}>GRANTED</span><div className="adm-tile__count">{ov.granted}</div><span className="t-body-sm text-muted">{def?.name ?? ""}</span></div>
              <div className="card adm-tile"><span className="t-body-sm text-muted" style={{ fontWeight: 700, letterSpacing: "0.04em" }}>WAITING FOR SIGN-IN</span><div className="adm-tile__count">{ov.waiting}</div><span className="t-body-sm text-muted">Discord IDs</span></div>
              <div className="card adm-tile"><span className="t-body-sm text-muted" style={{ fontWeight: 700, letterSpacing: "0.04em" }}>ROUNDS</span><div className="adm-tile__count">{ov.rounds}</div>
                <span className="t-body-sm text-muted">{def?.label_fmt ? `someone in all of them shows as “${def.label_fmt.replace("{n}", String(Math.max(ov.rounds, 1)))}” on the shelf` : "this trophy has no count label"}</span></div>
            </div>

            <section className="card stack" style={{ gap: 8 }} aria-labelledby="tr-prev">
              <h2 id="tr-prev" className="t-body" style={{ margin: 0, fontWeight: 700 }}>Preview before anything is granted</h2>
              {!fresh ? (
                <p className="text-muted" style={{ margin: 0 }}>{preview ? "The list changed since the last preview. Preview again before granting." : "Fill in the round and the list, then choose Preview first. Nothing is saved by a preview."}</p>
              ) : (
                <div style={{ overflowX: "auto" }}>
                  <table className="adm-table">
                    <thead><tr><th scope="col">ENTRY</th><th scope="col">FOUND AS</th><th scope="col">RESULT</th></tr></thead>
                    <tbody>
                      {fresh.rows.map((r) => (
                        <tr key={r.entry}>
                          <td style={{ fontWeight: 700 }}>{r.name && !isId(r.entry) ? r.name : entryText(r.entry)}</td>
                          <td>{FOUND_AS[r.status] ?? r.status}</td>
                          <td><span className={RESULT[r.status]?.ok ? "badge" : "badge badge-neutral"}>{RESULT[r.status]?.text ?? r.status}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {fresh && <p className="t-body-sm text-muted" style={{ margin: 0 }}>{grantable} of {fresh.rows.length} will be granted or held. The rest are skipped and nothing is changed for them.</p>}
            </section>
          </div>

          <div className="stack" style={{ gap: 16, minWidth: 0 }}>
            <form className="card stack" style={{ gap: 12 }} onSubmit={(e) => e.preventDefault()} aria-labelledby="tr-grant">
              <div className="row-between" style={{ gap: 8 }}><h2 id="tr-grant" className="t-h3" style={{ margin: 0 }}>Grant a trophy</h2><span className="badge">Admin</span></div>
              <div className="field" style={{ margin: 0 }}>
                <label htmlFor="tr-key">Trophy</label>
                <select id="tr-key" value={key} onChange={(e) => { setKey(e.target.value); setPreview(null); }}>
                  {ov.trophies.map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}
                </select>
                <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>From the Brag Shelf trophies (placeholder art v0). Founding Member is not here: it comes from a Foundie claim.</p>
              </div>
              <div className="field" style={{ margin: 0 }}>
                <label htmlFor="tr-round">Round or label</label>
                <input id="tr-round" type="text" maxLength={60} value={round} onChange={(e) => setRound(e.target.value)} />
                <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>Stored with the grant. One grant per trophy and round. The shelf counts rounds.</p>
              </div>
              <div className="field" style={{ margin: 0 }}>
                <label htmlFor="tr-list">Members or Discord IDs</label>
                <textarea id="tr-list" rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder="One per line" />
                <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>Paste a list, up to 50 lines. Names and IDs are matched on the server. {entries.length > 50 ? "That is more than 50 lines." : ""}</p>
              </div>
              <div className="row"><button type="button" className="btn btn-secondary btn-sm" disabled={!canPreview} onClick={() => void runPreview()}>{busy && !fresh ? "Checking…" : "Preview first"}</button></div>
              <div className="field" style={{ margin: 0 }}>
                <label htmlFor="tr-why">Reason (required)</label>
                <textarea id="tr-why" rows={3} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
                <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>Kept in the change history with your name. Do not write private details about a member.</p>
              </div>
              {gerr && <p role="alert" className="t-body-sm" style={{ margin: 0 }}>{gerr}</p>}
              {done && <p role="status" className="t-body-sm" style={{ margin: 0 }}>{done}</p>}
              <div className="row" style={{ gap: 8 }}>
                <button type="button" className="btn btn-sm" disabled={!canGrant} title={fresh ? undefined : "Preview first"} onClick={() => void grant()}>{busy && fresh ? "Granting…" : "Grant trophy"}</button>
                <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={discard}>Discard</button>
              </div>
            </form>
            <TakeBack defs={ov.trophies} onDone={() => void load(key)} />
          </div>
        </div>
      )}
    </div>
  );
}

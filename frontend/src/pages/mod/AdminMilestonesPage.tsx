import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Link } from "react-router-dom";
import { invokeFunction } from "../../lib/supabaseClient";
import { whenManila } from "../../lib/adminLog";

// Milestones and Keepsakes (design: Debbie | Admin and back-end views, Milestone and Keepsake values). Admins only; admin-economy checks that on every call.
// The list is read from the database (migration 0110): Keepsake steps (bronze, silver, gold), stamps and buddies, with counts of who earned them, never who.
// What a Keepsake step pays is the reward rule with the same key as the step, so XP, deskbits and on/off are saved through the existing admin-economy "rule"
// action: a save raises the rule version and reaches only future earners. Thresholds, names and wording ship with a release and are not editable here.
// Stamps and buddies are read-only. Nothing here reverses an earned milestone; that is Rewards and corrections.

type Step = { step_key: string; tier: "bronze" | "silver" | "gold"; threshold: number; earned: number };
type Card = { key: string; category: string; name: string; counts_text: string; is_live: boolean; steps: Step[] };
type Stamp = { key: string; name: string; earned_line: string; is_live: boolean; earned: number };
type Buddy = { key: string; name: string; hint: string | null; owned: number };
type Milestones = { cards: Card[]; stamps: Stamp[]; buddies: Buddy[] };
type Rule = { event_type: string; label: string; xp: number; deskbits: number; daily_cap_count: number | null; is_active: boolean; version: number };
type HistoryRow = { at: string; actor: string | null; action: string; reason: string | null; details: Record<string, unknown> };
type Econ = { rules: Rule[]; history: HistoryRow[] };
type RuleReply = { ok: boolean; conflict?: boolean; current?: { xp?: number; deskbits?: number; active?: boolean } | null; last?: { actor: string | null; at: string; reason: string | null } | null };

type Kind = "keepsake" | "stamp" | "buddy";
type Row = {
  id: string; kind: Kind; name: string; rule: string; reward: string; status: "Active" | "Off" | "Not live"; earned: number;
  stepKey?: string; line?: string;
};
const KIND_LABEL: Record<Kind, string> = { keepsake: "Keepsake", stamp: "Stamp", buddy: "Buddy" };
const TIER: Record<string, string> = { bronze: "Bronze", silver: "Silver", gold: "Gold" };
const num = (n: number) => n.toLocaleString("en-PH");

function RulePanel({ r, label, onDone }: { r: Rule; label: string; onDone: () => void }) {
  const [xp, setXp] = useState(String(r.xp));
  const [db, setDb] = useState(String(r.deskbits));
  const [active, setActive] = useState(r.is_active);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<RuleReply | null>(null);
  const nx = Number(xp), nb = Number(db);
  const valid = xp !== "" && db !== "" && Number.isInteger(nx) && Number.isInteger(nb) && nx >= 0 && nx <= 1000 && nb >= 0 && nb <= 5000;
  const changed = nx !== r.xp || nb !== r.deskbits || active !== r.is_active;
  const ok = valid && changed && reason.trim().length >= 3 && !busy;

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!ok) return;
    setBusy(true);
    setError(null);
    const { data, error: err } = await invokeFunction<RuleReply>("admin-economy", {
      action: "rule", event_type: r.event_type, xp: nx, deskbits: nb, cap: r.daily_cap_count, active,
      expected: { xp: r.xp, deskbits: r.deskbits, cap: r.daily_cap_count, active: r.is_active }, reason: reason.trim(),
    });
    setBusy(false);
    if (err) setError(err);
    else if (data?.conflict) setConflict(data);
    else onDone();
  }

  return (
    <form className="card stack" style={{ gap: 12 }} onSubmit={(e) => void save(e)} aria-labelledby="ms-edit-h">
      <div className="row-between" style={{ gap: 8 }}>
        <h2 id="ms-edit-h" className="t-h3" style={{ margin: 0 }}>Edit: {label}</h2>
        <span className="badge">Admin</span>
      </div>
      <div className="field" style={{ margin: 0 }}>
        <label htmlFor="ms-xp">Buddy XP reward</label>
        <input id="ms-xp" type="number" inputMode="numeric" min={0} max={1000} step={1} value={xp} onChange={(e) => setXp(e.target.value)} />
        <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>From 0 to 1,000. Changing it affects people who have not earned it yet. Earned stays earned.</p>
      </div>
      <div className="field" style={{ margin: 0 }}>
        <label htmlFor="ms-db">deskbits reward</label>
        <input id="ms-db" type="number" inputMode="numeric" min={0} max={5000} step={1} value={db} onChange={(e) => setDb(e.target.value)} />
        <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>From 0 to 5,000.</p>
      </div>
      <label className="row" style={{ gap: 8, alignItems: "center" }}>
        <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Active
      </label>
      <p className="t-body-sm text-muted" style={{ margin: 0 }}>Switching it off stops new payouts. Nobody loses what they already earned. Rule version {r.version} becomes {r.version + 1} on save.</p>
      <div className="field" style={{ margin: 0 }}>
        <label htmlFor="ms-why">Reason (required)</label>
        <textarea id="ms-why" rows={3} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
        <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>Kept in the change history with your name. Do not write private details about a member.</p>
      </div>
      {conflict && (
        <div role="alert" className="card stack" style={{ gap: 6 }}>
          <b>Someone changed this while you had it open. Nothing was saved.</b>
          <span className="t-body-sm">Now: {String(conflict.current?.xp)} XP / {String(conflict.current?.deskbits)} deskbits{conflict.current?.active ? "" : " (off)"}</span>
          <span className="t-body-sm">You were setting: {nx} XP / {nb} deskbits{active ? "" : " (off)"}</span>
          {conflict.last && <span className="t-body-sm text-muted">Last change: {conflict.last.actor ?? "an Admin"}, {whenManila(conflict.last.at)}{conflict.last.reason ? ` (“${conflict.last.reason}”)` : ""}</span>}
          <div><button type="button" className="btn btn-sm" onClick={onDone}>Show the latest and review</button></div>
        </div>
      )}
      {error && <p role="alert" className="t-body-sm" style={{ margin: 0 }}>{error}</p>}
      <div className="row" style={{ gap: 8 }}>
        <button type="submit" className="btn btn-sm" disabled={!ok}>{busy ? "Saving…" : "Save change"}</button>
        <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => { setXp(String(r.xp)); setDb(String(r.deskbits)); setActive(r.is_active); setReason(""); setError(null); setConflict(null); }}>Discard</button>
      </div>
    </form>
  );
}

function History({ r, rows }: { r: Rule; rows: HistoryRow[] }) {
  const mine = rows.filter((h) => h.action === "economy_rule" && (h.details.rule === r.event_type || h.details.label === r.label));
  return (
    <section className="card stack" style={{ gap: 10 }} aria-labelledby="ms-hist">
      <h2 id="ms-hist" className="t-h3" style={{ margin: 0 }}>Change history</h2>
      {mine.length === 0 ? (
        <p className="t-body-sm text-muted" style={{ margin: 0 }}>No changes yet. The latest 40 economy changes are kept.</p>
      ) : (
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid" }}>
          {mine.map((h, i) => {
            const b = h.details.before as Record<string, unknown> | undefined;
            const a = h.details.after as Record<string, unknown> | undefined;
            const parts: string[] = [];
            if (b?.xp !== a?.xp) parts.push(`XP ${String(b?.xp)} to ${String(a?.xp)}`);
            if (b?.deskbits !== a?.deskbits) parts.push(`deskbits ${String(b?.deskbits)} to ${String(a?.deskbits)}`);
            if (b?.active !== a?.active) parts.push(a?.active ? "Switched on" : "Switched off");
            return (
              <li key={i} style={{ padding: "10px 0", borderTop: i ? "1px solid var(--color-border)" : "none" }}>
                <div className="t-body-sm text-muted">{whenManila(h.at)} · {h.actor ?? "An Admin"}</div>
                <div style={{ fontWeight: 700 }}>{parts.join(", ") || "Changed"}</div>
                {h.reason && <div className="t-body-sm text-muted">Reason: {h.reason}</div>}
              </li>
            );
          })}
        </ul>
      )}
      <p className="t-body-sm text-muted" style={{ margin: 0 }}>Entries cannot be edited or removed. An undo is a new entry.</p>
    </section>
  );
}

export default function AdminMilestonesPage() {
  const [ms, setMs] = useState<Milestones | null>(null);
  const [econ, setEcon] = useState<Econ | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Kind | "all">("all");
  const [picked, setPicked] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [m, e] = await Promise.all([
      invokeFunction<Milestones>("admin-economy", { action: "milestones" }),
      invokeFunction<Econ>("admin-economy", { action: "get" }),
    ]);
    if (m.error || !m.data) setError(m.error ?? "The list didn’t load.");
    else { setMs(m.data); setError(null); }
    if (e.data) setEcon(e.data);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const ruleOf = (k: string) => econ?.rules.find((r) => r.event_type === k) ?? null;
  const rows: Row[] = [];
  for (const c of ms?.cards ?? []) {
    for (const s of c.steps) {
      const r = ruleOf(s.step_key);
      rows.push({
        id: s.step_key, kind: "keepsake", name: `${c.name} · ${TIER[s.tier] ?? s.tier}`, rule: `${num(s.threshold)} · ${c.counts_text}`,
        reward: r ? `${r.xp} XP${r.deskbits ? `, ${num(r.deskbits)} deskbits` : ""}` : "Not loaded",
        status: !c.is_live ? "Not live" : r && !r.is_active ? "Off" : "Active", earned: s.earned, stepKey: s.step_key,
      });
    }
  }
  for (const s of ms?.stamps ?? []) rows.push({ id: `stamp:${s.key}`, kind: "stamp", name: s.name, rule: s.earned_line, reward: "Stamp", status: s.is_live ? "Active" : "Not live", earned: s.earned });
  for (const b of ms?.buddies ?? []) rows.push({ id: `buddy:${b.key}`, kind: "buddy", name: b.name, rule: b.hint ?? "Hint not shown while locked", reward: "A buddy", status: "Active", earned: b.owned });

  const shown = rows.filter((r) => filter === "all" || r.kind === filter);
  const it = rows.find((r) => r.id === picked) ?? null;
  const rule = it?.stepKey ? ruleOf(it.stepKey) : null;

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div>
        <p className="t-body-sm text-muted" style={{ margin: 0, fontWeight: 700, letterSpacing: "0.04em" }}>ADMIN · CONTENT AND CONFIG</p>
        <h1 style={{ margin: "2px 0 0" }}>Milestone and Keepsake values</h1>
        <p className="text-muted" style={{ margin: "4px 0 0", maxWidth: "62ch" }}>What each milestone needs and what it pays. A value change only reaches people who have not earned it yet.</p>
      </div>

      {error && !ms ? (
        <section className="card">
          <p role="alert" style={{ margin: 0 }}>{error}</p>
          <button type="button" className="btn btn-sm" style={{ marginTop: 8 }} onClick={() => void load()}>Try again</button>
        </section>
      ) : !ms ? (
        <section className="card" aria-busy="true"><p className="text-muted" style={{ margin: 0 }}>Loading…</p></section>
      ) : (
        <div className="adm-df">
          <div className="stack" style={{ gap: 16, minWidth: 0 }}>
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }} role="group" aria-label="Filter by kind">
              {([["all", "All"], ["keepsake", "Keepsake"], ["stamp", "Stamp"], ["buddy", "Buddy"]] as const).map(([k, label]) => (
                <button key={k} type="button" className={`adm-chip${filter === k ? " adm-chip--on" : ""}`} aria-pressed={filter === k} onClick={() => setFilter(k)}>{label}</button>
              ))}
            </div>

            <section className="card stack" style={{ gap: 8 }} aria-labelledby="ms-h">
              <h2 id="ms-h" className="t-body" style={{ margin: 0, fontWeight: 700 }}>Milestones and Keepsakes · {shown.length} of {rows.length} shown</h2>
              <div style={{ overflowX: "auto" }}>
                <table className="adm-table">
                  <thead><tr><th scope="col">MILESTONE</th><th scope="col">KIND</th><th scope="col">RULE</th><th scope="col">REWARD</th><th scope="col">STATUS</th></tr></thead>
                  <tbody>
                    {shown.map((r) => (
                      <tr key={r.id} className={picked === r.id ? "adm-row--on" : undefined}>
                        <td><button type="button" className="adm-linkbtn" aria-pressed={picked === r.id} onClick={() => setPicked(r.id)}>{r.name}</button></td>
                        <td>{KIND_LABEL[r.kind]}</td>
                        <td>{r.rule}</td>
                        <td>{r.reward}</td>
                        <td><span className={r.status === "Active" ? "badge" : "badge badge-neutral"}>{r.status}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="card stack" style={{ gap: 4, background: "var(--color-warning-soft)" }}>
              <h2 className="t-body" style={{ margin: 0, fontWeight: 700 }}>Budget check not possible yet</h2>
              <p className="t-body-sm" style={{ margin: 0 }}>The level equivalents in the milestones draft used an older placeholder curve. Total Keepsake XP cannot be turned into “levels” until the curve is adopted, so this page shows no level figure.</p>
            </section>
            <section className="card stack" style={{ gap: 4, background: "var(--color-bg-alt)" }}>
              <h2 className="t-body" style={{ margin: 0, fontWeight: 700 }}>Names must be generic</h2>
              <p className="t-body-sm" style={{ margin: 0 }}>The Brag Shelf and Buddybook show these names. A name or description may not mention anything a member wrote or did privately.</p>
            </section>
          </div>

          <div className="stack" style={{ gap: 16, minWidth: 0 }}>
            {it && rule ? (
              <>
                <RulePanel key={`${rule.event_type}-${rule.version}`} r={rule} label={it.name} onDone={() => void load()} />
                {econ && <History r={rule} rows={econ.history} />}
              </>
            ) : it ? (
              <section className="card stack" style={{ gap: 8 }}>
                <div className="row-between" style={{ gap: 8 }}>
                  <h2 className="t-h3" style={{ margin: 0 }}>{it.name}</h2>
                  <span className="badge badge-neutral">Read-only</span>
                </div>
                <dl className="adm-facts">
                  <div className="adm-fact"><dt>Kind</dt><dd>{KIND_LABEL[it.kind]}</dd></div>
                  <div className="adm-fact"><dt>{it.kind === "buddy" ? "Hint" : "Earned line"}</dt><dd>{it.rule}</dd></div>
                  <div className="adm-fact"><dt>{it.kind === "buddy" ? "Owned by" : "Earned by"}</dt><dd>{num(it.earned)} {it.earned === 1 ? "member" : "members"}</dd></div>
                </dl>
                <p className="t-body-sm text-muted" style={{ margin: 0 }}>Stamps and buddies have no deskbit or XP value to edit here. Counts only, never who.</p>
              </section>
            ) : (
              <section className="card"><p className="text-muted" style={{ margin: 0 }}>Pick a row to see it. Keepsake steps can have their XP and deskbits changed; the rule, names and wording ship with a release.</p></section>
            )}
            {it && rule && (
              <p className="t-body-sm text-muted" style={{ margin: 0 }}>
                Rule: {it.rule}. Earned by {num(it.earned)} {it.earned === 1 ? "member" : "members"} so far (counts only). The threshold and name are not editable here.
              </p>
            )}
            <section className="card stack" style={{ gap: 6 }}>
              <div className="row-between" style={{ gap: 8 }}>
                <h2 className="t-h3" style={{ margin: 0 }}>Undoing an earned milestone</h2>
                <span className="badge badge-neutral">Next step</span>
              </div>
              <p className="t-body-sm" style={{ margin: 0 }}>
                Reversing a grant is in the <Link to="/admin/rewards">Reward ledger</Link>, not here. A reversed milestone takes its Brag Shelf placement away and puts only the affected avatar slot back to a base default.
              </p>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}

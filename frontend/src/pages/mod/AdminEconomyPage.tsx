import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { invokeFunction } from "../../lib/supabaseClient";

// Admin tools: economy settings (switches, daily XP ceiling, what activities pay, Desk Finds prices). Admins only.
// Decided in claude/Debbie_Admin_Decisions_2026-12-01.md. Checked on the server (admin-economy function).
// Every change needs a short reason and is recorded with the Admin's name, with before and after values.
// Changes apply to FUTURE payouts and purchases only; past ones keep the values they were paid under.

type Settings = { earning_enabled: boolean; shop_enabled: boolean; daily_xp_ceiling: number };
type Rule = {
  event_type: string; label: string; xp: number; deskbits: number; cap_group: string | null;
  daily_cap_count: number | null; is_active: boolean; ceiling_exempt: boolean; version: number;
};
type Item = { key: string; name: string; category: string; tier: string; price: number; is_active: boolean };
type HistoryRow = { at: string; actor: string | null; action: string; reason: string | null; details: Record<string, unknown> };
type Data = { settings: Settings; rules: Rule[]; items: Item[]; history: HistoryRow[] };

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

type Props = { onDone: () => void };

// A save against old values is refused by the server and answered with the current values (HTTP 200, conflict: true).
type Conflict = { current: Record<string, unknown> | null; last: { actor: string | null; at: string; reason: string | null } | null };
type SaveReply = { ok: boolean; conflict?: boolean; current?: Record<string, unknown> | null; last?: Conflict["last"] };

function ConflictNotice({ now, mine, last, onReload }: { now: string; mine: string; last: Conflict["last"]; onReload: () => void }) {
  return (
    <div role="alert" className="card stack" style={{ gap: 6 }}>
      <b>Someone changed this while you had it open. Nothing was saved.</b>
      <span className="t-body-sm">Now: {now}</span>
      <span className="t-body-sm">You were setting: {mine}</span>
      {last && (
        <span className="t-body-sm text-muted">
          Last change: {last.actor ?? "an Admin"}, {whenFmt(last.at)}{last.reason ? ` (“${last.reason}”)` : ""}
        </span>
      )}
      <div><button type="button" className="btn btn-sm" onClick={onReload}>Show the latest and review</button></div>
    </div>
  );
}
const whenFmt = (iso: string) =>
  new Date(iso).toLocaleString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const onOff = (v: unknown) => (v ? "On" : "Off");

function ReasonField({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="field" style={{ margin: 0 }}>
      <label htmlFor={id}>Reason (needed, saved with your name)</label>
      <input id={id} type="text" maxLength={200} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function SwitchRow({ which, label, help, value, onDone }: Props & { which: "earning" | "shop"; label: string; help: string; value: boolean }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  async function go() {
    setBusy(true);
    setError(null);
    const { data, error: err } = await invokeFunction<SaveReply>("admin-economy", { action: "switch", which, value: !value, expected: value, reason: reason.trim() });
    setBusy(false);
    if (err) setError(err);
    else if (data?.conflict) setConflict({ current: data.current ?? null, last: data.last ?? null });
    else { setOpen(false); setReason(""); onDone(); }
  }
  return (
    <li className="stack" style={{ gap: 8 }}>
      <div className="row-between" style={{ flexWrap: "wrap", gap: 8 }}>
        <span><b>{label}</b>: <span className={value ? "badge" : "badge badge-neutral"}>{value ? "On" : "Off"}</span></span>
        {!open && <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(true)}>Turn {value ? "off" : "on"}…</button>}
      </div>
      <span className="t-body-sm text-muted">{help}</span>
      {open && (
        <div className="stack" style={{ gap: 8 }}>
          <ReasonField id={`sw-${which}`} value={reason} onChange={setReason} />
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn btn-sm" disabled={reason.trim().length < 3 || busy} onClick={() => void go()}>Confirm: turn {value ? "off" : "on"}</button>
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </div>
      )}
      {conflict && (
        <ConflictNotice now={onOff(conflict.current?.value)} mine={onOff(!value)} last={conflict.last}
          onReload={() => { setConflict(null); setOpen(false); setReason(""); onDone(); }} />
      )}
      {error && <p role="alert" className="t-body-sm" style={{ margin: 0 }}>{error}</p>}
    </li>
  );
}

function CeilingRow({ value, onDone }: Props & { value: number }) {
  const [v, setV] = useState(String(value));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const n = Number(v);
  const ok = v !== "" && Number.isInteger(n) && n >= 0 && n <= 2000 && n !== value && reason.trim().length >= 3;
  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { data, error: err } = await invokeFunction<SaveReply>("admin-economy", { action: "ceiling", value: n, expected: value, reason: reason.trim() });
    setBusy(false);
    if (err) setError(err);
    else if (data?.conflict) setConflict({ current: data.current ?? null, last: data.last ?? null });
    else { setReason(""); onDone(); }
  }
  return (
    <form className="stack" style={{ gap: 8 }} onSubmit={(e) => void save(e)}>
      <div className="field" style={{ margin: 0 }}>
        <label htmlFor="ec-ceiling">Daily XP ceiling (0 to 2000; most XP one member can earn in a community day)</label>
        <input id="ec-ceiling" type="number" min={0} max={2000} step={1} value={v} onChange={(e) => setV(e.target.value)} />
      </div>
      {n === 0 && <p className="t-body-sm" style={{ margin: 0 }}>At 0, activities that pay XP would pay nothing at all (deskbits too).</p>}
      <ReasonField id="ec-ceiling-why" value={reason} onChange={setReason} />
      <div><button type="submit" className="btn btn-sm" disabled={!ok || busy}>Save ceiling</button></div>
      {conflict && (
        <ConflictNotice now={String(conflict.current?.value)} mine={String(n)} last={conflict.last}
          onReload={() => { setConflict(null); onDone(); }} />
      )}
      {error && <p role="alert" className="t-body-sm" style={{ margin: 0 }}>{error}</p>}
    </form>
  );
}

function RuleCard({ r, onDone }: Props & { r: Rule }) {
  const [open, setOpen] = useState(false);
  const [xp, setXp] = useState(String(r.xp));
  const [bits, setBits] = useState(String(r.deskbits));
  const [cap, setCap] = useState(r.daily_cap_count === null ? "" : String(r.daily_cap_count));
  const [active, setActive] = useState(r.is_active);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const hasCap = r.cap_group !== null;
  const nx = Number(xp), nb = Number(bits), nc = Number(cap);
  const valid = xp !== "" && bits !== "" && Number.isInteger(nx) && nx >= 0 && nx <= 1000 && Number.isInteger(nb) && nb >= 0 && nb <= 5000
    && (!hasCap || (cap !== "" && Number.isInteger(nc) && nc >= 1 && nc <= 100));
  const changed = nx !== r.xp || nb !== r.deskbits || active !== r.is_active || (hasCap && nc !== r.daily_cap_count);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { data, error: err } = await invokeFunction<SaveReply>("admin-economy", {
      action: "rule", event_type: r.event_type, xp: nx, deskbits: nb, cap: hasCap ? nc : null, active,
      expected: { xp: r.xp, deskbits: r.deskbits, cap: r.daily_cap_count, active: r.is_active }, reason: reason.trim(),
    });
    setBusy(false);
    if (err) setError(err);
    else if (data?.conflict) setConflict({ current: data.current ?? null, last: data.last ?? null });
    else { setOpen(false); setReason(""); onDone(); }
  }

  return (
    <li className="card stack" style={{ gap: 6 }}>
      <div className="row-between" style={{ flexWrap: "wrap", gap: 8 }}>
        <span><b>{r.label}</b> <span className="t-body-sm text-muted">({r.event_type})</span> {!r.is_active && <span className="badge badge-neutral">Off</span>}</span>
        <span className="t-body-sm">
          {r.xp} XP · {r.deskbits} deskbits{hasCap ? ` · up to ${r.daily_cap_count}/day (shared group “${r.cap_group}”)` : ""}{r.ceiling_exempt ? " · outside the XP ceiling" : ""}
        </span>
      </div>
      {!open && (
        <div><button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(true)}>Edit…</button></div>
      )}
      {open && (
        <form className="stack" style={{ gap: 8 }} onSubmit={(e) => void save(e)}>
          <div className="row" style={{ gap: 12, flexWrap: "wrap" }}>
            <div className="field" style={{ margin: 0 }}>
              <label htmlFor={`r-xp-${r.event_type}`}>XP (0 to 1000)</label>
              <input id={`r-xp-${r.event_type}`} type="number" min={0} max={1000} step={1} value={xp} onChange={(e) => setXp(e.target.value)} />
            </div>
            <div className="field" style={{ margin: 0 }}>
              <label htmlFor={`r-db-${r.event_type}`}>Deskbits (0 to 5000)</label>
              <input id={`r-db-${r.event_type}`} type="number" min={0} max={5000} step={1} value={bits} onChange={(e) => setBits(e.target.value)} />
            </div>
            {hasCap && (
              <div className="field" style={{ margin: 0 }}>
                <label htmlFor={`r-cap-${r.event_type}`}>Paid per day (1 to 100)</label>
                <input id={`r-cap-${r.event_type}`} type="number" min={1} max={100} step={1} value={cap} onChange={(e) => setCap(e.target.value)} />
              </div>
            )}
          </div>
          <label className="row" style={{ gap: 8, alignItems: "center" }}>
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Pays out (uncheck to turn this activity’s rewards off)
          </label>
          <p className="t-body-sm text-muted" style={{ margin: 0 }}>Applies to future payouts only. Past payouts keep what they were paid.</p>
          <ReasonField id={`r-why-${r.event_type}`} value={reason} onChange={setReason} />
          <div className="row" style={{ gap: 8 }}>
            <button type="submit" className="btn btn-sm" disabled={!valid || !changed || reason.trim().length < 3 || busy}>Save</button>
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </form>
      )}
      {conflict && (
        <ConflictNotice
          now={`${String(conflict.current?.xp)} XP / ${String(conflict.current?.deskbits)} deskbits${hasCap ? ` / ${String(conflict.current?.cap)} per day` : ""}${conflict.current?.active ? "" : " (off)"}`}
          mine={`${nx} XP / ${nb} deskbits${hasCap ? ` / ${nc} per day` : ""}${active ? "" : " (off)"}`}
          last={conflict.last} onReload={() => { setConflict(null); onDone(); }} />
      )}
      {error && <p role="alert" className="t-body-sm" style={{ margin: 0 }}>{error}</p>}
    </li>
  );
}

function ItemCard({ it, onDone }: Props & { it: Item }) {
  const [open, setOpen] = useState(false);
  const [price, setPrice] = useState(String(it.price));
  const [active, setActive] = useState(it.is_active);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const np = Number(price);
  const valid = price !== "" && Number.isInteger(np) && np >= 1 && np <= 100000;
  const changed = np !== it.price || active !== it.is_active;

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { data, error: err } = await invokeFunction<SaveReply>("admin-economy", {
      action: "price", key: it.key, price: np, active, expected: { price: it.price, active: it.is_active }, reason: reason.trim(),
    });
    setBusy(false);
    if (err) setError(err);
    else if (data?.conflict) setConflict({ current: data.current ?? null, last: data.last ?? null });
    else { setOpen(false); setReason(""); onDone(); }
  }

  return (
    <li className="card stack" style={{ gap: 6 }}>
      <div className="row-between" style={{ flexWrap: "wrap", gap: 8 }}>
        <span><b>{it.name}</b> <span className="t-body-sm text-muted">({it.category}, {it.tier})</span> {!it.is_active && <span className="badge badge-neutral">Off the shelf</span>}</span>
        <span className="t-body-sm">{it.price} deskbits</span>
      </div>
      {!open && <div><button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(true)}>Edit…</button></div>}
      {open && (
        <form className="stack" style={{ gap: 8 }} onSubmit={(e) => void save(e)}>
          <div className="field" style={{ margin: 0 }}>
            <label htmlFor={`i-p-${it.key}`}>Price (1 to 100,000)</label>
            <input id={`i-p-${it.key}`} type="number" min={1} max={100000} step={1} value={price} onChange={(e) => setPrice(e.target.value)} />
          </div>
          <label className="row" style={{ gap: 8, alignItems: "center" }}>
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> On the shelf (uncheck to hide it; members who own it keep it)
          </label>
          <p className="t-body-sm text-muted" style={{ margin: 0 }}>Applies to future purchases only. Past purchases keep what was paid.</p>
          <ReasonField id={`i-why-${it.key}`} value={reason} onChange={setReason} />
          <div className="row" style={{ gap: 8 }}>
            <button type="submit" className="btn btn-sm" disabled={!valid || !changed || reason.trim().length < 3 || busy}>Save</button>
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </form>
      )}
      {conflict && (
        <ConflictNotice
          now={`${String(conflict.current?.price)} deskbits${conflict.current?.active ? "" : " (off the shelf)"}`}
          mine={`${np} deskbits${active ? "" : " (off the shelf)"}`}
          last={conflict.last} onReload={() => { setConflict(null); onDone(); }} />
      )}
      {error && <p role="alert" className="t-body-sm" style={{ margin: 0 }}>{error}</p>}
    </li>
  );
}

function describe(h: HistoryRow): string {
  const d = h.details as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const b = d.before as Record<string, unknown> | undefined;
  const a = d.after as Record<string, unknown> | undefined;
  switch (h.action) {
    case "economy_switch": return `Turned ${d.which === "earning" ? "earning" : "the shop"} ${d.after ? "on" : "off"}`;
    case "economy_ceiling": return `Daily XP ceiling ${String(d.before)} → ${String(d.after)}`;
    case "economy_rule":
      return `${String(d.label ?? d.rule)}: ${String(b?.xp)} XP / ${String(b?.deskbits)} deskbits${b?.active ? "" : " (off)"} → ${String(a?.xp)} XP / ${String(a?.deskbits)} deskbits${a?.active ? "" : " (off)"}`
        + (b?.cap !== a?.cap ? `, per day ${String(b?.cap)} → ${String(a?.cap)}` : "");
    case "economy_price":
      return `${String(d.name ?? d.item)}: ${String(b?.price)} → ${String(a?.price)} deskbits${b?.active === a?.active ? "" : a?.active ? " (back on the shelf)" : " (off the shelf)"}`;
    default: return h.action;
  }
}

export default function AdminEconomyPage() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data: d, error: err } = await invokeFunction<Data>("admin-economy", { action: "get" });
    if (err || !d) setError(err ?? "The settings didn’t load.");
    else { setData(d); setError(null); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { document.title = "Economy settings · DeskBuddies"; }, []);

  const reload = () => void load();

  return (
    <div className="stack" style={{ gap: 20 }}>
        <div>
          <h1 style={{ margin: 0 }}>Economy settings</h1>
          <p className="text-muted" style={{ margin: "4px 0 0" }}>
            Admins only. Every change needs a reason and is saved with your name. Changes apply to future payouts and purchases; nothing already paid or bought is touched.
            Values that Rika hasn’t approved are provisional.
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
            <section aria-labelledby="ec-sw" className="card stack" style={{ gap: 14 }}>
              <h2 id="ec-sw" className="t-h2" style={{ margin: 0 }}>Switches</h2>
              <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 14 }}>
                <SwitchRow which="earning" label="Earning" value={data.settings.earning_enabled} onDone={reload}
                  help="The master switch. When off, nothing pays XP or deskbits anywhere (activity is still recorded)." />
                <SwitchRow which="shop" label="Desk Finds shop" value={data.settings.shop_enabled} onDone={reload}
                  help="When off, members can’t buy anything. What they own stays theirs." />
              </ul>
              <CeilingRow key={data.settings.daily_xp_ceiling} value={data.settings.daily_xp_ceiling} onDone={reload} />
            </section>

            <section aria-labelledby="ec-rules" className="stack" style={{ gap: 12 }}>
              <h2 id="ec-rules" className="t-h2" style={{ margin: 0 }}>What activities pay ({data.rules.length})</h2>
              <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 10 }}>
                {data.rules.map((r) => <RuleCard key={`${r.event_type}-${r.version}-${String(r.is_active)}`} r={r} onDone={reload} />)}
              </ul>
            </section>

            <section aria-labelledby="ec-items" className="stack" style={{ gap: 12 }}>
              <h2 id="ec-items" className="t-h2" style={{ margin: 0 }}>Desk Finds prices ({data.items.length})</h2>
              <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 10 }}>
                {data.items.map((it) => <ItemCard key={`${it.key}-${it.price}-${String(it.is_active)}`} it={it} onDone={reload} />)}
              </ul>
            </section>

            <section aria-labelledby="ec-hist" className="card stack" style={{ gap: 10 }}>
              <h2 id="ec-hist" className="t-h2" style={{ margin: 0 }}>Recent changes</h2>
              {data.history.length === 0 ? (
                <p className="text-muted" style={{ margin: 0 }}>No changes yet.</p>
              ) : (
                <ul style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 6 }}>
                  {data.history.map((h, i) => (
                    <li key={i} className="t-body-sm">
                      {when(h.at)} · <b>{h.actor ?? "An Admin"}</b> · {describe(h)}{h.reason ? ` — ${h.reason}` : ""}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
    </div>
  );
}

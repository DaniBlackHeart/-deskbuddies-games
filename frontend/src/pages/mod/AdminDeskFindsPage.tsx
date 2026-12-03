import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Link } from "react-router-dom";
import { invokeFunction } from "../../lib/supabaseClient";

// Desk Finds catalog and prices (design: Debbie | Admin and back-end views, Desk Finds catalog). Admins only; the admin-economy function
// checks that on every call. The browser never sets what a buyer pays: this page only asks the server to change a price or switch an item
// off the shelf, with a reason. A change applies to FUTURE purchases only. Owners keep what they have, even when an item is switched off.
// Name, category and tier are shown but not editable here: the server function only changes price and on/off, and artwork ships with a release.
// Tier ranges are a guide (the 24 Nov ladder, provisional). A price outside its tier's range is allowed, but the Admin must confirm it on purpose.

type Item = { key: string; name: string; category: string; tier: string; price: number; is_active: boolean };
type HistoryRow = { at: string; actor: string | null; action: string; reason: string | null; details: Record<string, unknown> };
type Data = { settings: { shop_enabled: boolean }; items: Item[]; history: HistoryRow[] };
type Conflict = { current: Record<string, unknown> | null; last: { actor: string | null; at: string; reason: string | null } | null };
type SaveReply = { ok: boolean; conflict?: boolean; current?: Record<string, unknown> | null; last?: Conflict["last"] };

const CATEGORIES: { key: string; label: string }[] = [
  { key: "accessories", label: "Desk Accessories" },
  { key: "comfort", label: "Comfort" },
  { key: "furniture", label: "Furniture" },
  { key: "showpieces", label: "Showpieces" },
  { key: "wardrobe", label: "Buddy Wardrobe" },
];
const TIERS: { key: string; label: string; card: string; min: number; max: number }[] = [
  { key: "small", label: "Small", card: "Small Finds", min: 600, max: 1400 },
  { key: "cozy", label: "Cozy", card: "Cozy Finds", min: 2250, max: 3750 },
  { key: "statement", label: "Statement", card: "Statement Finds", min: 6500, max: 9500 },
  { key: "showpiece", label: "Showpiece", card: "Showpieces", min: 19000, max: 21000 },
];
const catLabel = (k: string) => CATEGORIES.find((c) => c.key === k)?.label ?? k;
const tier = (k: string) => TIERS.find((t) => t.key === k);
const num = (n: number) => n.toLocaleString("en-PH");
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function EditPanel({ it, onDone }: { it: Item; onDone: () => void }) {
  const t = tier(it.tier);
  const [price, setPrice] = useState(String(it.price));
  const [active, setActive] = useState(it.is_active);
  const [reason, setReason] = useState("");
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const np = Number(price);
  const valid = price !== "" && Number.isInteger(np) && np >= 1 && np <= 100000;
  const outside = valid && !!t && (np < t.min || np > t.max);
  const changed = np !== it.price || active !== it.is_active;
  const ok = valid && changed && reason.trim().length >= 3 && (!outside || sure) && !busy;

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!ok) return;
    setBusy(true);
    setError(null);
    const { data, error: err } = await invokeFunction<SaveReply>("admin-economy", {
      action: "price", key: it.key, price: np, active, expected: { price: it.price, active: it.is_active }, reason: reason.trim(),
    });
    setBusy(false);
    if (err) setError(err);
    else if (data?.conflict) setConflict({ current: data.current ?? null, last: data.last ?? null });
    else onDone();
  }

  function discard() {
    setPrice(String(it.price));
    setActive(it.is_active);
    setReason("");
    setSure(false);
    setError(null);
    setConflict(null);
  }

  return (
    <form className="card stack" style={{ gap: 12 }} onSubmit={(e) => void save(e)} aria-labelledby="df-edit-h">
      <div className="row-between" style={{ gap: 8 }}>
        <h2 id="df-edit-h" className="t-h3" style={{ margin: 0 }}>Edit: {it.name}</h2>
        <span className="badge">Admin</span>
      </div>
      <div className="field" style={{ margin: 0 }}>
        <label htmlFor="df-name">Name</label>
        <input id="df-name" type="text" value={it.name} disabled readOnly />
      </div>
      <div className="field" style={{ margin: 0 }}>
        <label htmlFor="df-cat">Category</label>
        <input id="df-cat" type="text" value={catLabel(it.category)} disabled readOnly />
      </div>
      <div className="field" style={{ margin: 0 }}>
        <label htmlFor="df-tier">Tier</label>
        <input id="df-tier" type="text" value={t?.label ?? it.tier} disabled readOnly />
        <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>Name, category and tier come with the item. They are not editable here.</p>
      </div>
      <div className="field" style={{ margin: 0 }}>
        <label htmlFor="df-price">Price in deskbits</label>
        <input id="df-price" type="number" inputMode="numeric" min={1} max={100000} step={1} value={price} onChange={(e) => { setPrice(e.target.value); setSure(false); }} />
        <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>
          {t ? `Inside the ${t.label} range (${num(t.min)} to ${num(t.max)}). ` : ""}New purchases pay this. Anyone who owns it keeps it.
        </p>
      </div>
      {outside && t && (
        <label className="row" style={{ gap: 8, alignItems: "flex-start" }}>
          <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} style={{ marginTop: 3 }} />
          <span className="t-body-sm"><b>{num(np)}</b> is outside the {t.label} range ({num(t.min)} to {num(t.max)}). I mean to set it.</span>
        </label>
      )}
      <label className="row" style={{ gap: 8, alignItems: "center" }}>
        <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> In the shop (active)
      </label>
      <p className="t-body-sm text-muted" style={{ margin: 0 }}>Setting an item inactive hides it from the shop. People who own it still have it and can still use it.</p>
      <div className="field" style={{ margin: 0 }}>
        <label htmlFor="df-reason">Reason (required)</label>
        <textarea id="df-reason" rows={3} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
        <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>Kept in the change history with your name. Do not write private details about a member.</p>
      </div>
      {conflict && (
        <div role="alert" className="card stack" style={{ gap: 6 }}>
          <b>Someone changed this while you had it open. Nothing was saved.</b>
          <span className="t-body-sm">Now: {String(conflict.current?.price)} deskbits{conflict.current?.active ? "" : " (off the shelf)"}</span>
          <span className="t-body-sm">You were setting: {np} deskbits{active ? "" : " (off the shelf)"}</span>
          {conflict.last && <span className="t-body-sm text-muted">Last change: {conflict.last.actor ?? "an Admin"}, {when(conflict.last.at)}{conflict.last.reason ? ` (“${conflict.last.reason}”)` : ""}</span>}
          <div><button type="button" className="btn btn-sm" onClick={onDone}>Show the latest and review</button></div>
        </div>
      )}
      {error && <p role="alert" className="t-body-sm" style={{ margin: 0 }}>{error}</p>}
      <div className="row" style={{ gap: 8 }}>
        <button type="submit" className="btn btn-sm" disabled={!ok}>{busy ? "Saving…" : "Save change"}</button>
        <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={discard}>Discard</button>
      </div>
    </form>
  );
}

function History({ it, rows }: { it: Item; rows: HistoryRow[] }) {
  const mine = rows.filter((h) => h.action === "economy_price" && (h.details.item === it.key || h.details.name === it.name));
  return (
    <section className="card stack" style={{ gap: 10 }} aria-labelledby="df-hist-h">
      <h2 id="df-hist-h" className="t-h3" style={{ margin: 0 }}>Change history</h2>
      {mine.length === 0 ? (
        <p className="t-body-sm text-muted" style={{ margin: 0 }}>No changes yet. The latest 40 changes across the economy are kept.</p>
      ) : (
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid" }}>
          {mine.map((h, i) => {
            const b = h.details.before as Record<string, unknown> | undefined;
            const a = h.details.after as Record<string, unknown> | undefined;
            const parts: string[] = [];
            if (b?.price !== a?.price) parts.push(`Price ${num(Number(b?.price))} to ${num(Number(a?.price))}`);
            if (b?.active !== a?.active) parts.push(a?.active ? "Back in the shop" : "Taken off the shelf");
            return (
              <li key={i} style={{ padding: "10px 0", borderTop: i ? "1px solid var(--color-border)" : "none" }}>
                <div className="t-body-sm text-muted">{when(h.at)} · {h.actor ?? "An Admin"}</div>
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

export default function AdminDeskFindsPage() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cat, setCat] = useState<string>("all");
  const [picked, setPicked] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data: d, error: err } = await invokeFunction<Data>("admin-economy", { action: "get" });
    if (err || !d) setError(err ?? "The catalog didn’t load.");
    else { setData(d); setError(null); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const shown = data ? data.items.filter((i) => cat === "all" || i.category === cat) : [];
  const it = data?.items.find((i) => i.key === picked) ?? null;

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div>
        <p className="t-body-sm text-muted" style={{ margin: 0, fontWeight: 700, letterSpacing: "0.04em" }}>ADMIN · CONTENT AND CONFIG</p>
        <h1 style={{ margin: "2px 0 0" }}>Desk Finds catalog and prices</h1>
        <p className="text-muted" style={{ margin: "4px 0 0", maxWidth: "62ch" }}>
          The one price list behind the Desk Finds page and Decorate. The server reads prices from here at purchase; the browser never sends one.
        </p>
      </div>

      <div className="adm-tiers">
        {TIERS.map((t) => (
          <div key={t.key} className="card" style={{ padding: "12px 16px" }}>
            <div style={{ fontWeight: 700 }}>{t.card}</div>
            <div className="t-body-sm text-muted">{num(t.min)} to {num(t.max)}</div>
          </div>
        ))}
      </div>

      {error && !data ? (
        <section className="card">
          <p role="alert" style={{ margin: 0 }}>{error}</p>
          <button type="button" className="btn btn-sm" style={{ marginTop: 8 }} onClick={() => void load()}>Try again</button>
        </section>
      ) : !data ? (
        <section className="card" aria-busy="true"><p className="text-muted" style={{ margin: 0 }}>Loading…</p></section>
      ) : (
        <div className="adm-df">
          <div className="stack" style={{ gap: 16, minWidth: 0 }}>
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }} role="group" aria-label="Filter by category">
              {[{ key: "all", label: "All" }, ...CATEGORIES].map((c) => (
                <button key={c.key} type="button" className={`adm-chip${cat === c.key ? " adm-chip--on" : ""}`} aria-pressed={cat === c.key} onClick={() => setCat(c.key)}>{c.label}</button>
              ))}
            </div>

            <section className="card stack" style={{ gap: 8 }} aria-labelledby="df-cat-h">
              <h2 id="df-cat-h" className="t-body" style={{ margin: 0, fontWeight: 700 }}>Desk Finds catalog · {shown.length} of {data.items.length} items shown</h2>
              <div style={{ overflowX: "auto" }}>
                <table className="adm-table">
                  <thead><tr><th scope="col">ITEM</th><th scope="col">CATEGORY</th><th scope="col">TIER</th><th scope="col">DESKBITS</th><th scope="col">STATUS</th></tr></thead>
                  <tbody>
                    {shown.map((i) => (
                      <tr key={i.key} className={picked === i.key ? "adm-row--on" : undefined}>
                        <td><button type="button" className="adm-linkbtn" aria-pressed={picked === i.key} onClick={() => setPicked(i.key)}>{i.name}</button></td>
                        <td>{catLabel(i.category)}</td>
                        <td>{tier(i.tier)?.label ?? i.tier}</td>
                        <td>{num(i.price)}</td>
                        <td><span className={i.is_active ? "badge" : "badge badge-neutral"}>{i.is_active ? "In shop" : "Inactive"}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="card stack" style={{ gap: 4, background: "var(--color-warning-soft)" }}>
              <h2 className="t-body" style={{ margin: 0, fontWeight: 700 }}>Placeholder names, provisional prices</h2>
              <p className="t-body-sm" style={{ margin: 0 }}>Item names come from the Desk Finds draft and are placeholders. Prices are the 24 Nov ladder, held as editable config until real earning data exists.</p>
            </section>
            <section className="card stack" style={{ gap: 4, background: "var(--color-bg-alt)" }}>
              <h2 className="t-body" style={{ margin: 0, fontWeight: 700 }}>Purchases and switches</h2>
              <p className="t-body-sm" style={{ margin: 0 }}>
                Desk Finds purchases are <b>{data.settings.shop_enabled ? "On" : "Off"}</b> today (read-only here). Turning them on or off is its own Admin action, with a reason, in <Link to="/admin/economy">Economy settings</Link>.
              </p>
            </section>
          </div>

          <div className="stack" style={{ gap: 16, minWidth: 0 }}>
            {it ? (
              <>
                <EditPanel key={`${it.key}-${it.price}-${String(it.is_active)}`} it={it} onDone={() => void load()} />
                <History it={it} rows={data.history} />
              </>
            ) : (
              <section className="card"><p className="text-muted" style={{ margin: 0 }}>Pick an item to see its price, its status and its change history.</p></section>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

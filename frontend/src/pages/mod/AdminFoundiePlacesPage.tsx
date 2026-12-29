import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { invokeFunction } from "../../lib/supabaseClient";
import { whenManila } from "../../lib/adminLog";

// Founding Member places (design: Debbie | Admin and back-end views, Founding Member places). Admins only; the counter is never shown to members.
// Only this page shows how many places are claimed and how many are left. Four dated windows (Manila dates) are settings an Admin can change with a reason.
// A place can be given by hand (counts against the cap). The page never shows a member screen's data and no member-facing response returns the count.
// Not built yet (so shown honestly, not faked): the member check-in that makes a claim, the window 1/2/3 eligibility sources, and building and locking the
// window 3 join-date list. Those buttons are off. A place recorded here is only the place; the Foundie trophy and buddy come with the Trophies page.

type WState = "open" | "not_opened" | "closed";
type Win = { n: number; name: string; who: string; opens_on: string; closes_on: string; claimed: number; state: WState };
type Latest = { user_id: string; name: string | null; window_n: number | null; via: "claim" | "hand"; claimed_at: string; second_tries: number };
type Data = { cap: number; claimed: number; left: number; today: string; window_now: number | null; windows: Win[]; by_hand: number; latest: Latest[] };
type Hit = { id: string; name: string; state: "member" | "left" };

const day = (s: string) => new Date(`${s}T00:00:00Z`).toLocaleDateString("en-PH", { timeZone: "UTC", day: "numeric", month: "short" });
const range = (w: { opens_on: string; closes_on: string }) => `${day(w.opens_on)} to ${day(w.closes_on)}`;
const STATUS: Record<WState, string> = { open: "Open", not_opened: "Not opened", closed: "Closed" };
const statusOf = (w: Win) => (w.n === 3 && w.state !== "closed" ? "List needed" : STATUS[w.state]);

function DatesPanel({ data, onDone }: { data: Data; onDone: () => void }) {
  const [n, setN] = useState(2);
  const w = data.windows.find((x) => x.n === n) ?? data.windows[0];
  const [opens, setOpens] = useState(w.opens_on);
  const [closes, setCloses] = useState(w.closes_on);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{ opens_on: string; closes_on: string } | null>(null);
  const pickWindow = (v: number) => { setN(v); const x = data.windows.find((q) => q.n === v)!; setOpens(x.opens_on); setCloses(x.closes_on); setError(null); setConflict(null); };
  const changed = opens !== w.opens_on || closes !== w.closes_on;
  const valid = !!opens && !!closes && closes >= opens;
  const ok = changed && valid && reason.trim().length >= 3 && !busy;

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!ok) return;
    setBusy(true); setError(null);
    const { data: r, error: err } = await invokeFunction<{ ok: boolean; conflict?: boolean; current?: { opens_on: string; closes_on: string } }>("admin-foundie", {
      action: "set_window", n, opens_on: opens, closes_on: closes, expected: { opens_on: w.opens_on, closes_on: w.closes_on }, reason: reason.trim(),
    });
    setBusy(false);
    if (err) setError(err);
    else if (r?.conflict) setConflict(r.current ?? null);
    else { setReason(""); onDone(); }
  }
  return (
    <form className="card stack" style={{ gap: 12 }} onSubmit={(e) => void save(e)} aria-labelledby="fp-dates">
      <div className="row-between" style={{ gap: 8 }}><h2 id="fp-dates" className="t-h3" style={{ margin: 0 }}>Window dates</h2><span className="badge">Admin</span></div>
      <p style={{ margin: 0 }}>Each window opens and closes on its dates (Manila time). Unclaimed places carry into the next window, because the cap is shared.</p>
      <div className="field" style={{ margin: 0 }}>
        <label htmlFor="fp-win">Window</label>
        <select id="fp-win" value={n} onChange={(e) => pickWindow(Number(e.target.value))}>
          {data.windows.map((x) => <option key={x.n} value={x.n}>{x.n} · {x.name}</option>)}
        </select>
      </div>
      <div className="row" style={{ gap: 12, flexWrap: "wrap" }}>
        <div className="field" style={{ margin: 0 }}>
          <label htmlFor="fp-open">Opens on</label>
          <input id="fp-open" type="date" value={opens} onChange={(e) => setOpens(e.target.value)} />
        </div>
        <div className="field" style={{ margin: 0 }}>
          <label htmlFor="fp-close">Closes on</label>
          <input id="fp-close" type="date" value={closes} onChange={(e) => setCloses(e.target.value)} />
        </div>
      </div>
      <p className="t-body-sm text-muted" style={{ margin: 0 }}>An Admin can open or close a window early with a reason. Otherwise dates decide. A window can’t close before it opens.</p>
      <div className="field" style={{ margin: 0 }}>
        <label htmlFor="fp-why">Reason (required)</label>
        <textarea id="fp-why" rows={3} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
        <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>Kept in the change history with your name. Do not write private details about a member.</p>
      </div>
      {conflict && (
        <div role="alert" className="card stack" style={{ gap: 6 }}>
          <b>Someone changed these dates while you had them open. Nothing was saved.</b>
          <span className="t-body-sm">Now: {range(conflict)}</span>
          <div><button type="button" className="btn btn-sm" onClick={onDone}>Show the latest and review</button></div>
        </div>
      )}
      {error && <p role="alert" className="t-body-sm" style={{ margin: 0 }}>{error}</p>}
      <div className="row" style={{ gap: 8 }}>
        <button type="submit" className="btn btn-sm" disabled={!ok}>{busy ? "Saving…" : "Save dates"}</button>
        <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => { pickWindow(n); setReason(""); }}>Discard</button>
      </div>
    </form>
  );
}

function GivePanel({ onDone }: { onDone: () => void }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [who, setWho] = useState<{ user_id?: string; discord_id?: string; label: string } | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const isId = /^\d{15,25}$/.test(q.trim());

  async function find(e: FormEvent) {
    e.preventDefault();
    setError(null); setDone(false);
    if (isId) { setWho({ discord_id: q.trim(), label: `Discord ID ${q.trim()}` }); setHits(null); return; }
    if (q.trim().length < 2) return;
    const { data, error: err } = await invokeFunction<{ members: Hit[] }>("admin-money", { action: "search", q: q.trim() });
    if (err) setError(err); else { setHits(data?.members ?? []); setWho(null); }
  }
  async function give() {
    if (!who) return;
    setBusy(true); setError(null);
    const { error: err } = await invokeFunction("admin-foundie", { action: "give", user_id: who.user_id, discord_id: who.discord_id, reason: reason.trim() });
    setBusy(false);
    if (err) setError(err);
    else { setDone(true); setWho(null); setHits(null); setQ(""); setReason(""); onDone(); }
  }
  return (
    <section className="card stack" style={{ gap: 12 }} aria-labelledby="fp-give">
      <div className="row-between" style={{ gap: 8 }}><h2 id="fp-give" className="t-h3" style={{ margin: 0 }}>Give a place by hand</h2><span className="badge">Admin</span></div>
      <form onSubmit={(e) => void find(e)} className="stack" style={{ gap: 6 }}>
        <label htmlFor="fp-find" style={{ fontWeight: 700 }}>Member or Discord ID</label>
        <div className="adm-search">
          <input id="fp-find" type="text" className="adm-search__input" maxLength={60} autoComplete="off" value={q} onChange={(e) => { setQ(e.target.value); setDone(false); }} />
          <button type="submit" className="adm-search__btn" disabled={q.trim().length < 2} aria-label="Find">
            <svg width="20" height="20" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square" aria-hidden="true" style={{ flex: "none", display: "block" }}>
              <circle cx="8" cy="8" r="4.5" /><path d="M11.5 11.5L15 15" />
            </svg>
          </button>
        </div>
        <p className="t-body-sm text-muted" style={{ margin: 0 }}>Counts against the cap like any claim. A Discord ID works only once that person has signed in to Debbie.</p>
      </form>
      {hits && (hits.length === 0 ? <p className="t-body-sm text-muted" style={{ margin: 0 }}>No one found.</p> : (
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 6 }}>
          {hits.map((h) => (
            <li key={h.id}><button type="button" className={"adm-hit" + (who?.user_id === h.id ? " adm-hit--on" : "")} aria-pressed={who?.user_id === h.id} onClick={() => setWho({ user_id: h.id, label: h.name })}>
              <span style={{ fontWeight: 700 }}>{h.name}</span>{h.state === "left" && <span className="t-body-sm text-muted"> · left the server</span>}
            </button></li>
          ))}
        </ul>
      ))}
      {who && <p style={{ margin: 0 }}>Giving a place to <b>{who.label}</b>.</p>}
      <div className="field" style={{ margin: 0 }}>
        <label htmlFor="fp-gwhy">Reason (required)</label>
        <textarea id="fp-gwhy" rows={3} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
        <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>Kept in the change history with your name. Do not write private details about a member.</p>
      </div>
      {error && <p role="alert" className="t-body-sm" style={{ margin: 0 }}>{error}</p>}
      {done && <p role="status" className="t-body-sm" style={{ margin: 0 }}>Place given and recorded.</p>}
      <div className="row" style={{ gap: 8 }}>
        <button type="button" className="btn btn-sm" disabled={!who || reason.trim().length < 3 || busy} onClick={() => void give()}>{busy ? "Giving…" : "Give a place"}</button>
        <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => { setQ(""); setHits(null); setWho(null); setReason(""); setError(null); }}>Discard</button>
      </div>
    </section>
  );
}

export default function AdminFoundiePlacesPage() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    const { data: d, error: err } = await invokeFunction<Data>("admin-foundie", { action: "overview" });
    if (err || !d) setError(err ?? "The counter didn’t load."); else { setData(d); setError(null); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const now = data?.windows.find((w) => w.n === data.window_now) ?? null;

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div>
        <p className="t-body-sm text-muted" style={{ margin: 0, fontWeight: 700, letterSpacing: "0.04em" }}>ADMIN · BETA LAUNCH GRANTS</p>
        <h1 style={{ margin: "2px 0 0" }}>Founding Member places</h1>
        <p className="text-muted" style={{ margin: "4px 0 0", maxWidth: "62ch" }}>
          How many Foundie places are claimed and how many are left, across four dated windows. Only this page shows the number. No member screen returns it.
        </p>
        <div style={{ marginTop: 8 }}><span className="badge">Admin only</span></div>
      </div>

      {error && !data ? (
        <section className="card"><p role="alert" style={{ margin: 0 }}>{error}</p><button type="button" className="btn btn-sm" style={{ marginTop: 8 }} onClick={() => void load()}>Try again</button></section>
      ) : !data ? (
        <section className="card" aria-busy="true"><p className="text-muted" style={{ margin: 0 }}>Loading…</p></section>
      ) : (
        <div className="adm-df">
          <div className="stack" style={{ gap: 16, minWidth: 0 }}>
            <div className="adm-tiers">
              <div className="card adm-tile"><span className="t-body-sm text-muted" style={{ fontWeight: 700, letterSpacing: "0.04em" }}>CLAIMED</span><div className="adm-tile__count">{data.claimed}</div><span className="t-body-sm text-muted">of the cap</span></div>
              <div className="card adm-tile" style={{ background: "var(--color-success-soft, var(--color-bg-alt))" }}><span className="t-body-sm text-muted" style={{ fontWeight: 700, letterSpacing: "0.04em" }}>PLACES LEFT</span><div className="adm-tile__count">{data.left}</div><span className="t-body-sm text-muted">Admins only. Never shown to members.</span></div>
              <div className="card adm-tile"><span className="t-body-sm text-muted" style={{ fontWeight: 700, letterSpacing: "0.04em" }}>WINDOW NOW</span><div className="adm-tile__count" style={{ fontSize: "1.75rem" }}>{now ? `${now.n} of 4` : "None"}</div><span className="t-body-sm text-muted">{now ? `${now.name}, ${range(now)}` : "No window is open today."}</span></div>
            </div>

            <section className="card stack" style={{ gap: 8 }} aria-labelledby="fp-wins">
              <h2 id="fp-wins" className="t-body" style={{ margin: 0, fontWeight: 700 }}>Four windows · provisional dates from Dani, 3 Dec</h2>
              <div style={{ overflowX: "auto" }}>
                <table className="adm-table">
                  <thead><tr><th scope="col">WINDOW</th><th scope="col">DATES</th><th scope="col">WHO CAN CLAIM</th><th scope="col">CLAIMED</th><th scope="col">STATUS</th></tr></thead>
                  <tbody>
                    {data.windows.map((w) => (
                      <tr key={w.n}>
                        <th scope="row" style={{ textAlign: "left" }}>{w.n} · {w.name}</th>
                        <td>{range(w)}</td>
                        <td>{w.who}</td>
                        <td>{w.claimed}</td>
                        <td><span className={w.state === "open" && w.n !== 3 ? "badge" : "badge badge-neutral"}>{statusOf(w)}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {data.by_hand > 0 && <p className="t-body-sm text-muted" style={{ margin: 0 }}>{data.by_hand} of the {data.claimed} {data.claimed === 1 ? "place was" : "places were"} given by hand.</p>}
            </section>

            <section className="card stack" style={{ gap: 8 }} aria-labelledby="fp-latest">
              <h2 id="fp-latest" className="t-body" style={{ margin: 0, fontWeight: 700 }}>Latest claims</h2>
              {data.latest.length === 0 ? <p className="text-muted" style={{ margin: 0 }}>No places have been claimed or given yet.</p> : (
                <div style={{ overflowX: "auto" }}>
                  <table className="adm-table">
                    <thead><tr><th scope="col">MEMBER</th><th scope="col">WINDOW</th><th scope="col">CLAIMED</th><th scope="col">CHECK</th></tr></thead>
                    <tbody>
                      {data.latest.map((c) => (
                        <tr key={c.user_id}>
                          <td style={{ fontWeight: 700 }}>{c.name ?? "A member"}</td>
                          <td>{c.window_n ? `${data.windows.find((w) => w.n === c.window_n)?.name ?? c.window_n}` : c.via === "hand" ? "By hand" : "Daily check-in"}{c.window_n && c.via === "hand" ? " (by hand)" : ""}</td>
                          <td>{whenManila(c.claimed_at)}</td>
                          <td><span className={c.second_tries > 0 ? "badge badge-neutral" : "badge"}>{c.second_tries > 0 ? "Second try refused" : "One place"}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>

          <div className="stack" style={{ gap: 16, minWidth: 0 }}>
            <DatesPanel key={data.windows.map((w) => `${w.opens_on}${w.closes_on}`).join()} data={data} onDone={() => void load()} />
            <section className="card stack" style={{ gap: 10 }} aria-labelledby="fp-list">
              <div className="row-between" style={{ gap: 8 }}><h2 id="fp-list" className="t-h3" style={{ margin: 0 }}>Window 3 list: first 100 by join date</h2><span className="badge">Admin</span></div>
              <p style={{ margin: 0 }}>Proposed: no new role. On 11 Dec the bot reads each member’s Discord join date and builds a list of the first 100. An Admin reviews it, removes bots and anyone who should not be there, then locks it. A claim is checked against that locked list on the server.</p>
              <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                <button type="button" className="btn btn-secondary btn-sm" disabled>Build list from join dates</button>
                <button type="button" className="btn btn-secondary btn-sm" disabled>Lock list</button>
              </div>
              <p className="t-body-sm text-muted" style={{ margin: 0 }}>Both buttons are off: the list isn’t built yet, and the design keeps them off until 11 Dec anyway. A role could still be added later for a shout-out.</p>
            </section>
            <GivePanel onDone={() => void load()} />
          </div>
        </div>
      )}
    </div>
  );
}

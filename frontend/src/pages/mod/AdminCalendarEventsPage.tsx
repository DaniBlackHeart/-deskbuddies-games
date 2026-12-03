import { useCallback, useEffect, useMemo, useState } from "react";
import { invokeFunction } from "../../lib/supabaseClient";
import { whenManila } from "../../lib/adminLog";

// Buddy Calendar events (design: Debbie | Admin and back-end views, Buddy Calendar events). Mods and Admins (admin-calendar checks that on every call).
// Events come from Discord scheduled events. Team events (made by the Mod and Admin roles) show on their own; anything made by someone else
// stays hidden, and member-organized events come in the next release, so there is no approve button.
// A host code is one per series. The page only ever learns "set" or "not set"; looking at a code is a logged request with a reason, and the code
// is never written to the log. Hiding or showing a series and replacing a code each need a reason and are saved with the person's name.
// "Refresh now" calls the existing calendar function, which already allows Mods only.
// Not shown: the design's "Monthly birthday post" card (nothing in the database backs it yet).
// Wrong tries are counts only (last 24 hours), never who. The code pauses a member for 15 minutes after 5 wrong tries.

type Kind = "official" | "member";
type SeriesState = "pending" | "shown" | "hidden";
type Ev = {
  id: string; series_id: string; title: string; starts_at: string; status: "scheduled" | "cancelled";
  recurring: boolean; host_name: string | null; kind: Kind; state: SeriesState; code_set: boolean; tries_24h: number;
};
type Ser = { id: string; title: string; recurring: boolean; host_name: string | null; kind: Kind; state: SeriesState; code_set: boolean; events: number; next_at: string | null };
type Data = { sync: { last_synced_at: string | null; failed: boolean; seconds: number } | null; events: Ev[]; series: Ser[] };
type HistoryRow = { at: string; actor: string | null; action: string; reason: string | null; details: Record<string, unknown> };
type Tab = "showing" | "hidden" | "series";

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-PH", { timeZone: "Asia/Manila", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const ago = (iso: string) => {
  const m = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  return m < 1 ? "just now" : m < 60 ? `${m} minute${m === 1 ? "" : "s"} ago` : m < 1440 ? `${Math.floor(m / 60)} hour${Math.floor(m / 60) === 1 ? "" : "s"} ago` : `${Math.floor(m / 1440)} days ago`;
};

function label(e: { kind: Kind; state: SeriesState; status?: string }): { text: string; on: boolean } {
  if (e.status === "cancelled") return { text: "Cancelled", on: false };
  if (e.kind === "member" && e.state !== "shown") return { text: "Hidden: next release", on: false };
  if (e.state === "shown") return { text: "Showing", on: true };
  return { text: "Hidden", on: false };
}
const isShowing = (e: Ev) => e.state === "shown" && e.status === "scheduled";

const ACTION_TEXT: Record<string, string> = {
  calendar_hide: "Hid from the calendar", calendar_show: "Showed on the calendar", calendar_code_view: "Opened this event",
  calendar_code_set: "Replaced host code", calendar_code_clear: "Cleared host code",
};

function History({ id, bump }: { id: string; bump: number }) {
  const [rows, setRows] = useState<HistoryRow[] | null>(null);
  useEffect(() => {
    let live = true;
    void invokeFunction<{ history: HistoryRow[] }>("admin-calendar", { action: "history", series_id: id }).then((r) => { if (live) setRows(r.data?.history ?? []); });
    return () => { live = false; };
  }, [id, bump]);
  return (
    <section className="card stack" style={{ gap: 10 }} aria-labelledby="bc-hist">
      <h2 id="bc-hist" className="t-h3" style={{ margin: 0 }}>History for this series</h2>
      {!rows ? <p className="t-body-sm text-muted" style={{ margin: 0 }}>Loading…</p> : rows.length === 0 ? (
        <p className="t-body-sm text-muted" style={{ margin: 0 }}>No changes yet.</p>
      ) : (
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid" }}>
          {rows.map((h, i) => (
            <li key={i} style={{ padding: "10px 0", borderTop: i ? "1px solid var(--color-border)" : "none" }}>
              <div className="t-body-sm text-muted">{whenManila(h.at)} · {h.actor ?? "Staff"}</div>
              <div style={{ fontWeight: 700 }}>{ACTION_TEXT[h.action] ?? "Changed"}</div>
              {h.reason && <div className="t-body-sm text-muted">Reason: {h.reason}</div>}
            </li>
          ))}
        </ul>
      )}
      <p className="t-body-sm text-muted" style={{ margin: 0 }}>Entries cannot be edited or removed. An undo is a new entry.</p>
    </section>
  );
}

function Panel({ title, s, tries, onDone }: { title: string; s: Ser; tries: number; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [hideNext, setHideNext] = useState<boolean | null>(null); // staged change: true = hide, false = show
  const [replacing, setReplacing] = useState(false);
  const [code, setCode] = useState("");
  const [shown, setShown] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [bump, setBump] = useState(0);
  const why = reason.trim().length >= 3;
  const canShow = s.kind === "official";
  const isShown = s.state === "shown";
  const stagedState = hideNext === null ? null : hideNext ? "hidden" : "shown";
  const codeChange = replacing && code.trim().length > 0;
  const codeBad = replacing && code.trim().length > 0 && (code.trim().length < 3 || code.trim().length > 40);
  const dirty = (stagedState !== null && stagedState !== s.state) || codeChange;

  async function codeView() {
    setBusy(true); setError(null);
    const { data, error: err } = await invokeFunction<{ ok: boolean; code: string | null }>("admin-calendar", { action: "code_view", series_id: s.id, reason: reason.trim() });
    setBusy(false);
    if (err) setError(err); else { setShown(data?.code ?? null); setBump((n) => n + 1); }
  }
  async function save() {
    setBusy(true); setError(null);
    if (stagedState && stagedState !== s.state) {
      const { data, error: err } = await invokeFunction<{ ok: boolean; conflict?: boolean }>("admin-calendar", {
        action: "set_state", series_id: s.id, state: stagedState, expected: s.state, reason: reason.trim(),
      });
      if (err) { setBusy(false); setError(err); return; }
      if (data?.conflict) { setBusy(false); setConflict(true); return; }
    }
    if (codeChange) {
      const { error: err } = await invokeFunction("admin-calendar", { action: "code_set", series_id: s.id, code: code.trim(), reason: reason.trim() });
      if (err) { setBusy(false); setError(err); onDone(); return; }
    }
    setBusy(false);
    setReason(""); setHideNext(null); setReplacing(false); setCode(""); setShown(null); setBump((n) => n + 1);
    onDone();
  }
  function discard() { setReason(""); setHideNext(null); setReplacing(false); setCode(""); setShown(null); setError(null); setConflict(false); }

  const source = s.kind === "official" ? "A Discord scheduled event made by the team, so it shows on its own." : "A Discord scheduled event made by someone outside the team. Member-organized events come in the next release, so it stays hidden.";
  return (
    <>
      <section className="card stack" style={{ gap: 12 }} aria-labelledby="bc-edit">
        <div className="row-between" style={{ gap: 8, alignItems: "flex-start" }}>
          <h2 id="bc-edit" className="t-h3" style={{ margin: 0, overflowWrap: "anywhere" }}>Event: {title}</h2>
          <span className="badge">Mod or Admin</span>
        </div>

        <div className="stack" style={{ gap: 6 }}>
          <div className="t-body-sm text-muted" style={{ fontWeight: 700, letterSpacing: "0.04em" }}>SOURCE</div>
          <p style={{ margin: 0 }}>{source}</p>
          {canShow && (
            <div>
              <button type="button" className="btn btn-secondary btn-sm" aria-pressed={hideNext !== null} onClick={() => setHideNext(hideNext === null ? isShown : null)}>
                {hideNext === null ? (isShown ? "Hide from the calendar" : "Show on the calendar") : hideNext ? "Will hide: tap to undo" : "Will show: tap to undo"}
              </button>
            </div>
          )}
          <p className="t-body-sm text-muted" style={{ margin: 0 }}>Hiding is recorded with your name and a reason.</p>
        </div>

        <div className="stack" style={{ gap: 6, borderTop: "1px solid var(--color-border)", paddingTop: 12 }}>
          <div className="t-body-sm text-muted" style={{ fontWeight: 700, letterSpacing: "0.04em" }}>HOST CODE</div>
          <p style={{ margin: 0 }}>{s.code_set ? "A code is set for this series. It stays hidden here." : "No code is set for this series yet."}</p>
          {shown !== null && <p style={{ margin: 0 }}>Code: <b style={{ fontFamily: "monospace" }}>{shown}</b> <button type="button" className="adm-linkbtn" onClick={() => setShown(null)}>Hide it again</button></p>}
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            {s.code_set && <button type="button" className="btn btn-secondary btn-sm" disabled={!why || busy} title={why ? undefined : "Add a reason first"} onClick={() => void codeView()}>Show code</button>}
            <button type="button" className="btn btn-secondary btn-sm" aria-pressed={replacing} onClick={() => { setReplacing(!replacing); setCode(""); }}>{s.code_set ? "Replace code" : "Set a code"}</button>
          </div>
          {replacing && (
            <div className="field" style={{ margin: 0 }}>
              <label htmlFor="bc-code">New code (3 to 40 characters)</label>
              <input id="bc-code" type="text" maxLength={40} autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} />
              {codeBad && <p role="alert" className="t-body-sm" style={{ margin: "4px 0 0" }}>A code is 3 to 40 characters.</p>}
            </div>
          )}
          <p className="t-body-sm text-muted" style={{ margin: 0 }}>Mods and Admins can see and replace a code. A code never reaches other members. Looking at it is logged.</p>
        </div>

        <div className="stack" style={{ gap: 4, borderTop: "1px solid var(--color-border)", paddingTop: 12 }}>
          <div className="t-body-sm text-muted" style={{ fontWeight: 700, letterSpacing: "0.04em" }}>WRONG TRIES</div>
          <p style={{ margin: 0 }}>{tries} wrong {tries === 1 ? "try" : "tries"} in the last 24 hours for this event.</p>
          <p className="t-body-sm text-muted" style={{ margin: 0 }}>After 5 wrong tries a member waits 15 minutes. Counts only, never who.</p>
        </div>

        <div className="field" style={{ margin: 0 }}>
          <label htmlFor="bc-why">Reason (required)</label>
          <textarea id="bc-why" rows={3} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
          <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>Kept in the change history with your name. Do not write private details about a member.</p>
        </div>
        {conflict && (
          <div role="alert" className="card stack" style={{ gap: 6 }}>
            <b>Someone changed this while you had it open. Nothing was saved.</b>
            <div><button type="button" className="btn btn-sm" onClick={() => { discard(); onDone(); }}>Show the latest and review</button></div>
          </div>
        )}
        {error && <p role="alert" className="t-body-sm" style={{ margin: 0 }}>{error}</p>}
        <div className="row" style={{ gap: 8 }}>
          <button type="button" className="btn btn-sm" disabled={!dirty || !why || codeBad || busy} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</button>
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={discard}>Discard</button>
        </div>
      </section>
      <History id={s.id} bump={bump} />
    </>
  );
}

export default function AdminCalendarEventsPage() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("showing");
  const [picked, setPicked] = useState<{ series: string; title: string; tries: number } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshMsg, setRefreshMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data: d, error: err } = await invokeFunction<Data>("admin-calendar", { action: "list" });
    if (err || !d) setError(err ?? "The events didn’t load.");
    else { setData(d); setError(null); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function refresh() {
    setRefreshing(true); setRefreshMsg(null);
    const { error: err } = await invokeFunction("calendar", { action: "refresh" });
    setRefreshing(false);
    setRefreshMsg(err ? "That didn’t go through. Please try again." : "Fetched from Discord just now.");
    await load();
  }

  const showing = useMemo(() => (data?.events ?? []).filter(isShowing), [data]);
  const hidden = useMemo(() => (data?.events ?? []).filter((e) => !isShowing(e)), [data]);
  const rows = tab === "showing" ? showing : hidden;
  const ser = data?.series.find((s) => s.id === picked?.series) ?? null;

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div>
        <p className="t-body-sm text-muted" style={{ margin: 0, fontWeight: 700, letterSpacing: "0.04em" }}>ADMIN · CONTENT AND CONFIG</p>
        <h1 style={{ margin: "2px 0 0" }}>Buddy Calendar events</h1>
        <p className="text-muted" style={{ margin: "4px 0 0", maxWidth: "62ch" }}>
          Server-hosted events from Discord scheduled events. Team events show by themselves. Member-organized events come next release.
        </p>
        <div className="row" style={{ gap: 8, marginTop: 8, flexWrap: "wrap" }}>
          <span className="badge badge-neutral">Mod can act</span>
          <span className="badge">Admin can act</span>
        </div>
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
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }} role="group" aria-label="Show">
              {([["showing", `Showing (${showing.length})`], ["hidden", `Hidden (${hidden.length})`], ["series", "Series"]] as [Tab, string][]).map(([k, t]) => (
                <button key={k} type="button" aria-pressed={tab === k} className={"adm-chip" + (tab === k ? " adm-chip--on" : "")} onClick={() => setTab(k)}>{t}</button>
              ))}
            </div>

            <section className="card stack" style={{ gap: 10 }} aria-labelledby="bc-list">
              <h2 id="bc-list" className="t-body" style={{ margin: 0, fontWeight: 700 }}>Buddy Calendar events · fetched from Discord scheduled events</h2>
              {tab === "series" ? (
                data.series.length === 0 ? <p className="text-muted" style={{ margin: 0 }}>No series yet.</p> : (
                  <div style={{ overflowX: "auto" }}>
                    <table className="adm-table">
                      <thead><tr><th scope="col">SERIES</th><th scope="col">NEXT</th><th scope="col">REPEATS</th><th scope="col">HOSTED BY</th><th scope="col">STATUS</th></tr></thead>
                      <tbody>
                        {data.series.map((s) => {
                          const l = label(s);
                          return (
                            <tr key={s.id} className={picked?.series === s.id ? "adm-row--on" : undefined}>
                              <td><button type="button" className="adm-linkbtn" aria-pressed={picked?.series === s.id} onClick={() => setPicked({ series: s.id, title: s.title, tries: 0 })}>{s.title}</button></td>
                              <td>{s.next_at ? when(s.next_at) : "None coming up"}</td>
                              <td>{s.recurring ? "Repeats" : "None"}</td>
                              <td>{s.kind === "official" ? "Team" : "Member"}</td>
                              <td><span className={l.on ? "badge" : "badge badge-neutral"}>{l.text}</span></td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )
              ) : rows.length === 0 ? (
                <p className="text-muted" style={{ margin: 0 }}>{tab === "showing" ? "No events are showing right now." : "Nothing is hidden."}</p>
              ) : (
                <div style={{ overflowX: "auto" }}>
                  <table className="adm-table">
                    <thead><tr><th scope="col">EVENT</th><th scope="col">WHEN</th><th scope="col">SERIES</th><th scope="col">HOSTED BY</th><th scope="col">STATUS</th></tr></thead>
                    <tbody>
                      {rows.map((e) => {
                        const l = label(e);
                        return (
                          <tr key={e.id} className={picked?.series === e.series_id ? "adm-row--on" : undefined}>
                            <td><button type="button" className="adm-linkbtn" aria-pressed={picked?.series === e.series_id} onClick={() => setPicked({ series: e.series_id, title: e.title, tries: e.tries_24h })}>{e.title}</button></td>
                            <td>{when(e.starts_at)}</td>
                            <td>{e.recurring ? "Repeats" : "None"}</td>
                            <td>{e.kind === "official" ? "Team" : "Member"}</td>
                            <td><span className={l.on ? "badge" : "badge badge-neutral"}>{l.text}</span></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="card stack" style={{ gap: 8 }}>
              <p style={{ margin: 0 }} role="status">
                {data.sync?.last_synced_at ? `Last fetched from Discord ${ago(data.sync.last_synced_at)}.` : "Not fetched from Discord yet."}
                {data.sync?.failed ? " The last try didn’t work, so the schedule below is from the last good fetch." : ""}
                {data.sync ? ` Checked about every ${data.sync.seconds} seconds while members use the app.` : ""}
              </p>
              <div className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <button type="button" className="btn btn-sm" disabled={refreshing} onClick={() => void refresh()}>{refreshing ? "Fetching…" : "Refresh now"}</button>
                {refreshMsg && <span className="t-body-sm text-muted" role="status">{refreshMsg}</span>}
              </div>
            </section>

            <section className="card stack" style={{ gap: 4, background: "var(--color-bg-alt)" }}>
              <h2 className="t-body" style={{ margin: 0, fontWeight: 700 }}>Member-organized events</h2>
              <p className="t-body-sm" style={{ margin: 0 }}>
                Events made by members, in person or online, come in the next release. Until then a Discord event made by someone outside the team stays hidden and cannot be approved here.
              </p>
            </section>
          </div>

          <div className="stack" style={{ gap: 16, minWidth: 0 }}>
            {picked && ser ? (
              <Panel key={`${ser.id}-${ser.state}-${ser.code_set}`} title={picked.title} s={ser} tries={picked.tries} onDone={() => void load()} />
            ) : (
              <section className="card"><p className="text-muted" style={{ margin: 0 }}>Pick an event or a series to hide or show it, or to look at or replace its host code.</p></section>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

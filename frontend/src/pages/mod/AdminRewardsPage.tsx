import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { FormEvent } from "react";
import { invokeFunction } from "../../lib/supabaseClient";

// Reward ledger (the Members page is now the read-only record): a member's reward log, give deskbits by hand, undo an entry. Admins only.
// Decided in claude/Debbie_Admin_Decisions_2026-12-01.md. Everything is checked on the server (admin-money function).
// Every change needs a short reason and is recorded with the Admin's name. Reasons are never shown to members.

type Member = { id: string; name: string; avatar_url: string | null };
type Row = {
  id: string;
  label: string;
  event_type: string;
  xp: number;
  deskbits: number;
  payout: string;
  day: string;
  at: string;
  is_undo: boolean;
  undone: boolean;
  item: string | null;
  can_undo: boolean;
};
type OwnedItem = { key: string; source: string; at: string };
type StaffRow = { at: string; actor: string | null; action: string; reason: string | null };
type Record_ = {
  name: string; xp_total: number; deskbits_balance: number; rows: Row[];
  avatar_url?: string | null; discord_id?: string; member_since?: string; is_mod?: boolean; is_admin?: boolean;
  items?: OwnedItem[]; sticky_restriction?: { until_at: string | null; since: string; reason: string } | null;
  stickies_removed?: number; staff_history?: StaffRow[];
};

const STAFF_TEXT: Record<string, string> = {
  give_deskbits: "Gave deskbits",
  ledger_undo: "Undid a reward entry",
  sticky_report_remove: "Removed a sticky they left",
  sticky_report_remove_restrict: "Removed a sticky and restricted them",
  sticky_restriction_lift: "Lifted a sticky restriction",
};

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const day = (iso: string) => new Date(iso).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", year: "numeric", month: "short", day: "numeric" });
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

function UndoRow({ r, onDone }: { r: Row; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isPurchase = r.event_type === "shop_purchase";

  async function undo() {
    setBusy(true);
    setError(null);
    const { error: err } = await invokeFunction("admin-money", { action: "undo", ledger_id: r.id, reason: reason.trim() });
    setBusy(false);
    if (err) setError(err);
    else onDone();
  }

  return (
    <li className="card stack" style={{ gap: 6 }}>
      <div className="row-between" style={{ flexWrap: "wrap", gap: 8 }}>
        <span>
          <b>{r.label}</b>
          {r.item ? ` (${r.item})` : ""}
          {r.is_undo && <span className="badge badge-neutral" style={{ marginLeft: 8 }}>Correction</span>}
          {r.undone && <span className="badge badge-neutral" style={{ marginLeft: 8 }}>Undone</span>}
        </span>
        <span className="t-body-sm">
          {r.deskbits !== 0 && <>{signed(r.deskbits)} deskbits </>}
          {r.xp !== 0 && <>{signed(r.xp)} XP</>}
          {r.deskbits === 0 && r.xp === 0 && <>no change</>}
        </span>
      </div>
      <div className="row-between" style={{ flexWrap: "wrap", gap: 8 }}>
        <span className="t-body-sm text-muted">{when(r.at)}{r.payout !== "paid" ? ` · ${r.payout.replace("_", " ")}` : ""}</span>
        {r.can_undo && !open && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(true)}>Undo…</button>
        )}
      </div>
      {open && (
        <div className="stack" style={{ gap: 8 }}>
          <p className="t-body-sm" style={{ margin: 0 }}>
            {isPurchase
              ? "This refunds the deskbits and takes the item off the member’s desk and out of their items."
              : "This takes back what this entry gave. If the balance ends up below zero, that only blocks spending; nothing they own is removed."}
          </p>
          <div className="field" style={{ margin: 0 }}>
            <label htmlFor={`undo-${r.id}`}>Reason (needed, saved with your name)</label>
            <input id={`undo-${r.id}`} type="text" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn btn-danger btn-sm" disabled={reason.trim().length < 3 || busy} onClick={() => void undo()}>Confirm undo</button>
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="t-body-sm" style={{ margin: 0 }}>{error}</p>}
    </li>
  );
}

function GiveForm({ userId, name, onDone }: { userId: string; name: string; onDone: () => void }) {
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const n = Number(amount);
  const ok = Number.isInteger(n) && n >= 1 && n <= 25000 && reason.trim().length >= 3;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!ok) return;
    setBusy(true);
    setError(null);
    const { error: err } = await invokeFunction("admin-money", { action: "give", user_id: userId, amount: n, reason: reason.trim() });
    setBusy(false);
    if (err) setError(err);
    else {
      setAmount("");
      setReason("");
      onDone();
    }
  }

  return (
    <form className="card stack" style={{ gap: 10 }} onSubmit={(e) => void submit(e)}>
      <h2 className="t-h2" style={{ margin: 0 }}>Give deskbits to {name}</h2>
      <p className="t-body-sm text-muted" style={{ margin: 0 }}>Deskbits only (no XP). From 1 to 25,000. They see “Deskbits from the team” in their Desk Log, not your reason.</p>
      <div className="field" style={{ margin: 0 }}>
        <label htmlFor="am-amount">Amount</label>
        <input id="am-amount" type="number" inputMode="numeric" min={1} max={25000} step={1} value={amount} onChange={(e) => setAmount(e.target.value)} />
      </div>
      <div className="field" style={{ margin: 0 }}>
        <label htmlFor="am-reason">Reason (needed, saved with your name)</label>
        <input id="am-reason" type="text" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
      </div>
      <div>
        <button type="submit" className="btn btn-sm" disabled={!ok || busy}>{busy ? "Giving…" : "Give deskbits"}</button>
      </div>
      {error && <p role="alert" className="t-body-sm" style={{ margin: 0 }}>{error}</p>}
    </form>
  );
}

export default function AdminRewardsPage() {
  const [params] = useSearchParams();
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Member[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Member | null>(null);
  const [rec, setRec] = useState<Record_ | null>(null);
  const [recError, setRecError] = useState<string | null>(null);

  async function search(e: FormEvent) {
    e.preventDefault();
    if (q.trim().length < 2) return;
    setSearching(true);
    setSearchError(null);
    const { data, error } = await invokeFunction<{ members: Member[] }>("admin-money", { action: "search", q: q.trim() });
    setSearching(false);
    if (error || !data) setSearchError(error ?? "The search didn’t work.");
    else setResults(data.members);
  }

  const openRecord = useCallback(async (m: Member) => {
    setPicked(m);
    setRec(null);
    setRecError(null);
    const { data, error } = await invokeFunction<Record_>("admin-money", { action: "record", user_id: m.id });
    if (error || !data) setRecError(error ?? "The record didn’t load.");
    else setRec(data);
  }, []);

  // After a change, refresh only the totals and the log. That is not a new "record opened", so it is not logged again.
  const reload = useCallback(async () => {
    if (!picked) return;
    const { data } = await invokeFunction<Record_>("admin-money", { action: "ledger", user_id: picked.id });
    if (data) setRec((prev) => (prev ? { ...prev, ...data } : data));
  }, [picked]);

  // Arriving from a Members record ("Open in Reward ledger") opens that member straight away.
  const fromMember = params.get("member");
  const fromName = params.get("name");
  useEffect(() => {
    if (fromMember) void openRecord({ id: fromMember, name: fromName ?? "Member", avatar_url: null });
  }, [fromMember, fromName, openRecord]);

  return (
    <div className="stack" style={{ gap: 20 }}>
        <div>
          <h1 style={{ margin: 0 }}>Reward ledger</h1>
          <p className="text-muted" style={{ margin: "4px 0 0" }}>
            Admins only. Opening a member’s record is logged with your name, and so is every change. Undoing a Desk Finds purchase refunds it and removes the item.
          </p>
        </div>

        <form className="card stack" style={{ gap: 10 }} onSubmit={(e) => void search(e)} role="search">
          <div className="field" style={{ margin: 0 }}>
            <label htmlFor="am-search">Find a member by name</label>
            <input id="am-search" type="search" maxLength={60} value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div>
            <button type="submit" className="btn btn-sm" disabled={q.trim().length < 2 || searching}>{searching ? "Searching…" : "Search"}</button>
          </div>
          {searchError && <p role="alert" className="t-body-sm" style={{ margin: 0 }}>{searchError}</p>}
          {results && results.length === 0 && <p className="text-muted" style={{ margin: 0 }}>No members found.</p>}
          {results && results.length > 0 && (
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 6 }}>
              {results.map((m) => (
                <li key={m.id}>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => void openRecord(m)}>{m.name}</button>
                </li>
              ))}
            </ul>
          )}
        </form>

        {picked && recError && !rec && (
          <section className="card">
            <p role="alert" style={{ margin: 0 }}>{recError}</p>
          </section>
        )}
        {picked && !rec && !recError && (
          <section className="card" aria-busy="true"><p className="text-muted" style={{ margin: 0 }}>Loading {picked.name}…</p></section>
        )}
        {picked && rec && (
          <>
            <section className="card stack" style={{ gap: 6 }}>
              <div className="row" style={{ gap: 10, alignItems: "center" }}>
                {rec.avatar_url && <img src={rec.avatar_url} alt="" width={40} height={40} style={{ borderRadius: "50%" }} />}
                <h2 className="t-h2" style={{ margin: 0 }}>{rec.name}</h2>
                {rec.is_admin && <span className="badge">Admin</span>}
                {!rec.is_admin && rec.is_mod && <span className="badge">Staff</span>}
              </div>
              {rec.member_since && <p className="t-body-sm text-muted" style={{ margin: 0 }}>Signed up {day(rec.member_since)}{rec.discord_id ? ` · Discord ID ${rec.discord_id}` : ""}</p>}
              <p style={{ margin: 0 }}>
                <b>{rec.deskbits_balance}</b> deskbits · <b>{rec.xp_total}</b> XP
              </p>
              <p className="t-body-sm text-muted" style={{ margin: 0 }}>
                Admins can’t see private goals, journals, private photos, Buddybook photos, payment details or what a member wrote on a sticky. They aren’t shown here.
              </p>
              {rec.sticky_restriction && (
                <p className="t-body-sm" style={{ margin: 0 }}>
                  Desk Stickies paused {rec.sticky_restriction.until_at ? `until ${when(rec.sticky_restriction.until_at)}` : "until an admin lifts it"} (since {day(rec.sticky_restriction.since)}). Reason: {rec.sticky_restriction.reason}
                </p>
              )}
              {!!rec.stickies_removed && (
                <p className="t-body-sm" style={{ margin: 0 }}>{rec.stickies_removed} {rec.stickies_removed === 1 ? "sticky" : "stickies"} they left {rec.stickies_removed === 1 ? "was" : "were"} removed by an admin.</p>
              )}
              {rec.deskbits_balance < 0 && (
                <p className="t-body-sm text-muted" style={{ margin: 0 }}>The balance is below zero, so they can’t spend until they earn it back. Nothing they own was removed.</p>
              )}
            </section>

            {rec.items && (
              <section aria-labelledby="am-items" className="card stack" style={{ gap: 6 }}>
                <h2 id="am-items" className="t-h2" style={{ margin: 0 }}>What they own ({rec.items.length})</h2>
                {rec.items.length === 0 ? (
                  <p className="text-muted" style={{ margin: 0 }}>Nothing yet.</p>
                ) : (
                  <ul style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 4 }}>
                    {rec.items.map((it) => (
                      <li key={it.key} className="t-body-sm">
                        <b>{it.key.replace(/^find:/, "")}</b> · {it.source} · {day(it.at)}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            {rec.staff_history && rec.staff_history.length > 0 && (
              <section aria-labelledby="am-staff" className="card stack" style={{ gap: 6 }}>
                <h2 id="am-staff" className="t-h2" style={{ margin: 0 }}>What staff did about them</h2>
                <ul style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 4 }}>
                  {rec.staff_history.map((h, i) => (
                    <li key={i} className="t-body-sm">
                      {when(h.at)} · <b>{h.actor ?? "A staff member"}</b> · {STAFF_TEXT[h.action] ?? h.action}{h.reason ? ` — ${h.reason}` : ""}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <GiveForm userId={picked.id} name={rec.name} onDone={() => void reload()} />

            <section aria-labelledby="am-log" className="stack" style={{ gap: 12 }}>
              <h2 id="am-log" className="t-h2" style={{ margin: 0 }}>Reward log (latest 60)</h2>
              {rec.rows.length === 0 ? (
                <p className="card text-muted" style={{ margin: 0 }}>Nothing in the log yet.</p>
              ) : (
                <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 10 }}>
                  {rec.rows.map((r) => <UndoRow key={r.id} r={r} onDone={() => void reload()} />)}
                </ul>
              )}
            </section>
          </>
        )}
    </div>
  );
}

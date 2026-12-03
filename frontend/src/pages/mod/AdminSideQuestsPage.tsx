import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { Link } from "react-router-dom";
import { invokeFunction } from "../../lib/supabaseClient";
import { whenManila } from "../../lib/adminLog";

// Side Quest pool and reward values (design: Debbie | Admin and back-end views, Side Quests). Admins only (admin-side-quests and admin-economy
// check that on every call). Reward values are the two real rules, side_quest_spin and side_quest_done, saved through admin-economy "rule";
// a save raises the rule version and applies to future payouts only. The design's photo-bonus and archive rows are not separate rules here, so they are not shown.
// Quest pool: the wording, theme, who it suits, retire and restore, and adding a new one (migration 0075).
// Nothing is deleted: a retired quest stops being dealt and anyone who finished it keeps their stamp.
// Rows show counts only (how many members were dealt it, how many finished it), never who.
// Every change needs a reason and is saved with the Admin's name. If another Admin changed the same quest meanwhile, the save is refused.

type Social = "solo" | "either" | "people";
type Fields = { name: string; what_to_do: string; theme: string; easier: string; social: Social; photo_awkward: boolean; is_active: boolean };
type Quest = Fields & { key: string; sort: number; year_added: number; retired_at: string | null; dealt: number; done: number };
type Data = { quests: Quest[]; themes: string[] };
type Last = { actor: string | null; at: string; reason: string | null } | null;
type Rule = { event_type: string; label: string; xp: number; deskbits: number; daily_cap_count: number | null; is_active: boolean; ceiling_exempt: boolean; version: number };
type HistoryRow = { at: string; actor: string | null; action: string; reason: string | null; details: Record<string, unknown> };
type Econ = { settings: { daily_xp_ceiling: number }; rules: Rule[]; history: HistoryRow[] };
type RuleReply = { ok: boolean; conflict?: boolean; current?: { xp?: number; deskbits?: number; active?: boolean } | null; last?: Last };
type SaveReply = { ok: boolean; conflict?: boolean; current?: Fields | null; last?: Last; key?: string };

const SOCIAL: Record<Social, string> = { solo: "On your own", either: "Alone or with people", people: "With people" };
const pick = (q: Fields): Fields => ({
  name: q.name, what_to_do: q.what_to_do, theme: q.theme, easier: q.easier, social: q.social, photo_awkward: q.photo_awkward, is_active: q.is_active,
});
const describe = (f: Fields) =>
  `“${f.name}”, ${f.theme}, ${SOCIAL[f.social]}${f.photo_awkward ? ", awkward to photograph" : ""}, ${f.is_active ? "being dealt" : "retired"}`;

function QuestForm({ value, onChange, themes, idp }: { value: Fields; onChange: (f: Fields) => void; themes: string[]; idp: string }) {
  const set = <K extends keyof Fields>(k: K, v: Fields[K]) => onChange({ ...value, [k]: v });
  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="field" style={{ margin: 0 }}>
        <label htmlFor={`${idp}-name`}>Name (up to 60 characters)</label>
        <input id={`${idp}-name`} type="text" maxLength={60} value={value.name} onChange={(e) => set("name", e.target.value)} />
      </div>
      <div className="field" style={{ margin: 0 }}>
        <label htmlFor={`${idp}-what`}>What to do (up to 400)</label>
        <textarea id={`${idp}-what`} rows={3} maxLength={400} value={value.what_to_do} onChange={(e) => set("what_to_do", e.target.value)} />
      </div>
      <div className="field" style={{ margin: 0 }}>
        <label htmlFor={`${idp}-easy`}>Easier version (up to 200)</label>
        <textarea id={`${idp}-easy`} rows={2} maxLength={200} value={value.easier} onChange={(e) => set("easier", e.target.value)} />
      </div>
      <div className="row" style={{ gap: 12, flexWrap: "wrap" }}>
        <div className="field" style={{ margin: 0 }}>
          <label htmlFor={`${idp}-theme`}>Theme (up to 30)</label>
          <input id={`${idp}-theme`} type="text" list={`${idp}-themes`} maxLength={30} value={value.theme} onChange={(e) => set("theme", e.target.value)} />
          <datalist id={`${idp}-themes`}>{themes.map((t) => <option key={t} value={t} />)}</datalist>
        </div>
        <div className="field" style={{ margin: 0 }}>
          <label htmlFor={`${idp}-social`}>Who it suits</label>
          <select id={`${idp}-social`} value={value.social} onChange={(e) => set("social", e.target.value as Social)}>
            {(Object.keys(SOCIAL) as Social[]).map((s) => <option key={s} value={s}>{SOCIAL[s]}</option>)}
          </select>
        </div>
      </div>
      <label className="row" style={{ gap: 8, alignItems: "center" }}>
        <input type="checkbox" checked={value.photo_awkward} onChange={(e) => set("photo_awkward", e.target.checked)} />
        <span>Awkward to photograph (the page won’t suggest a photo)</span>
      </label>
    </div>
  );
}

const complete = (f: Fields) =>
  f.name.trim().length > 0 && f.what_to_do.trim().length > 0 && f.easier.trim().length > 0 && f.theme.trim().length > 0;

const SIDE_RULES = ["side_quest_spin", "side_quest_done"];
const RULE_TEXT: Record<string, string> = { side_quest_spin: "First spin of the week", side_quest_done: "Finish the locked quest in its week" };
const SOCIAL_SHORT: Record<Social, string> = { solo: "Solo", either: "Either", people: "Group" };

function RewardPanel({ r, onDone }: { r: Rule; onDone: () => void }) {
  const [xp, setXp] = useState(String(r.xp));
  const [db, setDb] = useState(String(r.deskbits));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<RuleReply | null>(null);
  const nx = Number(xp), nb = Number(db);
  const valid = xp !== "" && db !== "" && Number.isInteger(nx) && Number.isInteger(nb) && nx >= 0 && nx <= 1000 && nb >= 0 && nb <= 5000;
  const changed = nx !== r.xp || nb !== r.deskbits;
  const ok = valid && changed && reason.trim().length >= 3 && !busy;

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!ok) return;
    setBusy(true);
    setError(null);
    const { data, error: err } = await invokeFunction<RuleReply>("admin-economy", {
      action: "rule", event_type: r.event_type, xp: nx, deskbits: nb, cap: r.daily_cap_count, active: r.is_active,
      expected: { xp: r.xp, deskbits: r.deskbits, cap: r.daily_cap_count, active: r.is_active }, reason: reason.trim(),
    });
    setBusy(false);
    if (err) setError(err);
    else if (data?.conflict) setConflict(data);
    else onDone();
  }

  return (
    <form className="card stack" style={{ gap: 12 }} onSubmit={(e) => void save(e)} aria-labelledby="sq-rw-h">
      <div className="row-between" style={{ gap: 8 }}>
        <h2 id="sq-rw-h" className="t-h3" style={{ margin: 0 }}>Edit reward: {RULE_TEXT[r.event_type] ?? r.label}</h2>
        <span className="badge">Admin</span>
      </div>
      <div className="field" style={{ margin: 0 }}>
        <label htmlFor="sq-rw-xp">Buddy XP</label>
        <input id="sq-rw-xp" type="number" inputMode="numeric" min={0} max={1000} step={1} value={xp} onChange={(e) => setXp(e.target.value)} />
        <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>From 0 to 1,000. {r.event_type === "side_quest_done" ? "For the quest dealt and locked this week." : "Paid for the first spin of the week."}</p>
      </div>
      <div className="field" style={{ margin: 0 }}>
        <label htmlFor="sq-rw-db">deskbits</label>
        <input id="sq-rw-db" type="number" inputMode="numeric" min={0} max={5000} step={1} value={db} onChange={(e) => setDb(e.target.value)} />
        <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>From 0 to 5,000.</p>
      </div>
      <div className="field" style={{ margin: 0 }}>
        <label htmlFor="sq-rw-ver">Rule version</label>
        <input id="sq-rw-ver" type="text" value={`${r.version} to ${r.version + 1} on save`} disabled readOnly />
        <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>Completions after saving use version {r.version + 1}. Payments already made keep version {r.version} in the ledger.</p>
      </div>
      <div className="field" style={{ margin: 0 }}>
        <label htmlFor="sq-rw-why">Reason (required)</label>
        <textarea id="sq-rw-why" rows={3} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
        <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>Kept in the change history with your name. Do not write private details about a member.</p>
      </div>
      {conflict && (
        <div role="alert" className="card stack" style={{ gap: 6 }}>
          <b>Someone changed this while you had it open. Nothing was saved.</b>
          <span className="t-body-sm">Now: {String(conflict.current?.xp)} XP / {String(conflict.current?.deskbits)} deskbits</span>
          <span className="t-body-sm">You were setting: {nx} XP / {nb} deskbits</span>
          {conflict.last && <span className="t-body-sm text-muted">Last change: {conflict.last.actor ?? "an Admin"}, {whenManila(conflict.last.at)}{conflict.last.reason ? ` (“${conflict.last.reason}”)` : ""}</span>}
          <div><button type="button" className="btn btn-sm" onClick={onDone}>Show the latest and review</button></div>
        </div>
      )}
      {error && <p role="alert" className="t-body-sm" style={{ margin: 0 }}>{error}</p>}
      <div className="row" style={{ gap: 8 }}>
        <button type="submit" className="btn btn-sm" disabled={!ok}>{busy ? "Saving…" : "Save change"}</button>
        <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => { setXp(String(r.xp)); setDb(String(r.deskbits)); setReason(""); setError(null); setConflict(null); }}>Discard</button>
      </div>
    </form>
  );
}

function QuestPanel({ q, themes, onDone }: { q: Quest; themes: string[]; onDone: () => void }) {
  const [draft, setDraft] = useState<Fields>(pick(q));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{ current: Fields | null; last: Last } | null>(null);

  async function save(next: Fields) {
    setBusy(true);
    setError(null);
    const { data, error: err } = await invokeFunction<SaveReply>("admin-side-quests", {
      action: "save", key: q.key, quest: next, expected: pick(q), reason: reason.trim(),
    });
    setBusy(false);
    if (err) setError(err);
    else if (data?.conflict) setConflict({ current: data.current ?? null, last: data.last ?? null });
    else onDone();
  }
  const changed = JSON.stringify(draft) !== JSON.stringify(pick(q));
  const canSave = changed && complete(draft) && reason.trim().length >= 3 && !busy;
  const idp = `sq-${q.key}`;

  return (
    <section className="card stack" style={{ gap: 12 }} aria-labelledby="sq-q-h">
      <div className="row-between" style={{ gap: 8 }}>
        <h2 id="sq-q-h" className="t-h3" style={{ margin: 0 }}>Edit quest: {q.key}</h2>
        <span className="badge">Admin</span>
      </div>
      <QuestForm value={draft} onChange={setDraft} themes={themes} idp={idp} />
      <p className="t-body-sm text-muted" style={{ margin: 0 }}>
        Dealt to {q.dealt} {q.dealt === 1 ? "member" : "members"} · finished by {q.done} · added {q.year_added}
        {q.retired_at ? ` · retired ${whenManila(q.retired_at)}` : ""}. Counts only, never who. Every quest has an easier version. Wording goes through the copy review before it is saved as final.
      </p>
      <div className="field" style={{ margin: 0 }}>
        <label htmlFor={`${idp}-reason`}>Reason (required)</label>
        <textarea id={`${idp}-reason`} rows={2} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
      </div>
      {error && <p role="alert" className="t-body-sm" style={{ margin: 0 }}>{error}</p>}
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="btn btn-sm" disabled={!canSave} onClick={() => void save(draft)}>Save quest</button>
        <button
          type="button" className="btn btn-secondary btn-sm"
          disabled={reason.trim().length < 3 || busy || changed}
          title={changed ? "Save or undo your edits first" : undefined}
          onClick={() => void save({ ...pick(q), is_active: !q.is_active })}
        >
          {q.is_active ? "Retire this quest" : "Restore this quest"}
        </button>
      </div>
      <p className="t-body-sm text-muted" style={{ margin: 0 }}>
        {q.is_active
          ? "Retiring stops it being dealt. It never removes a stamp, and a quest already locked this week stays with that member. A reworked quest gets a new key."
          : "Restoring puts it back in the pool for future weeks."}
      </p>
      {conflict && (
        <div role="alert" className="card stack" style={{ gap: 6 }}>
          <b>Someone changed this quest while you had it open. Nothing was saved.</b>
          {conflict.current && <span className="t-body-sm">Now: {describe(conflict.current)}</span>}
          <span className="t-body-sm">You were setting: {describe(draft)}</span>
          {conflict.last && <span className="t-body-sm text-muted">Last change: {conflict.last.actor ?? "an Admin"}, {whenManila(conflict.last.at)}{conflict.last.reason ? ` (“${conflict.last.reason}”)` : ""}</span>}
          <div><button type="button" className="btn btn-sm" onClick={onDone}>Show the latest and review</button></div>
        </div>
      )}
    </section>
  );
}

const BLANK: Fields = { name: "", what_to_do: "", theme: "", easier: "", social: "either", photo_awkward: false, is_active: true };

function AddQuest({ themes, onDone, onCancel }: { themes: string[]; onDone: () => void; onCancel: () => void }) {
  const [draft, setDraft] = useState<Fields>(BLANK);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function add() {
    setBusy(true);
    setError(null);
    const { is_active: _unused, ...quest } = draft;
    void _unused;
    const { error: err } = await invokeFunction<SaveReply>("admin-side-quests", { action: "add", quest, reason: reason.trim() });
    setBusy(false);
    if (err) setError(err);
    else onDone();
  }
  return (
    <section aria-labelledby="sq-add" className="card stack" style={{ gap: 10 }}>
      <h2 id="sq-add" className="t-h3" style={{ margin: 0 }}>Add a quest</h2>
      <QuestForm value={draft} onChange={setDraft} themes={themes} idp="sq-new" />
      <div className="field" style={{ margin: 0 }}>
        <label htmlFor="sq-new-reason">Reason (required)</label>
        <textarea id="sq-new-reason" rows={2} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
      </div>
      {error && <p role="alert" className="t-body-sm" style={{ margin: 0 }}>{error}</p>}
      <div className="row" style={{ gap: 8 }}>
        <button type="button" className="btn btn-sm" disabled={!complete(draft) || reason.trim().length < 3 || busy} onClick={() => void add()}>Add to the pool</button>
        <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
      <p className="t-body-sm text-muted" style={{ margin: 0 }}>It joins the pool for future weeks. A quest can be retired later but never deleted.</p>
    </section>
  );
}

function RewardHistory({ r, rows }: { r: Rule; rows: HistoryRow[] }) {
  const mine = rows.filter((h) => h.action === "economy_rule" && (h.details.rule === r.event_type || h.details.label === r.label));
  return (
    <section className="card stack" style={{ gap: 10 }} aria-labelledby="sq-hist">
      <h2 id="sq-hist" className="t-h3" style={{ margin: 0 }}>Change history</h2>
      {mine.length === 0 ? (
        <p className="t-body-sm text-muted" style={{ margin: 0 }}>No changes yet to this reward. The latest 40 economy changes are kept.</p>
      ) : (
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid" }}>
          {mine.map((h, i) => {
            const b = h.details.before as Record<string, unknown> | undefined;
            const a = h.details.after as Record<string, unknown> | undefined;
            const parts: string[] = [];
            if (b?.xp !== a?.xp) parts.push(`Buddy XP ${String(b?.xp)} to ${String(a?.xp)}`);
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

export default function AdminSideQuestsPage() {
  const [data, setData] = useState<Data | null>(null);
  const [econ, setEcon] = useState<Econ | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [show, setShow] = useState<"all" | "active" | "retired">("all");
  const [theme, setTheme] = useState("");
  const [pickedRule, setPickedRule] = useState<string | null>(null);
  const [pickedQuest, setPickedQuest] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    const [q, e] = await Promise.all([
      invokeFunction<Data>("admin-side-quests", { action: "list" }),
      invokeFunction<Econ>("admin-economy", { action: "get" }),
    ]);
    if (q.error || !q.data) setError(q.error ?? "The quests didn’t load.");
    else { setData(q.data); setError(null); }
    if (e.data) setEcon(e.data);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const rows = useMemo(
    () => (data?.quests ?? []).filter((q) => (show === "all" || (show === "active") === q.is_active) && (!theme || q.theme === theme)),
    [data, show, theme],
  );
  const rules = (econ?.rules ?? []).filter((r) => SIDE_RULES.includes(r.event_type));
  const rule = rules.find((r) => r.event_type === pickedRule) ?? null;
  const quest = data?.quests.find((q) => q.key === pickedQuest) ?? null;
  const activeCount = data?.quests.filter((q) => q.is_active).length ?? 0;
  const exempt = rules.some((r) => r.ceiling_exempt);
  const afterSave = () => { setAdding(false); void load(); };

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div>
        <p className="t-body-sm text-muted" style={{ margin: 0, fontWeight: 700, letterSpacing: "0.04em" }}>ADMIN · CONTENT AND CONFIG</p>
        <h1 style={{ margin: "2px 0 0" }}>Side Quest pool and reward values</h1>
        <p className="text-muted" style={{ margin: "4px 0 0", maxWidth: "62ch" }}>
          The quests behind the weekly wheel and what finishing one is worth. Values are provisional and editable, with a version on every change.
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
        <div className="adm-df">
          <div className="stack" style={{ gap: 16, minWidth: 0 }}>
            <section className="card stack" style={{ gap: 8 }} aria-labelledby="sq-rv">
              <h2 id="sq-rv" className="t-body" style={{ margin: 0, fontWeight: 700 }}>Reward values · side quests</h2>
              {!econ ? (
                <p className="t-body-sm text-muted" style={{ margin: 0 }}>The reward values didn’t load. Reload the page to try again.</p>
              ) : (
                <div style={{ overflowX: "auto" }}>
                  <table className="adm-table">
                    <thead><tr><th scope="col">WHAT HAPPENS</th><th scope="col">BUDDY XP</th><th scope="col">DESKBITS</th><th scope="col">RULE</th><th scope="col">STATUS</th></tr></thead>
                    <tbody>
                      {rules.map((r) => (
                        <tr key={r.event_type} className={pickedRule === r.event_type ? "adm-row--on" : undefined}>
                          <td><button type="button" className="adm-linkbtn" aria-pressed={pickedRule === r.event_type} onClick={() => { setPickedRule(r.event_type); setPickedQuest(null); setAdding(false); }}>{RULE_TEXT[r.event_type] ?? r.label}</button></td>
                          <td>{r.xp}</td>
                          <td>{r.deskbits}</td>
                          <td>v{r.version}</td>
                          <td><span className={r.is_active ? "badge" : "badge badge-neutral"}>{r.is_active ? "Active" : "Off"}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {econ && exempt && (
              <section className="card stack" style={{ gap: 4, background: "var(--color-bg-alt)" }}>
                <h2 className="t-body" style={{ margin: 0, fontWeight: 700 }}>Outside the daily XP ceiling</h2>
                <p className="t-body-sm" style={{ margin: 0 }}>
                  Side quest payouts sit outside the {econ.settings.daily_xp_ceiling} XP daily ceiling. They are limited by once-per-quest and the weekly window instead. Numbers here are provisional config, not approved policy.
                  What a quest pays is also listed in <Link to="/admin/economy">Economy settings</Link>.
                </p>
              </section>
            )}

            <section className="card stack" style={{ gap: 10 }} aria-labelledby="sq-pool">
              <div className="row-between" style={{ gap: 8, flexWrap: "wrap" }}>
                <h2 id="sq-pool" className="t-body" style={{ margin: 0, fontWeight: 700 }}>Quest pool · {rows.length} of {data.quests.length} shown</h2>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setAdding(true); setPickedQuest(null); setPickedRule(null); }}>Add a quest…</button>
              </div>
              <div className="row" style={{ gap: 12, flexWrap: "wrap", alignItems: "end" }}>
                <div className="field" style={{ margin: 0 }}>
                  <label htmlFor="sq-show">Show</label>
                  <select id="sq-show" value={show} onChange={(e) => setShow(e.target.value as typeof show)}>
                    <option value="all">All ({data.quests.length})</option>
                    <option value="active">Being dealt ({activeCount})</option>
                    <option value="retired">Retired ({data.quests.length - activeCount})</option>
                  </select>
                </div>
                <div className="field" style={{ margin: 0 }}>
                  <label htmlFor="sq-theme">Theme</label>
                  <select id="sq-theme" value={theme} onChange={(e) => setTheme(e.target.value)}>
                    <option value="">All themes</option>
                    {data.themes.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                </div>
              </div>
              {rows.length === 0 ? (
                <p className="text-muted" style={{ margin: 0 }}>No quests match.</p>
              ) : (
                <div style={{ overflowX: "auto" }}>
                  <table className="adm-table">
                    <thead><tr><th scope="col">QUEST</th><th scope="col">THEME</th><th scope="col">WHO</th><th scope="col">ADDED</th><th scope="col">STATUS</th></tr></thead>
                    <tbody>
                      {rows.map((q) => (
                        <tr key={q.key} className={pickedQuest === q.key ? "adm-row--on" : undefined}>
                          <td><button type="button" className="adm-linkbtn" aria-pressed={pickedQuest === q.key} onClick={() => { setPickedQuest(q.key); setPickedRule(null); setAdding(false); }}>{q.name}</button></td>
                          <td>{q.theme}</td>
                          <td>{SOCIAL_SHORT[q.social]}</td>
                          <td>{q.year_added}</td>
                          <td><span className={q.is_active ? "badge" : "badge badge-neutral"}>{q.is_active ? "Active" : "Retired"}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="card stack" style={{ gap: 4, background: "var(--color-bg-alt)" }}>
              <h2 className="t-body" style={{ margin: 0, fontWeight: 700 }}>The pool is {data.quests.length} {data.quests.length === 1 ? "quest" : "quests"}</h2>
              <p className="t-body-sm" style={{ margin: 0 }}>
                The wheel never deals a quest someone has completed. A quest is retired, not deleted, so people who finished it keep their stamp. Quest wording is draft until it has been through the copy review.
              </p>
            </section>
          </div>

          <div className="stack" style={{ gap: 16, minWidth: 0 }}>
            {adding && <AddQuest themes={data.themes} onDone={afterSave} onCancel={() => setAdding(false)} />}
            {rule && !adding && (
              <>
                <RewardPanel key={`${rule.event_type}-${rule.version}`} r={rule} onDone={() => void load()} />
                {econ && <RewardHistory r={rule} rows={econ.history} />}
              </>
            )}
            {quest && !adding && <QuestPanel key={`${quest.key}-${JSON.stringify(pick(quest))}`} q={quest} themes={data.themes} onDone={() => void load()} />}
            {!adding && !rule && !quest && (
              <section className="card"><p className="text-muted" style={{ margin: 0 }}>Pick a reward or a quest to edit it. Nothing is deleted: a retired quest stops being dealt, and anyone who finished it keeps their stamp.</p></section>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

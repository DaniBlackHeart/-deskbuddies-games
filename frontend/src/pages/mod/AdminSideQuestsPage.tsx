import { useCallback, useEffect, useMemo, useState } from "react";
import { invokeFunction } from "../../lib/supabaseClient";
import { whenManila } from "../../lib/adminLog";

// Admin tools: the Side Quest pool. Admins only (checked in the admin-side-quests function). Migration 0075.
// What a quest pays is set in Economy settings. Here: the wording, theme, who it suits, retire and restore, and adding a new one.
// Nothing is deleted: a retired quest stops being dealt and anyone who finished it keeps their stamp.
// Rows show counts only (how many members were dealt it, how many finished it), never who.
// Every change needs a reason and is saved with the Admin's name. If another Admin changed the same quest meanwhile, the save is refused.

type Social = "solo" | "either" | "people";
type Fields = { name: string; what_to_do: string; theme: string; easier: string; social: Social; photo_awkward: boolean; is_active: boolean };
type Quest = Fields & { key: string; sort: number; year_added: number; retired_at: string | null; dealt: number; done: number };
type Data = { quests: Quest[]; themes: string[] };
type Last = { actor: string | null; at: string; reason: string | null } | null;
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

function QuestRow({ q, themes, onDone }: { q: Quest; themes: string[]; onDone: () => void }) {
  const [open, setOpen] = useState(false);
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
    else { setOpen(false); setReason(""); onDone(); }
  }
  const changed = JSON.stringify(draft) !== JSON.stringify(pick(q));
  const canSave = changed && complete(draft) && reason.trim().length >= 3 && !busy;
  const idp = `sq-${q.key}`;

  return (
    <li className="card stack" style={{ gap: 8, opacity: q.is_active ? 1 : 0.8 }}>
      <div className="row-between" style={{ flexWrap: "wrap", gap: 8 }}>
        <b>{q.name}</b>
        <span className="row" style={{ gap: 6, flexWrap: "wrap" }}>
          <span className="badge badge-neutral">{q.theme}</span>
          <span className="badge badge-neutral">{SOCIAL[q.social]}</span>
          {q.photo_awkward && <span className="badge badge-neutral">No photo</span>}
          <span className={q.is_active ? "badge" : "badge badge-neutral"}>{q.is_active ? "Being dealt" : "Retired"}</span>
        </span>
      </div>
      <span className="t-body-sm">{q.what_to_do}</span>
      <span className="t-body-sm text-muted">Easier: {q.easier}</span>
      <span className="t-body-sm text-muted">
        Dealt to {q.dealt} {q.dealt === 1 ? "member" : "members"} · finished by {q.done} · added {q.year_added}
        {q.retired_at ? ` · retired ${whenManila(q.retired_at)}` : ""}
      </span>
      {!open && (
        <div className="row" style={{ gap: 8 }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setDraft(pick(q)); setOpen(true); }}>Edit…</button>
        </div>
      )}
      {open && (
        <div className="stack" style={{ gap: 10 }}>
          <QuestForm value={draft} onChange={setDraft} themes={themes} idp={idp} />
          <div className="field" style={{ margin: 0 }}>
            <label htmlFor={`${idp}-reason`}>Reason (needed, saved with your name)</label>
            <input id={`${idp}-reason`} type="text" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          {error && <p role="alert" style={{ margin: 0 }}>{error}</p>}
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-sm" disabled={!canSave} onClick={() => void save(draft)}>Save changes</button>
            <button
              type="button" className="btn btn-secondary btn-sm"
              disabled={reason.trim().length < 3 || busy || changed}
              title={changed ? "Save or undo your edits first" : undefined}
              onClick={() => void save({ ...pick(q), is_active: !q.is_active })}
            >
              {q.is_active ? "Retire this quest" : "Restore this quest"}
            </button>
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => { setOpen(false); setReason(""); setError(null); }}>Cancel</button>
          </div>
          <span className="t-body-sm text-muted">
            {q.is_active
              ? "Retiring stops it being dealt. Anyone who finished it keeps their stamp, and a quest already locked this week stays with that member."
              : "Restoring puts it back in the pool for future weeks."}
          </span>
        </div>
      )}
      {conflict && (
        <div role="alert" className="card stack" style={{ gap: 6 }}>
          <b>Someone changed this quest while you had it open. Nothing was saved.</b>
          {conflict.current && <span className="t-body-sm">Now: {describe(conflict.current)}</span>}
          <span className="t-body-sm">You were setting: {describe(draft)}</span>
          {conflict.last && (
            <span className="t-body-sm text-muted">
              Last change: {conflict.last.actor ?? "an Admin"}, {whenManila(conflict.last.at)}{conflict.last.reason ? ` (“${conflict.last.reason}”)` : ""}
            </span>
          )}
          <div><button type="button" className="btn btn-sm" onClick={() => { setConflict(null); setOpen(false); setReason(""); onDone(); }}>Show the latest and review</button></div>
        </div>
      )}
    </li>
  );
}

const BLANK: Fields = { name: "", what_to_do: "", theme: "", easier: "", social: "either", photo_awkward: false, is_active: true };

function AddQuest({ themes, onDone }: { themes: string[]; onDone: () => void }) {
  const [open, setOpen] = useState(false);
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
    else { setOpen(false); setDraft(BLANK); setReason(""); onDone(); }
  }
  if (!open) return <div><button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(true)}>Add a quest…</button></div>;
  return (
    <section aria-labelledby="sq-add" className="card stack" style={{ gap: 10 }}>
      <h2 id="sq-add" className="t-h2" style={{ margin: 0 }}>Add a quest</h2>
      <QuestForm value={draft} onChange={setDraft} themes={themes} idp="sq-new" />
      <div className="field" style={{ margin: 0 }}>
        <label htmlFor="sq-new-reason">Reason (needed, saved with your name)</label>
        <input id="sq-new-reason" type="text" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
      </div>
      {error && <p role="alert" style={{ margin: 0 }}>{error}</p>}
      <div className="row" style={{ gap: 8 }}>
        <button type="button" className="btn btn-sm" disabled={!complete(draft) || reason.trim().length < 3 || busy} onClick={() => void add()}>Add to the pool</button>
        <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
      </div>
      <span className="t-body-sm text-muted">It joins the pool for future weeks. A quest can be retired later but never deleted.</span>
    </section>
  );
}

export default function AdminSideQuestsPage() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [show, setShow] = useState<"all" | "active" | "retired">("all");
  const [theme, setTheme] = useState("");

  const load = useCallback(async () => {
    const { data: d, error: err } = await invokeFunction<Data>("admin-side-quests", { action: "list" });
    if (err || !d) setError(err ?? "The quests didn’t load.");
    else { setData(d); setError(null); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { document.title = "Side Quests config · DeskBuddies"; }, []);

  const rows = useMemo(
    () => (data?.quests ?? []).filter((q) => (show === "all" || (show === "active") === q.is_active) && (!theme || q.theme === theme)),
    [data, show, theme],
  );
  const activeCount = data?.quests.filter((q) => q.is_active).length ?? 0;

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div>
        <h1 style={{ margin: 0 }}>Side Quests config</h1>
        <p className="text-muted" style={{ margin: "4px 0 0" }}>
          Admins only. Every change needs a reason and is saved with your name. What a quest pays is set in Economy settings.
          Quests are never deleted: a retired quest stops being dealt, and anyone who finished it keeps their stamp.
        </p>
        <p className="text-muted" style={{ margin: "4px 0 0" }}>
          Quest wording is draft until it has been through copy review. Rows show counts only, never who.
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
          <AddQuest themes={data.themes} onDone={() => void load()} />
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
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 12 }}>
              {rows.map((q) => <QuestRow key={q.key} q={q} themes={data.themes} onDone={() => void load()} />)}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { invokeFunction } from "../../lib/supabaseClient";
import { whenManila } from "../../lib/adminLog";
import Modal from "../../components/Modal";
import NewsIcon from "../../components/NewsIcon";
import RichText from "../../components/RichText";
import NewsBanner from "../../components/NewsBanner";
import { NEWS_BANNERS } from "../../lib/useWhatsNew";
import { safeHref } from "../../lib/safeHref";
import "../../styles/wn-popup.css";

// What's new posts (design: Debbie | Admin and back-end views, What's new posts). Admins only (admin-news-posts checks that on every call).
// Short plain-text announcements for everyone: no targeting, nothing about one member. Live / Scheduled / Ended are worked out from the times.
// Every change needs a reason, is saved with the Admin's name, and is refused if another Admin changed the same post meanwhile.
// Nothing is deleted. Times are Manila time. The copy check is an automatic helper, not a replacement for the copy review.
// Members see live posts on the What's new page (/whats-new), in the check-in pop-up and as a bell count. Not built yet: a Mod "draft only" role (today only Admins reach this page).

type State = "draft" | "scheduled" | "live" | "ended";
type Fields = { title: string; message: string; opens: string; icon: string; banner: string | null; pinned: boolean; button_label: string | null; starts_at: string | null; ends_at: string | null; post_to_discord: boolean };
type Post = Fields & { id: string; status: "draft" | "published"; version: number; published_at: string | null; updated_at: string; state: State; discord_posted_at?: string | null; discord_error?: string | null };
type Last = { actor: string | null; at: string; reason: string | null } | null;
type SaveReply = { ok: boolean; conflict?: boolean; current?: Post | null; last?: Last; id?: string; discord?: string | null };
type HistoryRow = { at: string; actor: string | null; action: string; reason: string | null; details: Record<string, unknown> };

const MAX_MESSAGE = 5000; // the table and staff_news_save agree (migration 0150)
const DISCORD_CUT = 4000; // a Discord embed holds about 4096, so a longer post is cut there with a link to the app
const OPENS: Record<string, string> = {
  home: "Home", buddy_calendar: "Buddy Calendar", games: "Games", boards: "Buddy Boards", desk_finds: "Desk Finds", common_room: "Common Room",
  keep_the_desk_lit: "Keep the Desk Lit", thank_you_board: "The Thank-You Board", buddybook: "Buddybook", my_desk: "My Desk", notifications: "Notifications",
};
const ICONS: { name: string; label: string }[] = [
  { name: "debbie-mark", label: "Debbie (the smiling computer)" }, { name: "buddy-level", label: "Level" },
  { name: "note-for-debbie", label: "Note from Debbie" }, { name: "buddy-calendar", label: "Calendar" }, { name: "desk-finds", label: "Desk Finds" },
  { name: "buddybook", label: "Buddybook" }, { name: "buddy-streak", label: "Streak" }, { name: "deskbits", label: "deskbits" },
  { name: "keep-the-desk-lit", label: "Keep the Desk Lit" }, { name: "common-room", label: "Common Room" }, { name: "game-daily-puzzle", label: "Daily puzzle" },
  { name: "buddy-clubs", label: "Clubs" }, { name: "section-side-quests", label: "Side Quests" }, { name: "reality-break", label: "Reality break" }, { name: "home", label: "Home" },
];
const DISCORD_NOTICE: Record<string, string> = {
  sent: "Saved. Sent to the Discord channel.",
  waiting: "Saved. It will go to Discord when the post goes live.",
  failed: "Saved, but Discord didn’t accept it. It will try again in a few minutes.",
  off: "Saved. Posting to Discord is switched off, so nothing was sent.",
  no_channel: "Saved. No Discord channel is set yet, so nothing was sent.",
  no_base_url: "Saved. The app address for Discord links isn’t set yet, so nothing was sent.",
  no_bot_token: "Saved. The Discord bot isn’t connected, so nothing was sent.",
};
const DISCORD_ERROR: Record<string, string> = {
  http_403: "the bot isn’t allowed to post in that channel", http_404: "the channel wasn’t found", http_401: "the bot token was refused",
  rate_limited: "Discord asked us to slow down", network: "Discord couldn’t be reached", message_gone: "the Discord message was deleted there",
};
const STATE_LABEL: Record<State, string> = { draft: "Draft", scheduled: "Scheduled", live: "Live", ended: "Ended" };
const FILTERS: ("all" | State)[] = ["all", "live", "scheduled", "draft", "ended"];

// Times are entered and shown in Manila time (UTC+8, no daylight saving).
const toLocal = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() + 8 * 3600_000).toISOString().slice(0, 16) : "");
const fromLocal = (v: string) => (v ? `${v}:00+08:00` : null);
const dayOnly = (iso: string) => new Date(iso).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric" });

function shows(p: Post): string {
  if (p.state === "draft") return p.starts_at ? `From ${dayOnly(p.starts_at)} once published` : "Not set";
  const from = p.starts_at ?? p.published_at;
  const a = from ? dayOnly(from) : "";
  return p.ends_at ? `${a} – ${dayOnly(p.ends_at)}` : `${a} – no end date`;
}

// Automatic wording check against the Copy rules. Advisory: it can miss things and can flag harmless wording.
const CHECKS: { label: string; bad: RegExp }[] = [
  { label: "No countdown or “only X left”", bad: /\b(only \d+|\d+\s+(spots?|places?|days?|hours?)\s+left|hurry|last chance|ends? (soon|today|tonight)|running out|before it'?s gone)\b/i },
  { label: "No loss or guilt wording", bad: /\b(miss(ing)? out|you'?ll lose|lose your|don'?t forget|falling behind|let (us|them|everyone) down|streak (lost|broken))\b/i },
  { label: "No ranking words", bad: /\b(top \d+|#\d+|rank(ed|ing|s)?|leaderboard|winners?|the best)\b/i },
  { label: "No private detail about a member", bad: /(@\w|<|>|\bhttps?:\/\/)/i },
];
const wrongDeskbits = (t: string) => /\bdesk\s?bits\b/i.test(t) && /\b(Deskbits|DESKBITS|desk bits|Desk bits)\b/.test(t);
const BLANK: Fields = { title: "", message: "", opens: "buddy_calendar", icon: "note-for-debbie", banner: null, pinned: false, button_label: null, starts_at: null, ends_at: null, post_to_discord: false };
const pick = (p: Fields): Fields => ({ title: p.title, message: p.message, opens: p.opens, icon: p.icon, banner: p.banner ?? null, pinned: !!p.pinned, button_label: p.button_label ?? null, starts_at: p.starts_at, ends_at: p.ends_at, post_to_discord: !!p.post_to_discord });
const same = (a: Fields, b: Fields) => JSON.stringify(pick(a)) === JSON.stringify(pick(b));

function Preview({ f }: { f: Fields }) {
  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: 10, background: "var(--color-bg-alt)" }}>
      <NewsBanner name={f.banner} />
      <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
      <NewsIcon name={f.icon} size={32} />
      <div style={{ minWidth: 0 }}>
        <div className="t-body-sm text-muted" style={{ fontWeight: 700 }}>{f.pinned ? "Pinned · " : ""}What’s new · opens {OPENS[f.opens] ?? ""}</div>
        <div style={{ fontWeight: 700, overflowWrap: "anywhere" }}>{f.title || "Your title"}</div>
        <div className="t-body-sm" style={{ overflowWrap: "anywhere" }}>{f.message ? <RichText text={f.message} /> : "Your message shows here."}</div>
      </div>
      </div>
    </div>
  );
}

function DiscordPreview({ f }: { f: Fields }) {
  return (
    <div className="wn-dpv" aria-label="Discord preview">
      <div className="wn-dpv__bar" aria-hidden="true" />
      <div className="wn-dpv__body">
        <div className="wn-dpv__title">{f.title || "Your title"}</div>
        <div className="wn-dpv__text">{f.message ? <RichText text={f.message} /> : "Your message shows here."}</div>
        {f.message.length > DISCORD_CUT && <div className="wn-dpv__link">…</div>}
        <NewsBanner name={f.banner} className="wn-dpv__pic" />
        <div className="wn-dpv__foot">What’s new in Debbie</div>
        <div style={{ marginTop: 8 }}>
          <span className="badge" style={{ fontWeight: 700 }}>{(f.button_label ?? "").trim() || `Open ${OPENS[f.opens] ?? ""}`} ↗</span>
          <span className="t-body-sm text-muted" style={{ marginLeft: 8 }}>Button under the post</span>
        </div>
      </div>
      <span className="wn-dpv__thumb" aria-hidden="true"><NewsIcon name={f.icon} size={48} /></span>
    </div>
  );
}

function CopyCheck({ f }: { f: Fields }) {
  const text = `${f.title} ${f.message.replace(/\]\([^)\s]*\)/g, "]")}`; // link addresses are not part of the wording check
  const rows = CHECKS.map((c) => ({ label: c.label, ok: !c.bad.test(text) }));
  const dbOk = !wrongDeskbits(text);
  return (
    <section className="card stack" style={{ gap: 6 }} aria-labelledby="wn-cc">
      <h2 id="wn-cc" className="t-body" style={{ margin: 0, fontWeight: 700 }}>Copy check</h2>
      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 4 }}>
        {rows.map((r) => <li key={r.label} className="t-body-sm"><span aria-hidden="true">{r.ok ? "✓" : "✗"}</span> <span className="sr-only">{r.ok ? "Passed: " : "Check this: "}</span>{r.label}</li>)}
        {!dbOk && <li className="t-body-sm"><span aria-hidden="true">✗</span> <span className="sr-only">Check this: </span>Write “deskbits” in lowercase</li>}
      </ul>
      <p className="t-body-sm text-muted" style={{ margin: 0 }}>An automatic helper that looks for a few wording patterns. It can miss things, so the copy review still applies.</p>
    </section>
  );
}

function History({ id, bump }: { id: string; bump: number }) {
  const [rows, setRows] = useState<HistoryRow[] | null>(null);
  useEffect(() => {
    let live = true;
    void invokeFunction<{ history: HistoryRow[] }>("admin-news-posts", { action: "history", id }).then((r) => { if (live) setRows(r.data?.history ?? []); });
    return () => { live = false; };
  }, [id, bump]);
  const LABEL: Record<string, string> = { news_create: "Drafted", news_publish: "Published", news_edit: "Edited", news_end: "Ended", news_unschedule: "Back to draft" };
  return (
    <section className="card stack" style={{ gap: 10 }} aria-labelledby="wn-hist">
      <h2 id="wn-hist" className="t-body" style={{ margin: 0, fontWeight: 700 }}>Change history</h2>
      {!rows ? <p className="t-body-sm text-muted" style={{ margin: 0 }}>Loading…</p> : rows.length === 0 ? (
        <p className="t-body-sm text-muted" style={{ margin: 0 }}>No changes yet.</p>
      ) : (
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid" }}>
          {rows.map((h, i) => {
            const a = (h.details.after ?? {}) as Record<string, unknown>;
            const changed = Object.keys(a).filter((k) => k !== "status").map((k) => k.replace(/_/g, " "));
            return (
              <li key={i} style={{ padding: "10px 0", borderTop: i ? "1px solid var(--color-border)" : "none" }}>
                <div className="t-body-sm text-muted">{whenManila(h.at)} · {h.actor ?? "An Admin"}</div>
                <div style={{ fontWeight: 700 }}>{LABEL[h.action] ?? "Changed"}{h.action === "news_edit" && changed.length ? `: ${changed.join(", ")}` : ""}</div>
                {h.reason && <div className="t-body-sm text-muted">Reason: {h.reason}</div>}
              </li>
            );
          })}
        </ul>
      )}
      <p className="t-body-sm text-muted" style={{ margin: 0 }}>Entries cannot be edited or removed. A change is a new entry.</p>
    </section>
  );
}

function Panel({ post, onClose, onDone, onSaved }: { post: Post | null; onClose: () => void; onDone: () => void; onSaved: (id: string, notice: string | null) => void }) {
  const [draft, setDraft] = useState<Fields>(post ? pick(post) : BLANK);
  const [reason, setReason] = useState("");
  const [noEnd, setNoEnd] = useState(post ? !post.ends_at : true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{ current: Post | null; last: Last } | null>(null);
  const bump = 0; // the pop-up closes after a save, so the history loads fresh each time it opens
  const [discardAsk, setDiscardAsk] = useState(false);
  const [tab, setTab] = useState<"write" | "options" | "preview" | "history">("write");
  const set = <K extends keyof Fields>(k: K, v: Fields[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const ended = post?.state === "ended";
  const isLive = post?.state === "live" || post?.state === "scheduled";
  const badLinks = [...draft.message.matchAll(/\[[^\]\n]+\]\(([^)\s]+)\)/g)].filter((m) => !safeHref(m[1])).length;
  const complete = draft.title.trim().length > 0 && draft.message.trim().length > 0 && badLinks === 0 && (noEnd || !!draft.ends_at);
  const why = reason.trim().length >= 3;
  const msgRef = useRef<HTMLTextAreaElement>(null);
  // Wrap the selected text (or insert a placeholder) with a mark, then put the cursor back in the box.
  function mark(before: string, after: string, fallback: string) {
    const el = msgRef.current;
    if (!el || ended) return;
    const a = el.selectionStart, b = el.selectionEnd;
    const sel = draft.message.slice(a, b) || fallback;
    const next = draft.message.slice(0, a) + before + sel + after + draft.message.slice(b);
    if (next.length > MAX_MESSAGE) return;
    set("message", next);
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(a + before.length, a + before.length + sel.length); });
  }
  function bullet() {
    const el = msgRef.current;
    if (!el || ended) return;
    const a = el.selectionStart;
    const lead = a > 0 && draft.message[a - 1] !== "\n" ? "\n" : "";
    const next = draft.message.slice(0, a) + lead + "- " + draft.message.slice(el.selectionEnd);
    if (next.length > MAX_MESSAGE) return;
    set("message", next);
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(a + lead.length + 2, a + lead.length + 2); });
  }
  const changed = !post || !same(draft, post);
  // Closing with unsaved text asks first, so a long post is never lost to a stray Esc or a click outside.
  const dirty = !ended && (post ? changed : draft.title.trim() !== "" || draft.message.trim() !== "");
  function requestClose() {
    if (busy) return;
    if (dirty) { setDiscardAsk(true); return; }
    onClose();
  }
  const eff: Fields = { ...draft, ends_at: noEnd ? null : draft.ends_at };
  const posted = !!post?.discord_posted_at;

  async function save(publish: boolean) {
    setBusy(true); setError(null);
    const { data, error: err } = await invokeFunction<SaveReply>("admin-news-posts", {
      action: "save", id: post?.id, post: { ...eff, title: eff.title.trim(), message: eff.message.trim() },
      expected_version: post?.version, publish, reason: reason.trim(),
    });
    setBusy(false);
    if (err) setError(err);
    else if (data?.conflict) setConflict({ current: data.current ?? null, last: data.last ?? null });
    else {
      const note = eff.post_to_discord ? DISCORD_NOTICE[data?.discord ?? ""] ?? null : null;
      onSaved(data?.id ?? post?.id ?? "", note ?? (publish ? "Saved and published." : "Saved."));
    }
  }
  async function withdraw() {
    if (!post) return;
    setBusy(true); setError(null);
    const { data, error: err } = await invokeFunction<SaveReply>("admin-news-posts", { action: "withdraw", id: post.id, expected_version: post.version, reason: reason.trim() });
    setBusy(false);
    if (err) setError(err);
    else if (data?.conflict) setConflict({ current: data.current ?? null, last: data.last ?? null });
    else onSaved(post.id, post.state === "live" ? "The post has ended." : "The post is back to draft.");
  }
  const idp = "wn";
  const submit = (e: FormEvent) => e.preventDefault();

  const TABS: { id: "write" | "options" | "preview" | "history"; label: string }[] = [
    { id: "write", label: "Write" }, { id: "options", label: "Options" }, { id: "preview", label: "Preview" },
    ...(post ? [{ id: "history" as const, label: "History" }] : []),
  ];
  const dis = ended;

  return (
    <Modal title={post ? "Edit post" : "New post"} eyebrow="Admin · What’s new" wide busy={busy} focusKey={discardAsk ? "ask" : "edit"} onClose={requestClose}>
      <form className="wn-pop" onSubmit={submit}>
        <div className="wn-tabs" role="tablist" aria-label="Post sections">
          {TABS.map((t) => (
            <button key={t.id} type="button" role="tab" id={`${idp}-tab-${t.id}`} aria-selected={tab === t.id} aria-controls={`${idp}-panel`} tabIndex={tab === t.id ? 0 : -1}
              className={"wn-tab" + (tab === t.id ? " wn-tab--on" : "")} onClick={() => setTab(t.id)}>{t.label}</button>
          ))}
        </div>

        <div className="wn-body" role="tabpanel" id={`${idp}-panel`} aria-labelledby={`${idp}-tab-${tab}`}>
          {ended && <p className="t-body-sm" style={{ margin: "0 0 10px" }}>This post has ended, so it is read-only. Start a new draft to run it again.</p>}

          {tab === "write" && (
            <div className="wn-write">
              <div className="field" style={{ margin: 0 }}>
                <label htmlFor={`${idp}-title`}>Title ({draft.title.length} of 60 characters)</label>
                <input id={`${idp}-title`} data-autofocus={discardAsk ? undefined : ""} type="text" maxLength={60} value={draft.title} disabled={dis} onChange={(e) => set("title", e.target.value)} />
              </div>
              <div className="field wn-write__msg" style={{ margin: 0 }}>
                <label htmlFor={`${idp}-msg`}>Message ({draft.message.length} of {MAX_MESSAGE})</label>
                <div className="wn-tools" role="group" aria-label="Formatting">
                  <button type="button" className="btn btn-secondary btn-sm" disabled={dis} onClick={() => mark("**", "**", "bold text")}><strong>B</strong><span className="sr-only"> Bold</span></button>
                  <button type="button" className="btn btn-secondary btn-sm" disabled={dis} onClick={() => mark("*", "*", "italic text")}><em>I</em><span className="sr-only"> Italic</span></button>
                  <button type="button" className="btn btn-secondary btn-sm" disabled={dis} onClick={bullet}>• List</button>
                  <button type="button" className="btn btn-secondary btn-sm" disabled={dis} onClick={() => mark("[", "](https://)", "link text")}>Link</button>
                </div>
                <textarea ref={msgRef} id={`${idp}-msg`} className="wn-msg" maxLength={MAX_MESSAGE} value={draft.message} disabled={dis} onChange={(e) => set("message", e.target.value)} />
                <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>Blank line = new paragraph. Links: https:// or an app page like /games. It goes to everyone.</p>
                {draft.post_to_discord && draft.message.length > DISCORD_CUT && <p className="t-body-sm" role="status" style={{ margin: "4px 0 0" }}>This is longer than Discord can show in one post. Discord gets the start, then a “Read the rest in Debbie” link. The full post stays in the app.</p>}
                {badLinks > 0 && <p className="t-body-sm" role="alert" style={{ margin: "4px 0 0", color: "var(--color-danger)" }}>A link isn’t allowed. Use https:// or an app page like /games.</p>}
              </div>
            </div>
          )}

          {tab === "options" && (
            <div className="wn-grid wn-grid3">
              <div className="field" style={{ margin: 0 }}>
                <label htmlFor={`${idp}-opens`}>Opens</label>
                <select id={`${idp}-opens`} value={draft.opens} disabled={dis} onChange={(e) => set("opens", e.target.value)}>
                  {Object.entries(OPENS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
              <div className="field" style={{ margin: 0 }}>
                <label htmlFor={`${idp}-icon`}>Icon</label>
                <select id={`${idp}-icon`} value={draft.icon} disabled={dis} onChange={(e) => set("icon", e.target.value)}>
                  {ICONS.map((i) => <option key={i.name} value={i.name}>{i.label}</option>)}
                </select>
                <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>Existing icons only.</p>
              </div>
              <div className="field" style={{ margin: 0 }}>
                <label htmlFor={`${idp}-pic`}>Picture</label>
                <select id={`${idp}-pic`} value={draft.banner ?? ""} disabled={dis} onChange={(e) => set("banner", e.target.value || null)}>
                  <option value="">No picture</option>
                  {NEWS_BANNERS.map((b) => <option key={b.key} value={b.key}>{b.label}</option>)}
                </select>
                <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>Placeholder art for now.</p>
              </div>
              <div className="field" style={{ margin: 0 }}>
                <label className="row" style={{ gap: 8, alignItems: "center", minHeight: 44 }}>
                  <input type="checkbox" checked={draft.pinned} disabled={dis} onChange={(e) => set("pinned", e.target.checked)} />
                  <span style={{ fontWeight: 700 }}>Pin to the top</span>
                </label>
                <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>Listed first. If several are pinned, the newest comes first.</p>
              </div>
              <div className="field" style={{ margin: 0 }}>
                <label htmlFor={`${idp}-from`}>Shows from (Manila time)</label>
                <input id={`${idp}-from`} type="datetime-local" value={toLocal(draft.starts_at)} disabled={dis} onChange={(e) => set("starts_at", fromLocal(e.target.value))} />
                <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>Empty = as soon as it is published.</p>
              </div>
              <div className="field" style={{ margin: 0 }}>
                <label htmlFor={`${idp}-until`}>Shows until (Manila time)</label>
                <input id={`${idp}-until`} type="datetime-local" value={noEnd ? "" : toLocal(draft.ends_at)} disabled={dis || noEnd} onChange={(e) => set("ends_at", fromLocal(e.target.value))} />
                <label className="row" style={{ gap: 8, alignItems: "center", marginTop: 6 }}>
                  <input type="checkbox" checked={noEnd} disabled={dis} onChange={(e) => setNoEnd(e.target.checked)} />
                  <span>No end date</span>
                </label>
              </div>
              <div className="field wn-span2" style={{ margin: 0 }}>
                <label className="row" style={{ gap: 8, alignItems: "center", minHeight: 44 }}>
                  <input type="checkbox" checked={draft.post_to_discord} disabled={dis || posted} onChange={(e) => set("post_to_discord", e.target.checked)} />
                  <span style={{ fontWeight: 700 }}>Also post to the Discord news channel</span>
                </label>
                <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>
                  {posted
                    ? `Posted to Discord on ${whenManila(post!.discord_posted_at!)}. Edits update that message.`
                    : "Goes out when the post goes live. Edits update the same message. A role like @tester in the message is pinged on the first send."}
                </p>
                {post?.discord_error && <p className="t-body-sm" role="status" style={{ margin: "4px 0 0" }}>Last Discord problem: {DISCORD_ERROR[post.discord_error] ?? post.discord_error}. It retries by itself.</p>}
              </div>
              <div className="field" style={{ margin: 0 }}>
                <label htmlFor={`${idp}-btn`}>Discord button label (optional)</label>
                <input id={`${idp}-btn`} type="text" maxLength={30} value={draft.button_label ?? ""} disabled={dis} placeholder={`Open ${OPENS[draft.opens] ?? ""}`} onChange={(e) => set("button_label", e.target.value || null)} />
                <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>Empty = “Open” plus where it goes. Up to 30 characters.</p>
              </div>
            </div>
          )}

          {tab === "preview" && (
            <div className="stack" style={{ gap: 14 }}>
              <div className={draft.post_to_discord ? "wn-grid" : undefined}>
                <div className="stack" style={{ gap: 6, minWidth: 0 }}>
                  <div className="t-body-sm" style={{ fontWeight: 700 }}>How it looks to members</div>
                  <Preview f={eff} />
                </div>
                {draft.post_to_discord && (
                  <div className="stack" style={{ gap: 6, minWidth: 0 }}>
                    <div className="t-body-sm" style={{ fontWeight: 700 }}>How it looks in Discord</div>
                    <DiscordPreview f={eff} />
                  </div>
                )}
              </div>
              <CopyCheck f={eff} />
            </div>
          )}

          {tab === "history" && post && <History id={post.id} bump={bump} />}
        </div>

        {conflict && (
          <div role="alert" className="card stack" style={{ gap: 6 }}>
            <b>Someone changed this post while you had it open. Nothing was saved.</b>
            {conflict.current && <span className="t-body-sm">Now: “{conflict.current.title}” ({STATE_LABEL[conflict.current.state]})</span>}
            {conflict.last && <span className="t-body-sm text-muted">Last change: {conflict.last.actor ?? "an Admin"}, {whenManila(conflict.last.at)}{conflict.last.reason ? ` (“${conflict.last.reason}”)` : ""}</span>}
            <div><button type="button" className="btn btn-sm" onClick={onDone}>Show the latest and review</button></div>
          </div>
        )}
        {error && <p role="alert" className="t-body-sm" style={{ margin: 0 }}>{error}</p>}
        {!ended && post?.state === "live" && <p className="t-body-sm text-muted" style={{ margin: 0 }}>Changes to a live post show to members straight away.</p>}

        <div className="wn-foot">
          {discardAsk ? (
            <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <span className="t-body-sm" role="alert" style={{ fontWeight: 700 }}>Close without saving? Your changes will be lost.</span>
              <button type="button" className="btn btn-sm" data-autofocus onClick={() => setDiscardAsk(false)}>Keep editing</button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>Discard and close</button>
            </div>
          ) : (
            <>
              {!ended && (
                <div className="field wn-foot__why" style={{ margin: 0 }}>
                  <label htmlFor={`${idp}-why`}>Reason (required, kept in the history with your name)</label>
                  <input id={`${idp}-why`} type="text" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
                </div>
              )}
              <div className="row wn-foot__btns" style={{ gap: 8, flexWrap: "wrap" }}>
                {ended ? (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>Close</button>
                ) : (!post || post.state === "draft") ? (
                  <>
                    <button type="button" className="btn btn-secondary btn-sm" disabled={!complete || !why || busy || !changed} onClick={() => void save(false)}>Save draft</button>
                    <button type="button" className="btn btn-sm" disabled={!complete || !why || busy} onClick={() => void save(true)}>Publish</button>
                  </>
                ) : (
                  <>
                    <button type="button" className="btn btn-sm" disabled={!complete || !why || busy || !changed} onClick={() => void save(true)}>Save changes</button>
                    {isLive && <button type="button" className="btn btn-secondary btn-sm" disabled={!why || busy || changed} title={changed ? "Save or undo your edits first" : undefined} onClick={() => void withdraw()}>{post.state === "live" ? "End now" : "Back to draft"}</button>}
                  </>
                )}
                {!ended && <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={requestClose}>Cancel</button>}
              </div>
            </>
          )}
        </div>
      </form>
    </Modal>
  );
}

export default function AdminWhatsNewPage() {
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | State>("all");
  const [picked, setPicked] = useState<string | "new" | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error: err } = await invokeFunction<{ posts: Post[] }>("admin-news-posts", { action: "list" });
    if (err || !data) setError(err ?? "The posts didn’t load.");
    else { setPosts(data.posts); setError(null); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: posts?.length ?? 0, live: 0, scheduled: 0, draft: 0, ended: 0 };
    for (const p of posts ?? []) c[p.state] += 1;
    return c;
  }, [posts]);
  const rows = (posts ?? []).filter((p) => filter === "all" || p.state === filter);
  const post = picked && picked !== "new" ? posts?.find((p) => p.id === picked) ?? null : null;

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div>
        <p className="t-body-sm text-muted" style={{ margin: 0, fontWeight: 700, letterSpacing: "0.04em" }}>ADMIN · CONTENT AND CONFIG</p>
        <h1 style={{ margin: "2px 0 0" }}>What’s new posts</h1>
        <p className="text-muted" style={{ margin: "4px 0 0", maxWidth: "62ch" }}>
          The short announcements members see on Notifications. Anyone on the team can draft; an Admin publishes (proposed).
        </p>
      </div>

      {flash && <p role="status" className="card" style={{ margin: 0, fontWeight: 700 }}>{flash}</p>}

      {error && !posts ? (
        <section className="card">
          <p role="alert" style={{ margin: 0 }}>{error}</p>
          <button type="button" className="btn btn-sm" style={{ marginTop: 8 }} onClick={() => void load()}>Try again</button>
        </section>
      ) : !posts ? (
        <section className="card" aria-busy="true"><p className="text-muted" style={{ margin: 0 }}>Loading…</p></section>
      ) : (
        <>
        <div className="stack" style={{ gap: 16, minWidth: 0 }}>
            <section className="card stack" style={{ gap: 10 }} aria-labelledby="wn-list">
              <div className="row-between" style={{ gap: 8, flexWrap: "wrap" }}>
                <h2 id="wn-list" className="t-body" style={{ margin: 0, fontWeight: 700 }}>What’s new posts · shown on Notifications</h2>
                <button type="button" className="btn btn-sm" onClick={() => { setFlash(null); setPicked("new"); }}>New post…</button>
              </div>
              <div className="row" style={{ gap: 8, flexWrap: "wrap" }} role="group" aria-label="Filter posts">
                {FILTERS.map((f) => (
                  <button key={f} type="button" aria-pressed={filter === f} className={"adm-chip" + (filter === f ? " adm-chip--on" : "")} onClick={() => setFilter(f)}>
                    {f === "all" ? "All" : STATE_LABEL[f]} ({counts[f]})
                  </button>
                ))}
              </div>
              {rows.length === 0 ? (
                <p className="text-muted" style={{ margin: 0 }}>{posts.length === 0 ? "No posts yet. Start with New post." : "No posts match."}</p>
              ) : (
                <div style={{ overflowX: "auto" }}>
                  <table className="adm-table">
                    <thead><tr><th scope="col">POST</th><th scope="col">OPENS</th><th scope="col">SHOWS</th><th scope="col">STATUS</th></tr></thead>
                    <tbody>
                      {rows.map((p) => (
                        <tr key={p.id}>
                          <td><button type="button" className="adm-linkbtn" aria-haspopup="dialog" onClick={() => { setFlash(null); setPicked(p.id); }}>{p.title}</button>{p.pinned && <span className="badge badge-neutral" style={{ marginLeft: 8 }}>Pinned</span>}</td>
                          <td>{OPENS[p.opens] ?? p.opens}</td>
                          <td>{shows(p)}</td>
                          <td><span className={p.state === "live" ? "badge" : "badge badge-neutral"}>{STATE_LABEL[p.state]}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <div className="adm-tiers">
              <section className="card stack" style={{ gap: 4, background: "var(--color-bg-alt)" }}>
                <h2 className="t-body" style={{ margin: 0, fontWeight: 700 }}>Posts go to everyone</h2>
                <p className="t-body-sm" style={{ margin: 0 }}>There is no targeting. Never put a member’s name, a reward amount for one person, or anything private in a post.</p>
              </section>
              <section className="card stack" style={{ gap: 4, background: "var(--color-bg-alt)" }}>
                <h2 className="t-body" style={{ margin: 0, fontWeight: 700 }}>Copy rules</h2>
                <p className="t-body-sm" style={{ margin: 0 }}>Warm and plain. No countdown pressure, loss wording, ranking words or guilt. Write “deskbits” in lowercase and follow the Naming Guide.</p>
              </section>
            </div>
          </div>
          {picked === "new" && <Panel key="new" post={null} onClose={() => setPicked(null)} onDone={() => void load()} onSaved={(_id, note) => { void load(); setPicked(null); setFlash(note); }} />}
          {post && <Panel key={`${post.id}-${post.version}`} post={post} onClose={() => setPicked(null)} onDone={() => void load()} onSaved={(_id, note) => { void load(); setPicked(null); setFlash(note); }} />}
        </>
      )}
    </div>
  );
}

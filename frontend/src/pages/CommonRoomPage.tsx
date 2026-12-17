import { useCallback, useEffect, useRef, useState } from "react";
import AppHeader from "../components/AppHeader";
import Modal from "../components/Modal";
import PixelIcon from "../components/PixelIcon";
import CommonRoomCalendarCard from "../components/CommonRoomCalendarCard";
import QotdCard from "../components/QotdCard";
import { useQotd } from "../lib/useQotd";
import { invokeFunction } from "../lib/supabaseClient";
import { preparePhoto, PHOTO_ALT_MAX, type PreparedPhoto } from "../lib/commonRoomPhoto";
import {
  KINDS, KIND_BY_KEY, REACTIONS, MAX_POST_LENGTH,
  type Feed, type FeedPost, type KindKey, type ReactionKey, type ServerKind,
} from "../lib/commonRoom";

// The Common Room: the member feed. Follows the "Debbie Common Room" design and
// claude/Debbie_Common_Room_Decisions_2026-11-21.md.
// Everything real goes through the common-room Edge Function: the server checks membership, the level a
// kind needs, the daily limit and duplicates, and it alone decides which Discord channel a post goes to.
// The browser only names a kind. Discord delivery can be off; then a post is saved and shown here only,
// and the page says so. Reactions earn nothing. Posts are member-visible, not public.

type Filter = "all" | KindKey;

const TILES = ["#F2C766", "#E8A793", "#B9D3A8", "#A9C7E0", "#D9B8E0", "#F0B27A"];
const tileFor = (name: string) => TILES[[...name].reduce((n, c) => n + c.charCodeAt(0), 0) % TILES.length];

function when(iso: string): string {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins} minute${mins === 1 ? "" : "s"} ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} hour${hrs === 1 ? "" : "s"} ago`;
  const days = Math.floor(hrs / 24);
  if (days === 1) return "Yesterday";
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export default function CommonRoomPage() {
  const [feed, setFeed] = useState<Feed | null>(null);
  const [posts, setPosts] = useState<FeedPost[]>([]);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [moreBusy, setMoreBusy] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [filterOpen, setFilterOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const qotd = useQotd();
  const [open, setOpen] = useState(false);
  const [hiding, setHiding] = useState<FeedPost | null>(null);
  const openBtnRef = useRef<HTMLButtonElement>(null);
  const loadedAt = useRef(0);
  const filterRef = useRef<Filter>("all");
  filterRef.current = filter;

  const load = useCallback(async (f: Filter) => {
    const { data, error } = await invokeFunction<Feed>("common-room", { action: "feed", kind: f === "all" ? undefined : f });
    if (filterRef.current !== f) return; // the filter changed while this was loading
    if (error || !data) { setFailed(true); return; }
    setFailed(false);
    setFeed(data);
    setPosts(data.posts);
    setNextBefore(data.next_before);
    loadedAt.current = Date.now();
  }, []);

  useEffect(() => { void load(filter); }, [filter, load]);

  // Coming back to the tab after a while shows what is new.
  useEffect(() => {
    const onVis = () => {
      if (!document.hidden && Date.now() - loadedAt.current > 60_000) void load(filterRef.current);
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [load]);

  async function showMore() {
    if (!nextBefore || moreBusy) return;
    setMoreBusy(true);
    const { data } = await invokeFunction<Feed>("common-room", { action: "feed", kind: filter === "all" ? undefined : filter, before: nextBefore });
    setMoreBusy(false);
    if (!data) { setNotice("That didn’t load. Please try again."); return; }
    setPosts((p) => [...p, ...data.posts.filter((x) => !p.some((y) => y.id === x.id))]);
    setNextBefore(data.next_before);
  }

  async function toggleReaction(post: FeedPost, r: ReactionKey) {
    const on = !post.mine.includes(r);
    const patch = (p: FeedPost, mine: ReactionKey[], counts: FeedPost["counts"]) => (p.id === post.id ? { ...p, mine, counts } : p);
    // Show the change at once; the server's answer replaces it.
    setPosts((all) => all.map((p) => patch(p, on ? [...p.mine, r] : p.mine.filter((x) => x !== r), { ...p.counts, [r]: Math.max(0, p.counts[r] + (on ? 1 : -1)) })));
    const { data, error } = await invokeFunction<{ counts: FeedPost["counts"]; mine: ReactionKey[] }>("common-room", { action: "react", post_id: post.id, reaction: r, on });
    if (error || !data) {
      setPosts((all) => all.map((p) => (p.id === post.id ? post : p)));
      setNotice("That didn’t go through. Please try again.");
      return;
    }
    setPosts((all) => all.map((p) => patch(p, data.mine, data.counts)));
  }

  function closeDialog() {
    setOpen(false);
    openBtnRef.current?.focus();
  }

  function posted(discord: "sent" | "not_yet", kind: ServerKind | undefined) {
    setOpen(false);
    setFilter("all");
    void load("all");
    setNotice(
      discord === "sent" && kind
        ? `Posted. It is member-visible, here and in ${kind.channel_label} on Discord.`
        : "Posted. It is member-visible here. It has not reached Discord yet.",
    );
    openBtnRef.current?.focus();
  }

  const kinds = feed?.kinds ?? [];
  const kindOf = (k: KindKey) => kinds.find((x) => x.key === k);
  const labelOf = (k: KindKey) => kindOf(k)?.label ?? KIND_BY_KEY[k]?.label ?? k;
  const atLimit = !!feed && feed.daily_limit !== null && feed.posts_today >= feed.daily_limit;

  return (
    <div className="app-shell">
      <AppHeader />
      <main className="container db-page cr-page" id="common-room">
        <div>
          <h1 className="t-h1">The Common Room</h1>
          <p className="text-muted t-subtitle" style={{ margin: 0 }}>
            Small moments from around the community. Share a win, a walk outside, a pet, something you made.
          </p>
        </div>

        <div className="cr-grid">
          <div className="cr-main">
            {/* Phone and tablet: the question sits above the feed. Wide screens show it in the side column. */}
            <QotdCard data={qotd.data} failed={qotd.failed} variant="main" />
            <section className="cr-share" aria-label="Share something">
              <p className="t-body" style={{ margin: 0, flex: "1 1 240px" }}>
                Got something small to share? A win, a walk, a pet, something you made.
              </p>
              <button ref={openBtnRef} type="button" className={"cr-btn cr-btn--primary" + (feed ? "" : " cr-btn--off")} aria-disabled={!feed} onClick={() => { if (!feed) return; setNotice(""); setOpen(true); }}>
                <PixelIcon name="new-post" size={16} />
                Show Your Buddies
              </button>
            </section>

            <section className="cr-feed" aria-labelledby="cr-feed-h">
              <div className="cr-feedhead">
                <h2 className="t-h2" id="cr-feed-h" style={{ margin: 0 }}>Around the desk</h2>
                <div className="cr-filter">
                  <span className="t-body-sm text-muted">Showing</span>
                  <button
                    type="button"
                    className="cr-filter__btn"
                    aria-expanded={filterOpen}
                    aria-haspopup="true"
                    aria-label={`Showing: ${filter === "all" ? "All" : labelOf(filter)}. Change what is shown`}
                    onClick={() => setFilterOpen((o) => !o)}
                  >
                    <span>{filter === "all" ? "All" : labelOf(filter)}</span>
                    <span aria-hidden="true">▾</span>
                  </button>
                  {filterOpen && (
                    <div role="group" aria-label="Filter by kind" className="cr-filter__menu">
                      <button type="button" aria-pressed={filter === "all"} className={"cr-chip" + (filter === "all" ? " cr-chip--on" : "")} onClick={() => { setFilter("all"); setNotice(""); setFilterOpen(false); }}>
                        All
                      </button>
                      {KINDS.map((k) => (
                        <button key={k.key} type="button" aria-pressed={filter === k.key} className={"cr-chip" + (filter === k.key ? " cr-chip--on" : "")} onClick={() => { setFilter(k.key); setNotice(""); setFilterOpen(false); }}>
                          <PixelIcon name={k.icon} size={16} />
                          {labelOf(k.key)}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              <p className="cr-note">
                <PixelIcon name="eye" size={16} />
                <span>Only members can see posts. Reactions earn nothing.</span>
              </p>

              {notice && !open && !hiding && <div role="status" className="cr-notice">{notice}</div>}

              {failed && (
                <div className="cr-empty" role="alert">
                  We couldn’t load the feed. Nothing is lost.{" "}
                  <button type="button" className="cr-btn" onClick={() => void load(filter)}>Try again</button>
                </div>
              )}

              {!feed && !failed && <div className="cr-empty" role="status">Loading the feed</div>}

              {feed && posts.length > 0 && (
                <div className="cr-posts">
                  {posts.map((p) => {
                    const k = KIND_BY_KEY[p.kind];
                    return (
                      <article key={p.id} className="cr-post">
                        <div className="cr-post__head">
                          {p.author.avatar_url ? (
                            <img className="cr-av" src={p.author.avatar_url} alt="" width={40} height={40} />
                          ) : (
                            <div aria-hidden="true" className="cr-av" style={{ background: tileFor(p.author.name) }}>{p.author.name.charAt(0)}</div>
                          )}
                          <div className="cr-post__who">
                            <strong>{p.author.name}</strong>
                            <span className="t-caption text-muted">
                              {when(p.created_at)}
                              {p.is_mine ? " · Your post" : ""}
                            </span>
                          </div>
                          <span className="cr-tag">
                            <PixelIcon name={k.icon} size={16} />
                            {labelOf(p.kind)}
                          </span>
                        </div>
                        <p className="cr-post__text">{p.text}</p>
                        {p.photo && (
                          <img className="cr-photo-img" src={p.photo.url} alt={p.photo.alt || `Photo shared by ${p.author.name}`} loading="lazy" />
                        )}
                        <div role="group" aria-label={"Reactions on " + p.author.name + "’s post"} className="cr-rx">
                          {REACTIONS.map((r) => {
                            const on = p.mine.includes(r.key);
                            return (
                              <button key={r.key} type="button" aria-pressed={on} aria-label={`${r.label}, ${p.counts[r.key]}`} title={r.label} className={"cr-react" + (on ? " cr-react--on" : "")} onClick={() => void toggleReaction(p, r.key)}>
                                <PixelIcon name={r.icon} size={16} />
                                <span className="text-muted" style={{ fontWeight: 600 }}>{p.counts[r.key]}</span>
                              </button>
                            );
                          })}
                        </div>
                        <div className="cr-post__foot">
                          <span className="t-caption text-muted">
                            {p.discord.on_discord ? `Also in ${p.discord.channel_label ?? "Discord"} on Discord` : "Not on Discord yet"}
                          </span>
                          {p.discord.url && (
                            <a className="cr-btn cr-btn--quiet" href={p.discord.url} target="_blank" rel="noopener noreferrer">
                              <PixelIcon name="replies" size={16} />
                              Reply in Discord thread
                            </a>
                          )}
                          {feed.is_staff && (
                            <button type="button" className="cr-btn cr-btn--quiet" onClick={() => { setNotice(""); setHiding(p); }}>
                              Hide post (staff)
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}

              {feed && posts.length === 0 && !failed && (
                <div className="cr-empty">
                  {filter === "all"
                    ? "Nothing here yet. Be the first to share something small."
                    : "Nothing under " + labelOf(filter) + " yet. Be the first."}
                </div>
              )}

              {nextBefore && (
                <div>
                  <button type="button" className="cr-btn" aria-disabled={moreBusy} onClick={() => void showMore()}>
                    {moreBusy ? "Loading" : "Show earlier posts"}
                  </button>
                </div>
              )}
            </section>
          </div>

          <div className="cr-side">
            <QotdCard data={qotd.data} failed={qotd.failed} variant="side" />
            <CommonRoomCalendarCard />
            <aside className="cr-aside" aria-label="How posting works">
              <h2 className="t-h3" style={{ margin: 0 }}>How posting works</h2>
              <ul>
                <li>Each post goes to one Discord channel, so nothing is posted twice.</li>
                <li>Every post also appears here, and you can filter by kind.</li>
                <li>Replies happen in the Discord thread under the post.</li>
                <li>Only members can see posts. They are not public.</li>
                <li>Kinds you cannot post to at your level show as locked.</li>
                <li>You can share a few posts a day, so the feed stays small and cozy.</li>
              </ul>
            </aside>
          </div>
        </div>
      </main>

      {open && feed && <ComposeDialog feed={feed} atLimit={atLimit} onClose={closeDialog} onPosted={posted} />}
      {hiding && (
        <HideDialog
          post={hiding}
          onClose={() => setHiding(null)}
          onDone={() => { setPosts((all) => all.filter((x) => x.id !== hiding.id)); setHiding(null); setNotice("Hidden on the site. The Discord message, if there is one, is still there."); }}
        />
      )}
    </div>
  );
}

function ComposeDialog({ feed, atLimit, onClose, onPosted }: {
  feed: Feed; atLimit: boolean; onClose: () => void; onPosted: (d: "sent" | "not_yet", kind: ServerKind | undefined) => void;
}) {
  const [kind, setKind] = useState<KindKey | "">("");
  const [text, setText] = useState("");
  const [notice, setNotice] = useState("");
  const [sending, setSending] = useState(false);
  const [photo, setPhoto] = useState<PreparedPhoto | null>(null);
  const [alt, setAlt] = useState("");
  const [preparing, setPreparing] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  // One id for this composer: a double click or a retry after a bad connection makes one post, not two.
  const requestId = useRef(crypto.randomUUID());
  const dialogRef = useRef<HTMLDivElement>(null);

  const sel = kind ? feed.kinds.find((k) => k.key === kind) ?? null : null;
  const canPost = !!sel && text.trim().length > 0 && !atLimit && !preparing;
  const landText = sel
    ? sel.discord_ready
      ? sel.channel_label === "#general-chat"
        ? `Lands in #general-chat, tagged ${sel.label}. Also shown here in the Common Room.`
        : `Lands in ${sel.channel_label}. Also shown here in the Common Room.`
      : "Shown here in the Common Room. It is not sent to Discord yet."
    : "Pick a kind and we will show where it lands.";
  const left = feed.daily_limit === null ? null : Math.max(0, feed.daily_limit - feed.posts_today);

  // Modal behaviour: focus moves in, Tab stays inside, Escape closes (not while sending), the page behind stops scrolling.
  useEffect(() => {
    const el = dialogRef.current;
    const focusables = () => Array.from(el?.querySelectorAll<HTMLElement>("button:not([disabled]), textarea, input:not([type=file])") ?? []);
    focusables()[0]?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") { if (!sendingRef.current) onClose(); return; }
      if (e.key !== "Tab") return;
      const els = focusables();
      if (els.length === 0) return;
      const first = els[0];
      const last = els[els.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const sendingRef = useRef(false);
  sendingRef.current = sending;
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.previewUrl); }, [photo]);

  async function pickPhoto(file: File | undefined) {
    if (!file) return;
    setPreparing(true);
    setNotice("");
    const r = await preparePhoto(file);
    setPreparing(false);
    if ("error" in r) { setNotice(r.error); return; }
    setPhoto(r.photo);
  }

  // Drag and drop: a picture dropped anywhere on the dialog is taken, so a near miss never makes the browser open the file.
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
  function onDragEnter(e: React.DragEvent) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth.current += 1;
    if (!sending && !photo) setDragging(true);
  }
  function onDragOver(e: React.DragEvent) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = sending || preparing ? "none" : "copy";
  }
  function onDragLeave(e: React.DragEvent) {
    if (!hasFiles(e)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  }
  function onDrop(e: React.DragEvent) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    if (sending || preparing) return;
    const files = Array.from(e.dataTransfer.files);
    const file = files.find((f) => f.type.startsWith("image/"));
    if (!file) return setNotice("That is not a picture. Drop a photo (JPG, PNG, WebP or HEIC).");
    if (files.length > 1) setNotice("One photo per post, so we took the first picture.");
    void pickPhoto(file).then(() => { if (files.length > 1) setNotice("One photo per post, so we took the first picture."); });
  }

  // Paste: an image on the clipboard (a screenshot, "Copy image") is taken like a dropped one. Pasted text is left alone.
  function onPaste(e: React.ClipboardEvent) {
    const items = Array.from(e.clipboardData?.items ?? []);
    const file = items.find((i) => i.kind === "file" && i.type.startsWith("image/"))?.getAsFile();
    if (!file) return;
    e.preventDefault();
    if (sending || preparing) return;
    void pickPhoto(file);
  }

  async function post() {
    if (sending) return; // one click, one post
    if (atLimit) return setNotice("You have reached today’s posting limit. Try again tomorrow.");
    if (!sel) return setNotice("Pick a kind first.");
    if (!text.trim()) return setNotice("Write a little something first.");
    setSending(true);
    const { data, error } = await invokeFunction<{ status: string; discord: "sent" | "not_yet" }>("common-room", {
      action: "post", kind: sel.key, text: text.trim(), request_id: requestId.current,
      ...(photo ? { photo_b64: photo.base64, photo_alt: alt.trim() || undefined } : {}),
    });
    if (error || !data) {
      setSending(false);
      setNotice(error ?? "That didn’t go through. Please try again.");
      return;
    }
    onPosted(data.discord, sel);
  }

  return (
    <div className="cr-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget && !sending) onClose(); }}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="cr-compose-h" aria-busy={sending || undefined} className={"cr-dialog" + (dragging ? " cr-dialog--drop" : "")} onDragEnter={onDragEnter} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop} onPaste={onPaste}>
        <div className="row-between" style={{ alignItems: "flex-start", gap: "var(--space-3)" }}>
          <div>
            <h2 className="t-h1" id="cr-compose-h" style={{ margin: 0 }}>Show Your Buddies</h2>
            <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>
              Share a small moment with the community. Only members can see it. It is not on the public internet.
            </p>
          </div>
          <button type="button" className="cr-btn cr-btn--quiet cr-x" onClick={onClose} disabled={sending} aria-label="Close">&times;</button>
        </div>

        {notice && <div role="status" className="cr-notice">{notice}</div>}

        <div role="group" aria-label="Kind of post" className="cr-chips">
          {KINDS.map((k0) => {
            const k = feed.kinds.find((x) => x.key === k0.key);
            if (!k) return null;
            const locked = !k.allowed;
            const on = kind === k.key;
            return (
              <button
                key={k.key}
                type="button"
                aria-pressed={on}
                aria-disabled={locked}
                className={"cr-chip" + (on ? " cr-chip--on" : "") + (locked ? " cr-chip--locked" : "")}
                onClick={() => {
                  if (locked) return setNotice(k.label + " is not open to your level yet, so posts cannot go there.");
                  setKind(k.key);
                  setNotice("");
                }}
              >
                <PixelIcon name={k0.icon} size={16} />
                {k.label + (locked ? " (locked)" : "")}
              </button>
            );
          })}
        </div>

        <p className="cr-land" aria-live="polite">
          <PixelIcon name="channel-hash" size={16} />
          <span>{landText}</span>
        </p>
        <p className="cr-note">
          <PixelIcon name="eye" size={16} />
          <span>Members can see this. It is not public.</span>
        </p>

        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <label htmlFor="cr-text" className="t-body" style={{ fontWeight: 700 }}>What is on your mind?</label>
          <textarea
            id="cr-text"
            rows={4}
            maxLength={MAX_POST_LENGTH}
            value={text}
            placeholder="A little something from your day"
            className="cr-textarea"
            disabled={sending}
            onChange={(e) => setText(e.target.value.slice(0, MAX_POST_LENGTH))}
          />
          <span className="t-caption text-muted" style={{ alignSelf: "flex-end" }}>{text.length} / {MAX_POST_LENGTH}</span>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => { void pickPhoto(e.target.files?.[0]); e.target.value = ""; }}
          />
          {!photo ? (
            <button type="button" className="cr-btn" style={{ alignSelf: "flex-start" }} disabled={sending || preparing} onClick={() => fileRef.current?.click()}>
              <PixelIcon name="add-photo" size={16} />
              {preparing ? "Getting your photo ready" : "Add a photo"}
            </button>
          ) : null}
          {!photo ? (
            <div className={"cr-drop" + (dragging ? " cr-drop--on" : "")} aria-hidden="true">
              {dragging ? "Drop it here" : "Or drag or paste a picture here"}
            </div>
          ) : (
            <div className="cr-attach">
              <img className="cr-attach__img" src={photo.previewUrl} alt="Preview of the photo you picked" />
              <div className="cr-attach__side">
                <label htmlFor="cr-alt" className="t-body-sm" style={{ fontWeight: 700 }}>Describe it (optional)</label>
                <input
                  id="cr-alt"
                  type="text"
                  className="cr-textarea"
                  style={{ resize: "none" }}
                  maxLength={PHOTO_ALT_MAX}
                  value={alt}
                  disabled={sending}
                  placeholder="For people who cannot see the picture"
                  onChange={(e) => setAlt(e.target.value.slice(0, PHOTO_ALT_MAX))}
                />
                <button type="button" className="cr-btn cr-btn--quiet" style={{ alignSelf: "flex-start" }} disabled={sending} onClick={() => { setPhoto(null); setAlt(""); }}>
                  Remove photo
                </button>
              </div>
            </div>
          )}
          <span className="t-caption text-muted">One photo per post. It is shrunk first and its hidden location data is dropped. Members only.</span>
        </div>

        <div className="row-between" style={{ gap: "var(--space-3)", flexWrap: "wrap" }}>
          <span className="t-caption text-muted">
            {atLimit ? "You have reached today’s posting limit." : left === null ? `Posts stay here for ${feed.feed_days} days.` : `${left} post${left === 1 ? "" : "s"} left today.`}
          </span>
          <button type="button" className={"cr-btn cr-btn--primary" + (canPost && !sending ? "" : " cr-btn--off")} aria-disabled={!canPost || sending} onClick={() => void post()}>
            {sending ? "Posting" : "Post"}
          </button>
        </div>

        <p className="t-caption text-muted" style={{ margin: 0 }}>
          A post shares what you did. It is not proof, and it does not pay a reward on its own. Rewards and gifts show up in your Desk Log, not here.
        </p>
      </div>
    </div>
  );
}

// Staff only. Hides a post on the site and writes it to the staff log with a reason. It does not touch
// Discord. The server checks staff access again on every call.
function HideDialog({ post, onClose, onDone }: { post: FeedPost; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const ok = reason.trim().length >= 3;

  async function go() {
    if (busy || !ok) return;
    setBusy(true);
    const { error } = await invokeFunction("common-room", { action: "hide", post_id: post.id, reason: reason.trim() });
    if (error) { setBusy(false); setErr(error); return; }
    onDone();
  }

  return (
    <Modal title="Hide this post?" eyebrow="Staff" onClose={onClose} busy={busy}>
      <p className="dbm-text">
        {post.author.name}’s post will disappear from the Common Room. {post.discord.on_discord ? "Its Discord message stays until a mod deletes it there." : "It has not been sent to Discord."} The member is not told. This is saved in the staff log with your name and reason, never the post text.
      </p>
      {err && <p className="dbm-notice" role="alert">{err}</p>}
      <label htmlFor="cr-hide-reason" className="dbm-text" style={{ fontWeight: 700 }}>Reason (3 to 200 characters)</label>
      <textarea id="cr-hide-reason" rows={3} maxLength={200} className="cr-textarea" value={reason} disabled={busy} onChange={(e) => setReason(e.target.value)} data-autofocus />
      <div className="dbm-actions">
        <button type="button" className={"df-btn df-btn--primary"} aria-disabled={!ok || busy} onClick={() => void go()}>{busy ? "Hiding" : "Hide post"}</button>
        <button type="button" className="df-btn" disabled={busy} onClick={onClose}>Cancel</button>
      </div>
    </Modal>
  );
}

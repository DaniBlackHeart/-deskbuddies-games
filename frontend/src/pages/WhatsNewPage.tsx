import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import AppHeader from "../components/AppHeader";
import NewsBanner from "../components/NewsBanner";
import NewsIcon from "../components/NewsIcon";
import RichText from "../components/RichText";
import { PATCH_NOTES } from "../content/patchNotes";
import { NEWS_OPENS, newsExcerpt, newsWhen, useWhatsNew, type NewsPost } from "../lib/useWhatsNew";

// What's new. Two tabs, from the "Debbie What's New" design (second round):
//   Highlights  the posts an Admin has made live. The first one (pinned posts first, then the newest) is a large card with
//               its picture; the others are rows with a small picture. A long post is cut short with "Read more", which
//               opens it where it sits. The pop-up links here with ?post=<id> to open one straight away.
//   Full notes  the release notes for each build, kept in content/patchNotes.ts and edited by hand.
// Opening this page marks the live posts as seen in this browser, which clears the bell count. The "New" tags stay on
// until the page is left, so the member can see which ones they are.

type Tab = "highlights" | "notes";

const fmtDay = (d: string) => new Date(`${d}T00:00:00+08:00`).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", year: "numeric", month: "short", day: "numeric" });
const isLong = (m: string) => m.length > 320 || m.split(/\n{2,}/).length > 2;

function KindLine({ post, isNew }: { post: NewsPost; isNew: boolean }) {
  return (
    <span className="ntf-kindline">
      <span className="ntf-kind">{newsWhen(post)}</span>
      {post.pinned && <span className="wn-pin">Pinned</span>}
      {isNew && <span className="ntf-new">New</span>}
    </span>
  );
}

function PostCard({ post, isNew, featured, open, onToggle }: { post: NewsPost; isNew: boolean; featured: boolean; open: boolean; onToggle: () => void }) {
  const dest = NEWS_OPENS[post.opens];
  const long = isLong(post.message);
  const bodyId = `wn-body-${post.id}`;
  return (
    <article id={`post-${post.id}`} className={"wn-card" + (featured ? " wn-card--featured" : "")} aria-labelledby={`wn-t-${post.id}`} tabIndex={-1}>
      <NewsBanner name={post.banner} className="wn-card__pic" />
      <div className="wn-card__body">
        <KindLine post={post} isNew={isNew} />
        <div className="wn-card__head">
          <span className="wn-plate" aria-hidden="true"><NewsIcon name={post.icon} size={32} /></span>
          <h2 className="wn-card__title" id={`wn-t-${post.id}`}>{post.title}</h2>
        </div>
        <div id={bodyId} className={"wn-card__text" + (long && !open ? " wn-clamp" : "")}><RichText text={post.message} /></div>
        <div className="wn-actions wn-actions--left">
          {long && (
            <button type="button" className="btn btn-secondary" aria-expanded={open} aria-controls={bodyId} onClick={onToggle}>
              {open ? "Show less" : "Read more"}
            </button>
          )}
          {dest && <Link className="btn btn-primary" to={dest.to}>Open {dest.label}</Link>}
        </div>
      </div>
    </article>
  );
}

function PostRow({ post, isNew, first, onOpen }: { post: NewsPost; isNew: boolean; first: boolean; onOpen: () => void }) {
  return (
    <li className={"ntf-li" + (first ? " ntf-li--first" : "") + (isNew ? " ntf-li--new" : "")}>
      <button type="button" className="ntf-item wn-row" aria-expanded={false} onClick={onOpen}>
        {post.banner ? (
          <NewsBanner name={post.banner} className="wn-row__pic" />
        ) : (
          <span className="ntf-ic" aria-hidden="true"><NewsIcon name={post.icon} size={32} /></span>
        )}
        <span className="ntf-text wn-row__text">
          <KindLine post={post} isNew={isNew} />
          <span className={"ntf-title" + (isNew ? " ntf-title--new" : "")}>{post.title}</span>
          <span className="ntf-body wn-row__excerpt">{newsExcerpt(post.message)}</span>
        </span>
        <span className="wn-row__go" aria-hidden="true">›</span>
      </button>
    </li>
  );
}

export default function WhatsNewPage() {
  const { posts, failed, unseen, markSeen, reload } = useWhatsNew();
  const [tab, setTab] = useState<Tab>("highlights");
  const [fresh, setFresh] = useState<Set<string> | null>(null);
  const [params] = useSearchParams();
  const wanted = params.get("post");
  const [opened, setOpened] = useState<Set<string>>(() => new Set(wanted ? [wanted] : []));
  const scrolled = useRef(false);

  useEffect(() => {
    if (!posts || fresh) return;
    setFresh(new Set(unseen.map((p) => p.id)));
    markSeen();
  }, [posts, fresh, unseen, markSeen]);

  // Coming from the pop-up's "Read the whole post": bring that post into view once the list is there.
  useEffect(() => {
    if (!posts || !wanted || scrolled.current) return;
    scrolled.current = true;
    document.getElementById(`post-${wanted}`)?.scrollIntoView({ block: "start" });
  }, [posts, wanted]);

  const toggle = (id: string) => setOpened((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });

  const notes = PATCH_NOTES.filter((n) => !n.draft || import.meta.env.DEV);
  const newCount = fresh?.size ?? 0;

  return (
    <div className="app-shell">
      <AppHeader />
      <main className="container db-page wn-page" id="whats-new">
        <Link to="/notifications" className="wn-back">‹ Back to Notifications</Link>
        <div className="ntf-head">
          <div className="ntf-eyebrow">FROM DEBBIE</div>
          <h1 className="t-h1" style={{ margin: 0 }}>What’s new</h1>
          <p className="text-muted" style={{ margin: 0 }}>Little changes and good news, the same for everyone.</p>
        </div>

        <div className="ntf-filters" role="group" aria-label="What’s new view">
          <button type="button" className={"ntf-chip" + (tab === "highlights" ? " ntf-chip--on" : "")} aria-pressed={tab === "highlights"} onClick={() => setTab("highlights")}>Highlights</button>
          <button type="button" className={"ntf-chip" + (tab === "notes" ? " ntf-chip--on" : "")} aria-pressed={tab === "notes"} onClick={() => setTab("notes")}>Full notes</button>
        </div>

        {tab === "highlights" && (
          <>
            {newCount > 0 && <p className="ntf-summary ntf-summary--unread" role="status">{newCount} new</p>}
            {!posts && !failed && <ul className="ntf-list" aria-hidden="true">{[0, 1].map((i) => <li key={i} className={"ntf-li ntf-skel" + (i === 0 ? " ntf-li--first" : "")} />)}</ul>}
            {failed && (
              <section className="ntf-card" role="alert">
                <h2 className="ntf-h2">We couldn’t load the updates</h2>
                <p className="text-muted" style={{ margin: 0 }}>Nothing is lost. Check your connection and try again.</p>
                <div><button type="button" className="ntf-btn ntf-btn--primary" onClick={() => void reload()}>Try again</button></div>
              </section>
            )}
            {posts && posts.length === 0 && (
              <section className="ntf-card">
                <h2 className="ntf-h2">No updates right now</h2>
                <p className="text-muted" style={{ margin: 0 }}>When there’s news from Debbie, it shows up here. Past builds are in Full notes.</p>
              </section>
            )}
            {posts && posts.length > 0 && (
              <>
                <PostCard post={posts[0]} isNew={!!fresh?.has(posts[0].id)} featured open={opened.has(posts[0].id)} onToggle={() => toggle(posts[0].id)} />
                {posts.length > 1 && (
                  <ul className="wn-feed">
                    {posts.slice(1).map((p, i) =>
                      opened.has(p.id) ? (
                        <li key={p.id} className="wn-feed__open">
                          <PostCard post={p} isNew={!!fresh?.has(p.id)} featured={false} open onToggle={() => toggle(p.id)} />
                        </li>
                      ) : (
                        <PostRow key={p.id} post={p} isNew={!!fresh?.has(p.id)} first={i === 0} onOpen={() => toggle(p.id)} />
                      ),
                    )}
                  </ul>
                )}
              </>
            )}
          </>
        )}

        {tab === "notes" && (
          <>
            {notes.length === 0 && (
              <section className="ntf-card">
                <h2 className="ntf-h2">No release notes yet</h2>
                <p className="text-muted" style={{ margin: 0 }}>Notes for each new build will be listed here.</p>
              </section>
            )}
            {notes.map((n) => (
              <section key={n.version} className="ntf-card" aria-labelledby={`wn-${n.version}`}>
                <div className="row-between" style={{ gap: 8, flexWrap: "wrap" }}>
                  <div className="wn-vhead">
                    <span className="wn-vpill">{n.version}</span>
                    <h2 className="ntf-h2" id={`wn-${n.version}`}>{n.title}</h2>
                  </div>
                  <span className="text-muted t-body-sm">{fmtDay(n.date)}</span>
                </div>
                <ul className="wn-lines">
                  {n.lines.map((l, i) => (
                    <li key={i}><span className={"wn-tag wn-tag--" + l.tag.toLowerCase()}>{l.tag}</span> <span>{l.text}</span></li>
                  ))}
                </ul>
              </section>
            ))}
            {notes.length > 1 && <p className="text-muted t-body-sm" style={{ margin: 0 }}>Earlier builds are listed below, newest first.</p>}
          </>
        )}
        <p className="ntf-foot text-muted">Updates are the same for everyone.</p>
      </main>
    </div>
  );
}

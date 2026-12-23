import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import AppHeader from "../components/AppHeader";
import PixelIcon from "../components/PixelIcon";
import { PATCH_NOTES } from "../content/patchNotes";
import { NEWS_OPENS, newsIcon, newsWhen, useWhatsNew } from "../lib/useWhatsNew";

// What's new. Two tabs, from the "Debbie What's New" design:
//   Highlights  the short posts an Admin has made live (they come and go with their start and end times).
//   Full notes  the release notes for each build, kept in content/patchNotes.ts and edited by hand.
// Opening this page marks the live posts as seen in this browser, which clears the bell count. The "New" tags stay on
// until the page is left, so the member can see which ones they are.

type Tab = "highlights" | "notes";

const fmtDay = (d: string) => new Date(`${d}T00:00:00+08:00`).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", year: "numeric", month: "short", day: "numeric" });

export default function WhatsNewPage() {
  const { posts, failed, unseen, markSeen, reload } = useWhatsNew();
  const [tab, setTab] = useState<Tab>("highlights");
  const [fresh, setFresh] = useState<Set<string> | null>(null);

  useEffect(() => {
    if (!posts || fresh) return;
    setFresh(new Set(unseen.map((p) => p.id)));
    markSeen();
  }, [posts, fresh, unseen, markSeen]);

  const notes = PATCH_NOTES.filter((n) => !n.draft || import.meta.env.DEV);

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
              <ul className="ntf-list">
                {posts.map((p, i) => {
                  const dest = NEWS_OPENS[p.opens];
                  const isNew = fresh?.has(p.id);
                  return (
                    <li key={p.id} className={"ntf-li" + (i === 0 ? " ntf-li--first" : "") + (isNew ? " ntf-li--new" : "")}>
                      <div className="ntf-item wn-item">
                        <span className="ntf-ic" aria-hidden="true"><PixelIcon name={newsIcon(p.icon)} size={32} /></span>
                        <span className="ntf-text">
                          <span className="ntf-kindline">
                            <span className="ntf-kind">{newsWhen(p)}</span>
                            {isNew && <span className="ntf-new">New</span>}
                          </span>
                          <span className={"ntf-title" + (isNew ? " ntf-title--new" : "")}>{p.title}</span>
                          <span className="ntf-body text-muted">{p.message}</span>
                          {dest && <Link className="wn-link" to={dest.to}>Open {dest.label}</Link>}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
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
                  <h2 className="ntf-h2" id={`wn-${n.version}`}>{n.version} · {n.title}</h2>
                  <span className="text-muted t-body-sm">{fmtDay(n.date)}</span>
                </div>
                <ul className="wn-lines">
                  {n.lines.map((l, i) => (
                    <li key={i}><span className={"wn-tag wn-tag--" + l.tag.toLowerCase()}>{l.tag}</span> <span>{l.text}</span></li>
                  ))}
                </ul>
              </section>
            ))}
          </>
        )}
        <p className="ntf-foot text-muted">Updates are the same for everyone.</p>
      </main>
    </div>
  );
}

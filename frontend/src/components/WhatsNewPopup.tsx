import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { useFocusBlock } from "../lib/useFocusBlock";
import { NEWS_OPENS, newsSplit, useWhatsNew, type NewsPost } from "../lib/useWhatsNew";
import Modal from "./Modal";
import NewsBanner from "./NewsBanner";
import RichText from "./RichText";
import NewsIcon from "./NewsIcon";

// The check-in pop-up, following "Debbie | Pop-ups and reward moments" (interruption rules):
//   - It opens once per update, right after the member has checked in today, and then the update waits in the bell.
//   - Never during a Focus Block, while the person is typing, or while another pop-up is open. It waits and tries again.
//   - At most one pop-up opens by itself per visit (a page load), and at most MAX_SLIDES updates are in it.
//   - Esc, the x, Back and Next all work from the keyboard (the shared Modal handles focus). Closing is always allowed.
//   - A slide shows the post's picture, then its first paragraph. A longer post links to the page ("Read the whole post").
// The posts are plain text written by Admins. Nothing is sent to the server from here.

const MAX_SLIDES = 5;
const FIRST_DELAY_MS = 1200;
const RETRY_MS = 2000;

let openedThisVisit = 0;

function isTyping(): boolean {
  const el = document.activeElement;
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
}

export default function WhatsNewPopup({ checkedIn }: { checkedIn: boolean }) {
  const { status } = useAuth();
  const { block } = useFocusBlock();
  const { unpopped, markPopped } = useWhatsNew();
  const [slides, setSlides] = useState<NewsPost[] | null>(null);
  const [at, setAt] = useState(0);
  const [tries, setTries] = useState(0);
  const quiet = useRef(true);
  quiet.current = !block;

  useEffect(() => {
    if (slides || !checkedIn || status !== "member" || unpopped.length === 0 || openedThisVisit >= 1) return;
    const t = window.setTimeout(() => {
      if (!quiet.current || isTyping() || document.querySelector('[role="dialog"]')) {
        setTries((n) => n + 1);
        return;
      }
      openedThisVisit += 1;
      const shown = unpopped.slice(0, MAX_SLIDES);
      markPopped(shown.map((p) => p.id));
      setAt(0);
      setSlides(shown);
    }, tries === 0 ? FIRST_DELAY_MS : RETRY_MS);
    return () => window.clearTimeout(t);
  }, [slides, checkedIn, status, unpopped, tries, markPopped]);

  if (!slides) return null;
  const post = slides[at];
  const last = at === slides.length - 1;
  const dest = NEWS_OPENS[post.opens];
  const part = newsSplit(post.message);
  const close = () => setSlides(null);

  return (
    <Modal title="What’s new" eyebrow={`${at + 1} of ${slides.length}`} onClose={close} focusKey={post.id}>
      <div className="wn-slide">
        <NewsBanner name={post.banner} className="wn-slide__pic" />
        <div className="wn-slide__head">
          <span className="wn-plate wn-plate--sm" aria-hidden="true"><NewsIcon name={post.icon} size={32} /></span>
          <h3 className="wn-slide__title">{post.title}</h3>
        </div>
        <div className="wn-slide__msg"><RichText text={part.first} onNavigate={close} /></div>
        <div className="wn-slide__links">
          {part.more && <Link className="wn-link" to={`/whats-new?post=${post.id}`} onClick={close}>Read the whole post</Link>}
          {dest && <Link className="wn-link" to={dest.to} onClick={close}>Open {dest.label}</Link>}
        </div>
      </div>
      {slides.length > 1 && (
        <div className="wn-dots" aria-hidden="true">
          {slides.map((p, i) => <span key={p.id} className={"wn-dot" + (i === at ? " wn-dot--on" : "")} />)}
        </div>
      )}
      <div className="wn-actions">
        {at > 0 && <button type="button" className="btn btn-secondary" onClick={() => setAt(at - 1)}>Back</button>}
        {last ? (
          <button type="button" className="btn btn-primary" data-autofocus onClick={close}>Got it</button>
        ) : (
          <button type="button" className="btn btn-primary" data-autofocus onClick={() => setAt(at + 1)}>Next</button>
        )}
      </div>
      <Link className="wn-all" to="/whats-new" onClick={close}>See all updates</Link>
    </Modal>
  );
}

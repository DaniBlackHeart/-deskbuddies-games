import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

// One pop-up for the whole app, following "Debbie | Pop-ups and reward moments".
// Desktop: a centred card, 440px at most. Phone: a sheet from the bottom with a
// grab bar. It is a dialog named by its title. Focus moves in when it opens,
// stays inside while it is open, and goes back to what opened it. Esc, the ×
// and a tap outside all close it, except while `busy` (a purchase is working).

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

type Props = {
  title: string;
  eyebrow?: string;
  onClose: () => void;
  busy?: boolean;
  // Change this when the content changes inside the same pop-up, so focus moves to the new content.
  focusKey?: string;
  // A roomier card for forms (760px at most). Same pop-up otherwise.
  wide?: boolean;
  children: ReactNode;
};

export default function Modal({ title, eyebrow, onClose, busy = false, focusKey, wide = false, children }: Props) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const closeRef = useRef(onClose);
  const busyRef = useRef(busy);
  closeRef.current = onClose;
  busyRef.current = busy;

  // Remember what opened it, lock page scroll, and give focus back on close.
  useEffect(() => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
      const el = opener.current;
      if (el && document.contains(el)) el.focus();
    };
  }, []);

  // Move focus in: the element marked data-autofocus, otherwise the card itself.
  useEffect(() => {
    const p = panel.current;
    if (!p) return;
    const target = p.querySelector<HTMLElement>("[data-autofocus]") ?? p;
    target.focus();
  }, [focusKey]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const p = panel.current;
      if (!p) return;
      if (e.key === "Escape") {
        e.stopPropagation();
        if (!busyRef.current) closeRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      const items = Array.from(p.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
      if (items.length === 0) {
        e.preventDefault();
        p.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const at = document.activeElement;
      if (e.shiftKey && (at === first || at === p || !p.contains(at))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (at === last || !p.contains(at))) {
        e.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, []);

  return createPortal(
    <div className="dbm-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div ref={panel} className={wide ? "dbm-card dbm-card--wide" : "dbm-card"} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-busy={busy || undefined} tabIndex={-1}>
        <div className="dbm-grab" aria-hidden="true" />
        <div className="dbm-head">
          <h2 id={titleId} className="dbm-title">{title}</h2>
          <button type="button" className="dbm-x" aria-label="Close" disabled={busy} onClick={onClose}>
            <span aria-hidden="true">×</span>
          </button>
        </div>
        {eyebrow && <p className="dbm-eyebrow">{eyebrow}</p>}
        {children}
      </div>
    </div>,
    document.body,
  );
}

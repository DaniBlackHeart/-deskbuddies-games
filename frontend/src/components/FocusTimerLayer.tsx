import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useFocusBlock } from "../lib/useFocusBlock";
import { useIsPhone } from "../lib/useIsPhone";
import { activityLabel, GRACE_MINUTES } from "../lib/focusBlock";

// The floating Focus Block timer and the welcome-back pop-up (Presence and Focus
// Timer decisions, 26 Nov 2026, nos. 10-17 and 21-25; Desk Time canvas).
//
//  - Visible on every in-app page while a block exists, except Desk Time itself,
//    where the big clock already shows. Not on phones at all (Focus Blocks are
//    desktop-only).
//  - Pause / Resume, Cancel (asks first), Minimize, and "Move" to cycle the
//    corners (the keyboard alternative to dragging). Drag the grip to put it
//    anywhere; the spot is remembered on this browser and kept on screen.
//  - Minimized: a ring with the minutes left. It moves once a minute, not every second.
//  - When a block's timer ends the card turns into "Still at your desk?" and the
//    pop-up asks once. "Not now" closes the pop-up only; the card stays until the
//    member confirms or the hour runs out.
// The clock itself is the server's. Nothing here decides pay or progress.

type Corner = "br" | "bl" | "tl" | "tr";
const CORNERS: Corner[] = ["br", "bl", "tl", "tr"];
type Place = { corner: Corner } | { x: number; y: number };
const STORE = "debbie.focusTimer.v1";

function loadPlace(): { place: Place; min: boolean } {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? "null");
    const min = !!v?.min;
    if (v && typeof v.x === "number" && typeof v.y === "number") return { place: { x: v.x, y: v.y }, min };
    if (v && CORNERS.includes(v.corner)) return { place: { corner: v.corner }, min };
    return { place: { corner: "br" }, min };
  } catch {
    return { place: { corner: "br" }, min: false };
  }
}

function clockText(ms: number) {
  const total = Math.ceil(ms / 1000);
  const pad = (n: number) => (n < 10 ? "0" : "") + n;
  return total >= 3600
    ? `${Math.floor(total / 3600)}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`
    : `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}

function rewardLine(r: { status: string; xp: number; deskbits: number } | null) {
  if (!r || r.status !== "granted") return "";
  const parts: string[] = [];
  if (r.xp > 0) parts.push(`+${r.xp} Buddy XP`);
  if (r.deskbits > 0) parts.push(`+${r.deskbits} deskbits`);
  return parts.join(" · ");
}

function Ring({ fraction, label, sub }: { fraction: number; label: string; sub: string }) {
  const r = 26;
  const c = 2 * Math.PI * r;
  return (
    <span className="fx-ring" aria-hidden="true">
      <svg width="68" height="68" viewBox="0 0 68 68">
        <circle cx="34" cy="34" r={r} className="fx-ring__track" />
        <circle cx="34" cy="34" r={r} className="fx-ring__bar" strokeDasharray={c} strokeDashoffset={c * (1 - Math.min(1, Math.max(0, fraction)))} transform="rotate(-90 34 34)" />
      </svg>
      <span className="fx-ring__text">
        <strong>{label}</strong>
        <span>{sub}</span>
      </span>
    </span>
  );
}

function WelcomeBack({ onConfirm, onNotNow, busy, activity }: { onConfirm: () => void; onNotNow: () => void; busy: boolean; activity: string }) {
  const yes = useRef<HTMLButtonElement>(null);
  const no = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    yes.current?.focus();
  }, []);
  function onKey(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      onNotNow();
    } else if (e.key === "Tab") {
      // Two buttons: keep Tab inside the pop-up.
      const to = document.activeElement === yes.current ? no.current : yes.current;
      if (e.shiftKey || document.activeElement === no.current || document.activeElement === yes.current) {
        e.preventDefault();
        to?.focus();
      }
    }
  }
  return (
    <div className="fx-backdrop" onKeyDown={onKey}>
      <div className="fx-popup" role="dialog" aria-modal="true" aria-labelledby="fx-pop-h" aria-describedby="fx-pop-d">
        <h2 id="fx-pop-h" className="t-h2" style={{ margin: 0 }}>Welcome back. Your block finished.</h2>
        <p id="fx-pop-d" className="t-body" style={{ margin: 0 }}>
          Your {activityLabel(activity).toLowerCase()} block is done. Tap below to add its rewards. You have up to {GRACE_MINUTES / 60} hour
          after the timer ended. If we don't hear back, this block earns nothing. Blocks you already finished today are kept. No camera, no talking.
        </p>
        <div className="fx-popup__actions">
          <button ref={yes} type="button" className="dt-btn dt-btn--primary" disabled={busy} onClick={onConfirm}>I'm still here</button>
          <button ref={no} type="button" className="dt-btn" onClick={onNotNow}>Not now</button>
        </div>
      </div>
    </div>
  );
}

export default function FocusTimerLayer() {
  const fb = useFocusBlock();
  const phone = useIsPhone();
  const { pathname } = useLocation();
  const [{ place, min }, setState] = useState(loadPlace);
  const [asking, setAsking] = useState(false); // "Cancel this Focus Block?" step
  const card = useRef<HTMLDivElement>(null);
  const drag = useRef<{ dx: number; dy: number; sx: number; sy: number } | null>(null);
  const moved = useRef(false); // a drag on the minimized ring must not also count as a click

  const save = useCallback((p: Place, m: boolean) => {
    setState({ place: p, min: m });
    try {
      localStorage.setItem(STORE, JSON.stringify("corner" in p ? { corner: p.corner, min: m } : { x: p.x, y: p.y, min: m }));
    } catch {
      /* private mode: it just won't be remembered */
    }
  }, []);

  // Keep a dragged position on screen, now and after the window is resized.
  const clamp = useCallback(() => {
    const el = card.current;
    if (!el || !("x" in place)) return;
    const x = Math.min(Math.max(0, place.x), Math.max(0, window.innerWidth - el.offsetWidth));
    const y = Math.min(Math.max(0, place.y), Math.max(0, window.innerHeight - el.offsetHeight));
    if (x !== place.x || y !== place.y) save({ x, y }, min);
  }, [place, min, save]);
  useLayoutEffect(clamp);
  useEffect(() => {
    window.addEventListener("resize", clamp);
    return () => window.removeEventListener("resize", clamp);
  }, [clamp]);

  const block = fb.block;
  useEffect(() => {
    if (!block) setAsking(false);
  }, [block]);

  if (phone) return null;
  const onDeskTime = pathname === "/desk-time";

  // After a block ends while the member is somewhere else: say so once, plainly.
  const r = fb.result;
  const notice = !block && r && !onDeskTime && (r.outcome === "abandoned" || r.outcome === "completed") ? r : null;

  if (!block && !notice) return null;
  if (onDeskTime) return null;

  const style: React.CSSProperties = "x" in place ? { left: place.x, top: place.y } : {};
  const cls = "fx-float" + ("corner" in place ? ` fx-float--${place.corner}` : "");

  function cycleCorner() {
    const cur = "corner" in place ? place.corner : "br";
    save({ corner: CORNERS[(CORNERS.indexOf(cur) + 1) % CORNERS.length] }, min);
  }
  function onGripDown(e: React.PointerEvent) {
    const el = card.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    drag.current = { dx: e.clientX - box.left, dy: e.clientY - box.top, sx: e.clientX, sy: e.clientY };
    moved.current = false;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }
  function onGripMove(e: React.PointerEvent) {
    const d = drag.current;
    const el = card.current;
    if (!d || !el) return;
    if (!moved.current && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 5) return;
    moved.current = true;
    const x = Math.min(Math.max(0, e.clientX - d.dx), Math.max(0, window.innerWidth - el.offsetWidth));
    const y = Math.min(Math.max(0, e.clientY - d.dy), Math.max(0, window.innerHeight - el.offsetHeight));
    setState({ place: { x, y }, min });
  }
  function onGripUp() {
    if (!drag.current) return;
    drag.current = null;
    if ("x" in place) save(place, min);
  }

  if (notice) {
    const done = notice.outcome === "completed";
    return (
      <div ref={card} className={cls} style={style} role="status">
        <div className="fx-card">
          <strong className="t-body">{done ? "Block finished. Nice one." : "Your focus session ended."}</strong>
          {done ? (
            rewardLine(notice.reward) && <span className="t-body-sm">{rewardLine(notice.reward)}</span>
          ) : (
            <span className="t-body-sm">
              {notice.reason === "paused_too_long"
                ? "That block was on hold for over an hour, so it earned nothing."
                : "We didn't hear back within an hour of that block, so it earned no XP and no milestone progress."}{" "}
              Nothing else was taken away.
            </span>
          )}
          <div className="fx-actions">
            {!done && <Link to="/desk-time" className="dt-btn dt-btn--primary fx-btn">Start a new Focus Block</Link>}
            <button type="button" className="dt-btn fx-btn" onClick={fb.dismissResult}>Dismiss</button>
          </div>
        </div>
      </div>
    );
  }

  if (!block) return null;
  const waiting = block.phase === "awaiting_confirm";
  const leftMin = Math.ceil(fb.remainingMs / 60_000);
  const fraction = waiting ? 1 : 1 - leftMin / block.minutes;
  const spoken = waiting
    ? "Block finished. Waiting for you to confirm."
    : `${block.held ? "On hold, " : ""}${leftMin} ${leftMin === 1 ? "minute" : "minutes"} left`;

  return (
    <>
      <div ref={card} className={cls + (min ? " fx-float--min" : "")} style={style}>
        {min ? (
          <button
            type="button"
            className="fx-ringbtn"
            title="Drag to move, click to open"
            aria-label={`${spoken}. Open the Focus Block timer.`}
            onPointerDown={onGripDown}
            onPointerMove={onGripMove}
            onPointerUp={onGripUp}
            onPointerCancel={onGripUp}
            onClick={() => {
              if (moved.current) {
                moved.current = false;
                return;
              }
              save(place, false);
            }}
          >
            <Ring fraction={fraction} label={waiting ? "Done" : String(leftMin)} sub={waiting ? "tap" : block.held ? "paused" : "min"} />
          </button>
        ) : (
          <section className="fx-card" aria-label="Focus Block timer">
            <div className="fx-head">
              <span className="fx-grip" aria-hidden="true" onPointerDown={onGripDown} onPointerMove={onGripMove} onPointerUp={onGripUp} onPointerCancel={onGripUp} title="Drag to move" />
              <span className="t-body-sm" style={{ fontWeight: 700 }}>{activityLabel(block.activity)} · {block.minutes} min</span>
              <span className="fx-head__spacer" />
              <button type="button" className="fx-icon" onClick={cycleCorner} aria-label="Move to another corner" title="Move to another corner">⇄</button>
              <button type="button" className="fx-icon" onClick={() => save(place, true)} aria-label="Minimize" title="Minimize">–</button>
            </div>

            {waiting ? (
              <>
                <strong className="t-body">Still at your desk?</strong>
                <span className="t-body-sm">Tap to add this block's rewards. If we don't hear back within an hour of the timer ending, it earns nothing.</span>
                <div className="fx-actions">
                  <button type="button" className="dt-btn dt-btn--primary fx-btn" disabled={fb.busy} onClick={() => void fb.confirm()}>I'm still here</button>
                </div>
              </>
            ) : asking ? (
              <>
                <strong className="t-body">Cancel this Focus Block?</strong>
                <span className="t-body-sm">It earns nothing and costs nothing. What you've already earned stays.</span>
                <div className="fx-actions">
                  <button type="button" className="dt-btn fx-btn" onClick={() => setAsking(false)}>Keep going</button>
                  <button type="button" className="dt-btn dt-btn--primary fx-btn" disabled={fb.busy} onClick={() => void fb.cancel()}>Yes, cancel</button>
                </div>
              </>
            ) : (
              <>
                <span role="timer" aria-label={spoken} className="fx-clock">{clockText(fb.remainingMs)}</span>
                <span className="t-caption text-muted">{block.held ? "On hold. Time isn't counting." : `${leftMin} min left`}</span>
                <div aria-hidden="true" className="fx-bar"><div className="fx-bar__fill" style={{ width: Math.min(100, Math.max(0, Math.round((1 - fb.remainingMs / (block.minutes * 60_000)) * 100))) + "%" }} /></div>
                <div className="fx-actions">
                  <button type="button" className="dt-btn fx-btn" disabled={fb.busy} onClick={block.held ? fb.resume : fb.hold}>{block.held ? "Resume" : "Pause"}</button>
                  <button type="button" className="dt-btn fx-btn" disabled={fb.busy} onClick={() => setAsking(true)}>Cancel</button>
                </div>
              </>
            )}
            {fb.error && <span className="t-caption" role="alert">{fb.error}</span>}
          </section>
        )}
      </div>
      {waiting && !fb.popupDismissed && (
        <WelcomeBack activity={block.activity} busy={fb.busy} onConfirm={() => void fb.confirm()} onNotNow={fb.dismissPopup} />
      )}
    </>
  );
}

import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { STICKY_MAX, stickyDate, useMyStickies, type Board, type BoardSticky, type LeaveReason } from "../lib/useDeskStickies";

// Desk Stickies UI (design: Debbie_UI_Decisions_2026-11-24_v1.md, items 7 and 9).
//   <PinBoard>          the visitor's view of a desk's pin board (member profile page)
//   <StickiesSidePanel> the "Leave a Desk Sticky" card beside it, with the popup
//   <MyPinBoard>        the owner's own pin board on My Desk: Keep in Buddybook or Trash
// Every rule is enforced on the server; this file only shows what the server says.

const REASON_TEXT: Partial<Record<LeaveReason, string>> = {
  not_checked_in: "Check in today to leave a Desk Sticky. Visiting and looking around is always open.",
  full: "This week’s board is full. Try again next week.",
  restricted: "Desk Stickies are paused for you right now.",
  self: "This is your own desk. Your Desk Stickies list is on My Desk.",
};

function Note({ s, onReport }: { s: BoardSticky; onReport: (id: string) => Promise<string> }) {
  const [state, setState] = useState<"idle" | "sending" | "done" | "error">("idle");
  return (
    <li className="ds-note">
      <p className="ds-note__body">{s.body}</p>
      <p className="ds-note__meta">
        <span>{s.mine ? "You" : s.sender_name} · {stickyDate(s.created_at)}</span>
        {!s.mine && (
          state === "done" ? (
            <span role="status">Thanks. The mods have been told.</span>
          ) : (
            <button
              type="button"
              className="ds-link"
              disabled={state === "sending"}
              onClick={async () => {
                setState("sending");
                try {
                  await onReport(s.id);
                  setState("done");
                } catch {
                  setState("error");
                }
              }}
            >
              {state === "error" ? "Couldn’t report. Try again" : "Report"}
            </button>
          )
        )}
      </p>
    </li>
  );
}

export function PinBoard({ ownerName, board, error, onReport }: { ownerName: string; board: Board | null; error: boolean; onReport: (id: string) => Promise<string> }) {
  return (
    <>
      <h2 id="mp-pin" className="md-h2" style={{ marginTop: 8 }}>{ownerName}’s pin board</h2>
      {error && <p className="text-muted t-body-sm" role="alert" style={{ margin: 0 }}>Couldn’t load the pin board. Check your connection and try again.</p>}
      {!error && !board && <p className="text-muted t-body-sm" role="status" style={{ margin: 0 }}>Loading the pin board…</p>}
      {board && (
        <div className="mp-cork ds-cork">
          {board.stickies.length === 0 ? (
            <span>No stickies yet this week. Be the first to leave one.</span>
          ) : (
            <ul className="ds-notes" aria-labelledby="mp-pin">
              {board.stickies.map((s) => <Note key={s.id} s={s} onReport={onReport} />)}
            </ul>
          )}
        </div>
      )}
    </>
  );
}

function LeaveDialog({ ownerName, onClose, onSend }: { ownerName: string; onClose: () => void; onSend: (text: string) => Promise<string> }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    area.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  const left = STICKY_MAX - text.length;

  async function send() {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    setMsg("");
    try {
      const r = await onSend(t);
      if (r === "ok") { onClose(); return; }
      setMsg(
        REASON_TEXT[r as LeaveReason] ??
          (r === "off" ? `${ownerName} isn’t taking Desk Stickies right now.` : r === "bad_body" ? `Write between 1 and ${STICKY_MAX} characters.` : "That didn’t go through. Try again."),
      );
    } catch {
      setMsg("That didn’t go through. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="ds-backdrop" onClick={onClose}>
      <div className="card ds-dialog" role="dialog" aria-modal="true" aria-labelledby="ds-dlg-title" onClick={(e) => e.stopPropagation()}>
        <h2 id="ds-dlg-title" className="md-h2">Leave a Desk Sticky</h2>
        <label className="t-body-sm" htmlFor="ds-text">A short note for {ownerName}’s pin board</label>
        <textarea
          id="ds-text"
          ref={area}
          className="ds-text"
          rows={4}
          maxLength={STICKY_MAX}
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-describedby="ds-count ds-who"
        />
        <p id="ds-count" className="t-body-sm text-muted" style={{ margin: 0 }} aria-live="polite">{left} characters left</p>
        <p id="ds-who" className="t-body-sm text-muted" style={{ margin: 0 }}>
          Other signed-in members can see it on this pin board with your name, and {ownerName} can keep it or trash it. It isn’t public on the internet.
        </p>
        {msg && <p className="t-body-sm" role="alert" style={{ margin: 0 }}>{msg}</p>}
        <div className="ds-actions">
          <button type="button" className="kdl-btn" onClick={onClose}>Cancel</button>
          <button type="button" className="kdl-btn kdl-btn--primary" disabled={busy || text.trim().length === 0} onClick={() => void send()}>
            {busy ? "Sending…" : "Send sticky"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function StickiesSidePanel({ ownerName, board, onLeave }: { ownerName: string; board: Board | null; onLeave: (text: string) => Promise<string> }) {
  const [open, setOpen] = useState(false);
  const reason = board?.can_leave;
  return (
    <section className="card" aria-labelledby="mp-stickies">
      <h2 id="mp-stickies" className="md-h2">Desk Stickies</h2>
      <p className="text-muted t-body-sm" style={{ margin: 0 }}>
        Short notes from visitors who have checked in. They refresh each week, and {ownerName} chooses which ones to keep.
      </p>
      {reason === "off" ? (
        <p className="text-muted t-body-sm" style={{ margin: 0 }}>{ownerName} isn’t taking Desk Stickies right now.</p>
      ) : (
        <>
          <button type="button" className="kdl-btn kdl-btn--primary mp-btn" disabled={!board || reason !== "ok"} onClick={() => setOpen(true)}>
            Leave a Desk Sticky
          </button>
          {reason && reason !== "ok" && REASON_TEXT[reason] && (
            <p className="text-muted t-body-sm" style={{ margin: 0 }}>
              {REASON_TEXT[reason]}{" "}
              {reason === "not_checked_in" && <Link to="/">Go to Home</Link>}
            </p>
          )}
        </>
      )}
      {open && <LeaveDialog ownerName={ownerName} onClose={() => setOpen(false)} onSend={onLeave} />}
    </section>
  );
}

/** The owner's own pin board on My Desk (below the desk): this week's stickies, each with Keep in Buddybook or Trash. */
export function MyPinBoard() {
  const { data, error, keep, trash } = useMyStickies();
  const [confirm, setConfirm] = useState<string | null>(null);
  const [msg, setMsg] = useState("");

  async function run(fn: () => Promise<string>, done: string) {
    setMsg("");
    try {
      const r = await fn();
      setMsg(r === "ok" ? done : "That one is no longer on your board.");
    } catch {
      setMsg("That didn’t go through. Try again.");
    }
    setConfirm(null);
  }

  return (
    <section className="card md-pin" aria-labelledby="md-pin-h">
      <div className="row-between" style={{ alignItems: "baseline", gap: "var(--space-3)", flexWrap: "wrap" }}>
        <h2 id="md-pin-h" className="md-h2">Your pin board</h2>
        {data && <span className="ard-eyebrow">THIS WEEK · {data.count} OF {data.cap}</span>}
      </div>
      <p className="text-muted t-body-sm" style={{ margin: 0 }}>
        Desk Stickies visitors leave on your desk. They refresh each week, and you choose which ones to keep. Only you see the Keep and Trash buttons.
      </p>
      <div className="mp-cork ds-cork">
        {error && <span role="alert">Couldn’t load your pin board. Check your connection and try again.</span>}
        {!error && !data && <span role="status">Loading your pin board…</span>}
        {data && data.stickies.length === 0 && <span>No stickies on your board this week.</span>}
        {data && data.stickies.length > 0 && (
          <ul className="ds-notes" aria-labelledby="md-pin-h">
            {data.stickies.map((s) => (
              <li key={s.id} className="ds-note">
                <p className="ds-note__body">{s.body}</p>
                {confirm === s.id ? (
                  <div className="ds-actions">
                    <span className="t-body-sm">Trash for good? It can’t be undone.</span>
                    <button type="button" className="kdl-btn" onClick={() => setConfirm(null)}>Keep it on the board</button>
                    <button type="button" className="kdl-btn" onClick={() => void run(() => trash(s.id), "Trashed.")}>Yes, trash</button>
                  </div>
                ) : (
                  // Sender on the left, two square icon buttons on the right (design, 12 Dec 2026). Same names as tooltips and screen-reader names.
                  <div className="ds-note__row">
                    <span className="ds-note__from">{s.is_new ? "New · " : ""}{s.sender_name}</span>
                    <span className="ds-note__icons">
                      <button type="button" className="ds-ibtn ds-ibtn--keep" aria-label="Keep in Buddybook" title="Keep in Buddybook" onClick={() => void run(() => keep(s.id), "Kept in your Buddybook.")}>
                        <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true"><path d="M5 2.500h10v15l-5-3.500-5 3.500z" /></svg>
                      </button>
                      <button type="button" className="ds-ibtn" aria-label="Trash" title="Trash" onClick={() => setConfirm(s.id)}>
                        <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3.500 5.500h13M8 5.500V3.500h4v2M5.500 5.500l.8 11h7.400l.8-11M8.500 9v5M11.500 9v5" /></svg>
                      </button>
                    </span>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      {data && data.stickies.length > 0 && <span className="t-body-sm text-muted">Ones you don’t keep leave the board when the week ends.</span>}
      <div role="status" aria-live="polite">{msg && <span className="t-body-sm">{msg}</span>}</div>
    </section>
  );
}

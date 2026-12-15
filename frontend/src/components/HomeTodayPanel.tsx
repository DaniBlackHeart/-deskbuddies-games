import { useState } from "react";
import { Link } from "react-router-dom";
import { useFocusBlock } from "../lib/useFocusBlock";
import { LENGTHS, lengthLabel } from "../lib/focusBlock";
import { useIsPhone } from "../lib/useIsPhone";
import { useBrainBreakStatus } from "../lib/useBrainBreakStatus";
import DailyRewardsStrip from "./DailyRewardsStrip";

// Today (Debbie Home design): Focus Block and Brain Break in one panel.
//
// Focus Block runs on the real server clock (the same focus-block function Desk
// Time uses). Starting from Home picks "Work" as the activity and no goal; Desk
// Time has the full form (activity, private goal). Pause and Cancel live on the
// floating timer and Desk Time. On a phone this card only shows a note. Brain Break opens
// today's Five Tiles and shows whether it is done (same status as Reality Break).

function clock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function FocusCard() {
  const fb = useFocusBlock();
  const phone = useIsPhone();
  const [minutes, setMinutes] = useState<number>(30);

  return (
    <div className="ht-card">
      <h3 className="t-h3" style={{ margin: 0 }}>
        Focus Block
      </h3>
      <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>
        Time on your own terms. Works inside or outside Discord voice.
      </p>

      {fb.loading ? (
        <p className="t-body-sm text-muted" style={{ margin: "12px 0 0" }}>
          Checking your desk…
        </p>
      ) : fb.block ? (
        <>
          <div className="ht-clock" role="timer" aria-label={fb.block.phase === "awaiting_confirm" ? "Block finished" : `${fb.block.held ? "On hold, " : ""}${clock(fb.remainingMs)} left`}>
            <span className="ht-clock__time" aria-hidden="true">
              {fb.block.phase === "awaiting_confirm" ? "Done" : clock(fb.remainingMs)}
            </span>
            <span className="t-caption text-muted">
              {fb.block.phase === "awaiting_confirm" ? "Tap below to add its rewards" : fb.block.held ? "On hold" : `${lengthLabel(fb.block.minutes)} block`}
            </span>
          </div>
          <div className="ht-actions">
            {fb.block.phase === "awaiting_confirm" ? (
              <button type="button" className="btn btn-primary" disabled={fb.busy} onClick={() => void fb.confirm()}>
                I'm still here
              </button>
            ) : phone ? null : (
              <button type="button" className="btn btn-secondary" disabled={fb.busy} onClick={() => void (fb.block?.held ? fb.resume() : fb.hold())}>
                {fb.block.held ? "Resume" : "Pause"}
              </button>
            )}
            <Link to="/desk-time" className="db-link">
              Open Desk Time
            </Link>
          </div>
        </>
      ) : phone ? (
        <p className="t-body-sm" style={{ margin: "12px 0 0" }}>
          Focus Blocks are only on the website for now. Open Debbie on a computer to start one.
        </p>
      ) : (
        <>
          {fb.result && (
            <p className="t-body-sm" role="status" style={{ margin: "12px 0 0" }}>
              {fb.result.outcome === "completed"
                ? "Block finished. Nice work."
                : fb.result.outcome === "abandoned"
                  ? "Your focus session ended. That block earned nothing; everything else is kept."
                  : "Block cancelled. Nothing you've earned is lost."}
              {fb.result.reward && fb.result.reward.deskbits > 0 ? ` +${fb.result.reward.deskbits} deskbits` : ""}{" "}
              <button type="button" className="ht-link" onClick={fb.dismissResult}>
                Dismiss
              </button>
            </p>
          )}
          <div role="group" aria-label="Focus length" className="ht-lengths">
            {LENGTHS.map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={minutes === m}
                className={"md-seg" + (minutes === m ? " md-seg--on" : "")}
                onClick={() => setMinutes(m)}
              >
                {lengthLabel(m)}
              </button>
            ))}
          </div>
          <button type="button" className="btn btn-primary ht-start" disabled={fb.busy} onClick={() => void fb.start(minutes, "work", "")}>
            Start Focus Block
          </button>
        </>
      )}
      {fb.error && (
        <p className="t-body-sm" role="alert" style={{ margin: "8px 0 0" }}>
          {fb.error}
        </p>
      )}
    </div>
  );
}

// Brain Break: today's word puzzle (Five Tiles, the same word for everyone). The status
// comes from the same call Reality Break uses, so the two always agree.
const BRAIN_BREAK_KEYS = ["daily-puzzle", "daily-trivia", "daily-anagram", "daily-sudoku", "daily-word-search"];

function BrainBreakCard() {
  const ended = useBrainBreakStatus();
  const done = !!ended["daily-puzzle"];
  const doneCount = BRAIN_BREAK_KEYS.filter((k) => ended[k]).length;
  return (
    <div className="ht-card">
      <h3 className="t-h3" style={{ margin: 0 }}>
        Brain Break
      </h3>
      <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>
        Today's word puzzle, the same for everyone.
      </p>
      <div className="row-between" style={{ alignItems: "center", marginTop: 12, gap: 12 }}>
        <span className="t-body-sm" style={{ fontWeight: 700 }}>
          {done ? "Done today" : "Not played yet"}
        </span>
        <Link to="/games/daily-puzzle" className={"btn " + (done ? "btn-done" : "btn-primary")} aria-label={done ? "See result for Five Tiles" : "Play Five Tiles"}>
          {done ? "See result" : "Play"}
        </Link>
      </div>
      <p className="t-caption text-muted" style={{ margin: "8px 0 0" }}>
        {done ? "Come back after the reset for a new one. " : "Playing earns XP and deskbits, win or lose. "}
        {doneCount} of {BRAIN_BREAK_KEYS.length} Brain Breaks done today.{" "}
        <Link to="/games" className="db-link">
          See all Brain Breaks
        </Link>
      </p>
    </div>
  );
}

export default function HomeTodayPanel({ className }: { className?: string }) {
  return (
    <section className={"db-panel" + (className ? " " + className : "")} aria-labelledby="today">
      <h2 id="today" className="t-h2" style={{ margin: 0 }}>
        Today
      </h2>
      <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>
        A couple of good ways to spend it. Pick one, or none.
      </p>
      <div className="ht-stack">
        <DailyRewardsStrip />
        <FocusCard />
        <BrainBreakCard />
      </div>
    </section>
  );
}

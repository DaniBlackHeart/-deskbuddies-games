import { Link } from "react-router-dom";
import { useDailyRewards } from "../lib/useDailyRewards";
import { useBrainBreakStatus } from "../lib/useBrainBreakStatus";

// "Today's rewards" (Debbie Home design, 16 Dec): the top of Today. One list of rows: rewarded
// games, Focus Blocks and Brain Breaks, each with a count, pips and "Done for today". The Brain
// Breaks row also holds today's word puzzle (Play / See result) and "See all Brain Breaks".
// Games and Focus Block numbers come from the server's record of the day (my_daily_rewards()).
// While earning is off the games and Focus Block rows are left out, but the Brain Breaks row
// stays, because it is also how a member reaches today's puzzle. When the one daily XP limit is
// full, nothing else pays (deskbits included), so every row reads as done.

const BRAIN_BREAK_KEYS = ["daily-puzzle", "daily-trivia", "daily-anagram", "daily-sudoku", "daily-word-search"];

function Tick() {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
      <path d="M4 10.5l4 4 8-9" />
    </svg>
  );
}

function Row({ label, used, cap, done, children }: { label: string; used: number; cap: number; done: boolean; children?: React.ReactNode }) {
  return (
    <li className="dr__row">
      <div className="dr__head">
        <span className="t-body-sm" style={{ fontWeight: 700 }}>
          {label}
        </span>
        <span className="dr__count">
          {used} of {cap}
        </span>
      </div>
      <div className="dr__meta">
        <span className="dr__pips" aria-hidden="true">
          {Array.from({ length: cap }, (_, i) => (
            <span key={i} className={"dr__pip" + (i < used ? " dr__pip--on" : "")} />
          ))}
        </span>
        {done ? (
          <span className="dr__done t-caption">
            <Tick /> Done for today
          </span>
        ) : (
          <span className="t-caption text-muted">{cap - used} left today</span>
        )}
      </div>
      {children}
    </li>
  );
}

export default function DailyRewardsStrip() {
  const d = useDailyRewards();
  const ended = useBrainBreakStatus();
  const bbDone = BRAIN_BREAK_KEYS.filter((k) => ended[k]).length;
  const puzzleDone = !!ended["daily-puzzle"];

  const earning = !!d && d.enabled;
  const gamesCap = d && earning && d.games.cap > 0 ? d.games.cap : null;
  const focusCap = d && earning && d.focus.cap > 0 ? d.focus.cap : null;
  const gamesUsed = d?.games.used ?? 0;
  const focusUsed = d?.focus.used ?? 0;
  const xpFull = !!d && earning && d.xp_full;

  const bbUsed = xpFull ? BRAIN_BREAK_KEYS.length : bbDone;
  const allUsed =
    earning &&
    (xpFull ||
      ((gamesCap === null || gamesUsed >= gamesCap) &&
        (focusCap === null || focusUsed >= focusCap) &&
        bbDone >= BRAIN_BREAK_KEYS.length));

  return (
    <div role="group" aria-labelledby="dailyh" className="ht-card dr">
      <div>
        <h3 id="dailyh" className="t-h3" style={{ margin: 0 }}>
          Today's rewards
        </h3>
        <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>
          What can still pay today. Resets at midnight, Manila time.
        </p>
      </div>
      <ul className="dr__list">
        {gamesCap !== null && <Row label="Rewarded games" used={xpFull ? gamesCap : Math.min(gamesUsed, gamesCap)} cap={gamesCap} done={xpFull || gamesUsed >= gamesCap} />}
        {focusCap !== null && <Row label="Focus Blocks" used={xpFull ? focusCap : Math.min(focusUsed, focusCap)} cap={focusCap} done={xpFull || focusUsed >= focusCap} />}
        <Row label="Brain Breaks" used={bbUsed} cap={BRAIN_BREAK_KEYS.length} done={xpFull || bbDone >= BRAIN_BREAK_KEYS.length}>
          <p className="t-caption text-muted" style={{ margin: "2px 0 0" }}>
            Today's word puzzle, the same for everyone. {puzzleDone ? "Done today." : "Not played yet."}
          </p>
          <div className="dr__actions">
            <Link
              to="/games/daily-puzzle"
              className={"btn " + (puzzleDone ? "btn-done" : "btn-secondary")}
              aria-label={puzzleDone ? "See result for Five Tiles" : "Play Five Tiles"}
            >
              {puzzleDone ? "See result" : "Play"}
            </Link>
            <Link to="/games" className="db-link" style={{ fontWeight: 700 }}>
              See all Brain Breaks
            </Link>
          </div>
        </Row>
      </ul>
      {allUsed && (
        <p className="t-body-sm" role="status" style={{ margin: 0, fontWeight: 700 }}>
          You've used all of today's rewards. You can keep playing for fun, but nothing more pays until the reset.
        </p>
      )}
      <p className="t-caption text-muted" style={{ margin: 0 }}>
        Anything past these still counts toward your Keepsakes and Weekly Wins. It just doesn't pay.
      </p>
      <details className="dr__how">
        <summary className="t-body-sm">How the daily limit works</summary>
        <ul className="t-body-sm">
          {gamesCap !== null && (
            <li>
              <b>Rewarded games.</b> Your first {gamesCap} finished games of the day, any game. Win or lose, they count.
            </li>
          )}
          {focusCap !== null && (
            <li>
              <b>Focus Blocks.</b> Up to {focusCap} confirmed blocks a day.
            </li>
          )}
          <li>
            <b>Brain Breaks.</b> Each of the five daily puzzles once.
          </li>
          <li>
            <b>One XP limit.</b> Everything you earn also counts toward one daily XP limit. When it is full, nothing else pays until the reset, deskbits included.
          </li>
          <li>
            <b>Game pots.</b> Winnings from a pot are counted separately.
          </li>
        </ul>
      </details>
    </div>
  );
}

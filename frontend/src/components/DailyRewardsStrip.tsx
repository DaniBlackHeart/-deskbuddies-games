import { useDailyRewards, type DailyCount } from "../lib/useDailyRewards";

// "Today's rewards" (Debbie Home design, 16 Dec): a strip at the top of Today that shows what
// can still pay today: rewarded games, Focus Blocks and Brain Breaks, each as a count, pips and
// "Done for today". All numbers come from the server's record of the day. A card for something
// that is switched off in the reward config is left out, and the whole strip hides while earning
// is off. When the one daily XP limit is full, nothing else pays (deskbits included), so every
// card reads as done.

type Item = { key: string; label: string; c: DailyCount };

function Tick() {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
      <path d="M4 10.5l4 4 8-9" />
    </svg>
  );
}

export default function DailyRewardsStrip() {
  const d = useDailyRewards();
  if (!d || !d.enabled) return null;

  const items: Item[] = [
    { key: "games", label: "Rewarded games", c: d.games },
    { key: "focus", label: "Focus Blocks", c: d.focus },
    { key: "brain", label: "Brain Breaks", c: d.brain },
  ].filter((i) => i.c.active && i.c.cap > 0);
  if (items.length === 0) return null;

  const allUsed = d.xp_full || items.every((i) => i.c.used >= i.c.cap);
  const cap = (k: "games" | "focus") => (d[k].active && d[k].cap > 0 ? d[k].cap : null);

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
      <ul className="dr__grid">
        {items.map(({ key, label, c }) => {
          const done = d.xp_full || c.used >= c.cap;
          const used = d.xp_full ? c.cap : Math.min(c.used, c.cap);
          return (
            <li key={key} className={"dr__item" + (done ? " dr__item--done" : "")}>
              <span className="t-body-sm" style={{ fontWeight: 700 }}>
                {label}
              </span>
              <span className="dr__count">
                {used} of {c.cap}
              </span>
              <span className="dr__pips" aria-hidden="true">
                {Array.from({ length: c.cap }, (_, i) => (
                  <span key={i} className={"dr__pip" + (i < used ? " dr__pip--on" : "")} />
                ))}
              </span>
              {done ? (
                <span className="dr__done t-caption">
                  <Tick /> Done for today
                </span>
              ) : (
                <span className="t-caption text-muted">{c.cap - used} left today</span>
              )}
            </li>
          );
        })}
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
          {cap("games") && (
            <li>
              <b>Rewarded games.</b> Your first {cap("games")} finished games of the day, any game. Win or lose, they count.
            </li>
          )}
          {cap("focus") && (
            <li>
              <b>Focus Blocks.</b> Up to {cap("focus")} confirmed blocks a day.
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

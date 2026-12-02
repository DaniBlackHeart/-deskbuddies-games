import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import PixelIcon, { type PixelIconName } from "./PixelIcon";
import TodaysPlayers, { type DailyBoard, type Reply } from "./TodaysPlayers";
import { useDailyPlayers } from "../lib/useDailyPlayers";
import type { ChipTone } from "../lib/dailyFrame";

// Shared frame of the five daily game pages (canvas "Debbie | Daily games pages", 2 Dec 2026):
// header (game icon, title, blurb, level chip, status chip, Rules), left column (time or tries, streak, what it pays, how it ranks),
// the game in the middle, and Today's players on the right. The game itself is the children, untouched.
// Pay amounts and streak come from the server (live reward rules; migration 0078). Nothing about money is typed here.

const GAME: Record<DailyBoard, { icon: PixelIconName; rank: string }> = {
  five_tiles: { icon: "game-daily-puzzle", rank: "Fewest tries first, then fastest time." },
  minute_quiz: { icon: "game-trivia", rank: "Fastest correct answer wins." },
  letter_shuffle: { icon: "game-daily-anagram", rank: "Fastest solve of the scramble wins." },
  number_nook: { icon: "game-daily-sudoku", rank: "Fastest solve wins." },
  word_hunt: { icon: "game-daily-word-search", rank: "Fastest to find all eight wins." },
};

type Dyn = string | ((d: Reply | null, now: number) => string);

export default function DailyGameFrame({
  board, icon, title, blurb, level, chip, chipTone = "neutral", timeBig, timeSmall, timeLabel = "Time", onRules, refreshKey, leftExtra, children,
}: {
  board: DailyBoard;
  icon?: PixelIconName;
  title: string;
  blurb: string;
  /** Easy, Medium or Hard, or empty when the game has no level. */
  level?: string;
  /** Status chip text, or a function of the server facts (and the current time, for a running clock). */
  chip: string | ((d: Reply | null, now: number) => string);
  chipTone?: ChipTone;
  timeBig: Dyn;
  timeSmall: Dyn;
  timeLabel?: string;
  onRules: () => void;
  refreshKey?: string;
  /** Extra cards in the left column, just above "How it ranks" (for example the Five Tiles tile key). */
  leftExtra?: ReactNode;
  children: ReactNode;
}) {
  const { data, failed } = useDailyPlayers(board, refreshKey);
  // A one-second tick only while a status chip needs a running clock.
  const running = (typeof chip === "function" || typeof timeBig === "function") && data?.extras?.started_ms != null;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [running]);
  const dyn = (v: Dyn) => (typeof v === "function" ? v(data, now) : v);
  const chipText = typeof chip === "function" ? chip(data, now) : chip;
  const yesterday = data?.extras?.yesterday_word;
  const g = GAME[board];
  const you = data?.you.state;
  const pay = (p?: { xp: number; deskbits: number }) => (p ? `${p.xp} XP · ${p.deskbits} deskbits` : "…");

  return (
    <>
      <Link to="/games" className="page-back">‹ Back to Reality Break</Link>
      <header className="dg-head">
        <span className="dg-icon"><PixelIcon name={icon ?? g.icon} size={64} /></span>
        <div className="dg-head__text">
          <h1 className="t-h1" style={{ margin: 0 }}>{title}</h1>
          <p className="text-muted t-subtitle" style={{ margin: 0 }}>{blurb} Resets at midnight, Philippine time.</p>
          <div className="dg-chips">
            {level && <span className="dg-chip dg-chip--level">{level} today</span>}
            <span className={`dg-chip dg-chip--${chipTone}`} role="status">{chipText}</span>
          </div>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onRules}>❓ Rules</button>
      </header>

      <div className="dg-grid">
        <aside className="dg-left" aria-label="Your stats for this game">
          <div className="dg-tiles">
            <div className="dg-tile">
              <span className="dg-tile__label">{timeLabel}</span>
              <strong className="dg-tile__big">{dyn(timeBig)}</strong>
              <span className="dg-tile__small">{dyn(timeSmall)}</span>
            </div>
            <div className="dg-tile">
              <span className="dg-tile__label">Streak</span>
              <strong className="dg-tile__big"><PixelIcon name="buddy-streak" size={32} /> {data ? data.streak : "…"}</strong>
              <span className="dg-tile__small">{data && data.streak === 1 ? "day" : "days"}</span>
            </div>
          </div>
          <section className="dt-card dt-card--side" aria-labelledby={`pay-${board}`}>
            <h2 id={`pay-${board}`} className="t-h2" style={{ margin: 0 }}>What it pays</h2>
            <dl className="dg-pay">
              <div className={you === "solved" ? "dg-pay__row dg-pay__row--on" : "dg-pay__row"}><dt>Solved</dt><dd>{pay(data?.pays.solved)}</dd></div>
              <div className={you === "not_solved" ? "dg-pay__row dg-pay__row--on" : "dg-pay__row"}><dt>Played, not solved</dt><dd>{pay(data?.pays.played)}</dd></div>
            </dl>
            <p className="t-body-sm text-muted" style={{ margin: 0 }}>Provisional amounts. A daily earning limit applies.</p>
          </section>
          {leftExtra}
          {yesterday && (
            <section className="dg-tile dg-yesterday" aria-label="Yesterday's word">
              <span className="dg-tile__label">Yesterday’s word</span>
              <strong className="dg-yesterday__word">{yesterday}</strong>
            </section>
          )}
          <section className="dt-card dt-card--side" aria-labelledby={`rank-${board}`}>
            <h2 id={`rank-${board}`} className="t-h2" style={{ margin: 0 }}>How it ranks</h2>
            <p className="t-body-sm" style={{ margin: 0 }}>{g.rank}</p>
            <p className="t-body-sm text-muted" style={{ margin: 0 }}>Only solved attempts are ranked. You can see this board before you start, and it updates as people finish.</p>
          </section>
        </aside>

        <div className="dg-centre">{children}</div>

        <aside className="dg-right" aria-label="Today's players">
          <TodaysPlayers board={board} data={data} failed={failed} />
        </aside>
      </div>
    </>
  );
}

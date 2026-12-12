import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import PixelIcon, { type PixelIconName } from "./PixelIcon";
import TodaysPlayers, { type DailyBoard, type Reply } from "./TodaysPlayers";
import BrainBreaksTabs from "./BrainBreaksTabs";
import { useDailyPlayers } from "../lib/useDailyPlayers";
import type { ChipTone } from "../lib/dailyFrame";

/** "26 [XP icon] 350 [deskbits icon]": the same two small icons used across the app. */
function Amount({ p }: { p: { xp: number; deskbits: number } }) {
  return (
    <span className="dg-amt" role="img" aria-label={`${p.xp} XP and ${p.deskbits} deskbits`}>
      <PixelIcon name="buddy-xp" size={16} />{p.xp}
      <PixelIcon name="deskbits" size={16} />{p.deskbits}
    </span>
  );
}
const PLAYED_TEXT: Record<DailyBoard, string> = {
  five_tiles: "Played, not solved",
  minute_quiz: "Time up, wrong answer or gave up",
  letter_shuffle: "Time up or gave up",
  number_nook: "Five mistakes or gave up",
  word_hunt: "Gave up",
};

/** "What it pays" (Five Tiles: "Pays by guess"): the speed or guess bands, then what a played-but-not-solved game pays.
 *  Every number comes from the server (live reward rules). Falls back to the flat solved / played amounts if no bands exist. */
function PayCard({ board, data }: { board: DailyBoard; data: Reply | null }) {
  const ex = data?.extras;
  const bands = ex?.bands ?? [];
  const partial = ex?.partial_bands ?? [];
  const played = ex?.played ?? data?.pays.played;
  const you = data?.you.state;
  const row = (on: boolean) => "dg-pay__row" + (on ? " dg-pay__row--on" : "");
  const id = `pay-${board}`;
  if (!data) {
    return (
      <section className="dt-card dt-card--side" aria-labelledby={id}>
        <h2 id={id} className="t-h2" style={{ margin: 0 }}>What it pays</h2>
        <p className="text-muted t-body-sm" aria-busy="true" style={{ margin: 0 }}>Loading…</p>
      </section>
    );
  }
  const note = board === "five_tiles" ? "Provisional amounts. A daily earning limit applies." : "Provisional amounts. Time bands are provisional too. Level doesn’t change the pay. A daily earning limit applies.";
  return (
    <section className="dt-card dt-card--side" aria-labelledby={id}>
      <h2 id={id} className="t-h2" style={{ margin: 0 }}>{board === "five_tiles" ? "Pays by guess" : "What it pays"}</h2>
      {bands.length === 0 ? (
        <dl className="dg-pay">
          <div className={row(you === "solved")}><dt>Solved</dt><dd><Amount p={data.pays.solved} /></dd></div>
          <div className={row(you === "not_solved")}><dt>Played, not solved</dt><dd><Amount p={data.pays.played} /></dd></div>
        </dl>
      ) : board === "five_tiles" ? (
        <>
          <p className="dg-pay__head">Solved, by guess number</p>
          <dl className="dg-pay-grid">
            {bands.map((b) => (
              <div key={b.label} className={row(b.mine)}>
                <dt>{b.label}</dt>
                <dd className="dg-amt dg-amt--stack" role="img" aria-label={`${b.xp} XP and ${b.deskbits} deskbits`}>
                  <span><PixelIcon name="buddy-xp" size={16} />{b.xp}</span>
                  <span><PixelIcon name="deskbits" size={16} />{b.deskbits}</span>
                </dd>
              </div>
            ))}
          </dl>
          {played && <dl className="dg-pay dg-pay--solo"><div className={row(you === "not_solved")}><dt>{PLAYED_TEXT.five_tiles}</dt><dd><Amount p={played} /></dd></div></dl>}
        </>
      ) : (
        <>
          <p className="dg-pay__head">Solved, by how fast</p>
          <dl className="dg-pay">
            {bands.map((b) => (
              <div key={b.label} className={row(b.mine)}><dt>{b.label}</dt><dd><Amount p={b} /></dd></div>
            ))}
          </dl>
          {board === "word_hunt" ? (
            <>
              <p className="dg-pay__head">Not solved, by words found</p>
              <dl className="dg-pay">
                {partial.map((b) => (
                  <div key={b.label} className={row(b.mine)}><dt>{b.label}</dt><dd><Amount p={b} /></dd></div>
                ))}
                {played && <div className={row(false)}><dt>0 to 2 words</dt><dd><Amount p={played} /></dd></div>}
                {played && <div className={row(false)}><dt>Gave up</dt><dd><Amount p={played} /></dd></div>}
              </dl>
            </>
          ) : (
            <>
              <p className="dg-pay__head">Played, not solved</p>
              {played && <dl className="dg-pay"><div className={row(you === "not_solved")}><dt>{PLAYED_TEXT[board]}</dt><dd><Amount p={played} /></dd></div></dl>}
            </>
          )}
        </>
      )}
      <p className="t-body-sm text-muted" style={{ margin: 0 }}>{note}</p>
    </section>
  );
}

// Shared frame of the five daily game pages (canvas "Debbie | Daily games pages", 2 Dec 2026):
// header (game icon, title, blurb, level chip, status chip, Rules), left column (time or guesses, streak, what it pays, how it ranks),
// the game in the middle, and Today's players on the right. The game itself is the children, untouched.
// Pay amounts and streak come from the server (live reward rules; migration 0078). Nothing about money is typed here.

const GAME: Record<DailyBoard, { icon: PixelIconName; rank: string }> = {
  five_tiles: { icon: "game-daily-puzzle", rank: "Fewest guesses first, then fastest time." },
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

  return (
    <>
      <Link to="/games" className="page-back">‹ Back to Reality Break</Link>
      <div className="bb-head">
        <h1 className="t-h1" style={{ margin: 0 }}>Brain Breaks</h1>
        <p className="text-muted t-subtitle" style={{ margin: 0 }}>Five little puzzles, one new set a day at midnight, Philippine time. One go each.</p>
      </div>
      <BrainBreaksTabs board={board} data={data} />
      <header className="dg-head">
        <div className="dg-head__left">
          <span className="dg-icon"><PixelIcon name={icon ?? g.icon} size={64} /></span>
          <div className="dg-head__text">
            <h2 className="t-h1" style={{ margin: 0 }}>{title}</h2>
            <p className="text-muted t-subtitle" style={{ margin: 0 }}>{blurb}</p>
          </div>
        </div>
        <div className="dg-chips">
          {level && <span className="dg-chip dg-chip--level">{level} today</span>}
          <span className={`dg-chip dg-chip--${chipTone}`} role="status">{chipText}</span>
          <button type="button" className="dg-rules" onClick={onRules}>
            <span className="dg-rules__q" aria-hidden="true">?</span>Rules
          </button>
        </div>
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
          <PayCard board={board} data={data} />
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

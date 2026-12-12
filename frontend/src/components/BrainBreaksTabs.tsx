import { useEffect, useState, type MouseEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import Modal from "./Modal";
import PixelIcon, { type PixelIconName } from "./PixelIcon";
import type { Reply } from "./TodaysPlayers";
import { useBrainBreakTabs } from "../lib/useBrainBreakTabs";
import { BRAIN_BREAK_TABS, fmtClock, tabFacts, type BrainBreakBoard, type TabState } from "../lib/dailyFrame";

// The Brain Breaks tab strip (canvas "Brain Breaks page"): five tabs, each with a status dot and a short status.
// A tab is a link to that game's own page. Leaving a game whose clock is running asks first, because the clock keeps
// going on the server while the member is away ("Leave Minute Quiz?", canvas "leave a timed game?").

const ICON: Record<BrainBreakBoard, PixelIconName> = {
  five_tiles: "game-daily-puzzle",
  minute_quiz: "game-trivia",
  letter_shuffle: "game-daily-anagram",
  number_nook: "game-daily-sudoku",
  word_hunt: "game-daily-word-search",
};

const STATUS: Record<TabState, string> = {
  not_played: "Not started",
  in_progress: "In progress",
  solved: "Solved",
  not_solved: "Not solved",
};

export default function BrainBreaksTabs({ board, data }: { board: BrainBreakBoard; data: Reply | null }) {
  const others = useBrainBreakTabs(board);
  const navigate = useNavigate();
  const [now, setNow] = useState(() => Date.now());
  const [leaving, setLeaving] = useState<string | null>(null);

  const facts = (b: BrainBreakBoard) => tabFacts(b, b === board ? data : others[b], now);
  const anyRunning = BRAIN_BREAK_TABS.some((t) => facts(t.board).left != null);

  // A one-second tick only while a timed game is running.
  useEffect(() => {
    if (!anyRunning) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [anyRunning]);

  const mine = facts(board);
  const here = BRAIN_BREAK_TABS.find((t) => t.board === board);

  const onTab = (e: MouseEvent<HTMLAnchorElement>, path: string, target: BrainBreakBoard) => {
    if (target === board) { e.preventDefault(); return; }
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return; // new tab or window: this page stays put
    if (mine.left != null) {
      e.preventDefault();
      setLeaving(path);
    }
  };

  return (
    <>
      <nav className="bbt" aria-label="Brain Breaks">
        <ul className="bbt__list">
          {BRAIN_BREAK_TABS.map((t) => {
            const f = facts(t.board);
            const active = t.board === board;
            return (
              <li key={t.board} className="bbt__item">
                <Link
                  to={t.path}
                  className={"bbt__tab" + (active ? " bbt__tab--on" : "")}
                  aria-current={active ? "page" : undefined}
                  onClick={(e) => onTab(e, t.path, t.board)}
                >
                  <span className="bbt__top">
                    <span className={`bbt__dot bbt__dot--${f.state}`} aria-hidden="true" />
                    <PixelIcon name={ICON[t.board]} size={32} />
                    <span className="bbt__name">{t.label}</span>
                    {!active && f.left != null && <span className="bbt__chip">{fmtClock(f.left)} left</span>}
                  </span>
                  <span className="bbt__status">{STATUS[f.state]}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      {leaving && here && mine.left != null && (
        <Modal title={`Leave ${here.label}?`} onClose={() => setLeaving(null)}>
          <p className="dbm-text">
            Your timer keeps running while you are away. You have <strong>{fmtClock(mine.left)}</strong> left. If it runs out, the game counts as played, not solved.
          </p>
          <div className="dbm-actions">
            <button type="button" className="df-btn df-btn--primary" data-autofocus onClick={() => setLeaving(null)}>Stay and finish</button>
            <button type="button" className="df-btn" onClick={() => navigate(leaving)}>Switch tab anyway</button>
          </div>
        </Modal>
      )}
    </>
  );
}

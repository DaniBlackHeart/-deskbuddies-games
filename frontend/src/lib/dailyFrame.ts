// Small helpers for the daily game page frame (components/DailyGameFrame.tsx).

/** m:ss for a whole number of seconds. */
export const fmtClock = (total: number) => `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;

export type ChipTone = "neutral" | "go" | "win" | "lose";

// The five Brain Breaks, in tab order (canvas "Brain Breaks page"). Routes and bundles stay as they are:
// each tab is a link to that game's own page, so code splitting and the existing URLs are untouched.
export type BrainBreakBoard = "five_tiles" | "minute_quiz" | "letter_shuffle" | "number_nook" | "word_hunt";

export const BRAIN_BREAK_TABS: { board: BrainBreakBoard; label: string; path: string }[] = [
  { board: "five_tiles", label: "Five Tiles", path: "/games/daily-puzzle" },
  { board: "minute_quiz", label: "Minute Quiz", path: "/games/daily-trivia" },
  { board: "letter_shuffle", label: "Letter Shuffle", path: "/games/daily-anagram" },
  { board: "number_nook", label: "Number Nook", path: "/games/daily-sudoku" },
  { board: "word_hunt", label: "Word Hunt", path: "/games/daily-word-search" },
];

/** Games with a hard time limit, in seconds. The server keeps the clock running while the member is on another page
 *  (same limits the server settles with: 60, 240 and 300 seconds; see my_brain_break_status, migration 0084). */
export const TIME_LIMIT_SEC: Partial<Record<BrainBreakBoard, number>> = { minute_quiz: 60, letter_shuffle: 240, word_hunt: 300 };

export type TabState = "not_played" | "in_progress" | "solved" | "not_solved";

/** One tab's status from the server facts: its state plus the seconds left on a running timed game (null otherwise). */
export function tabFacts(
  board: BrainBreakBoard,
  d: { you: { state: TabState }; extras?: { started_ms?: number | null } } | null | undefined,
  now: number,
): { state: TabState; left: number | null } {
  if (!d) return { state: "not_played", left: null };
  const limit = TIME_LIMIT_SEC[board];
  const started = d.extras?.started_ms;
  if (d.you.state === "in_progress" && limit && started != null) {
    const left = Math.ceil((started + limit * 1000 - now) / 1000);
    // Time ran out while away: the server settles it as played, not solved.
    if (left <= 0) return { state: "not_solved", left: null };
    return { state: "in_progress", left: Math.min(left, limit) };
  }
  return { state: d.you.state, left: null };
}

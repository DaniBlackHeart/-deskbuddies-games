// Small helpers for the daily game page frame (components/DailyGameFrame.tsx).

/** m:ss for a whole number of seconds. */
export const fmtClock = (total: number) => `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;

export type ChipTone = "neutral" | "go" | "win" | "lose";

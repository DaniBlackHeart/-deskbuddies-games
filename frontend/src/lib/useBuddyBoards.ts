import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "./supabaseClient";

// Buddy Boards, first version: the Overall board (Buddy XP earned in a calendar month,
// Philippine time). The buddy-boards Edge Function ranks it on the server and returns only
// member-visible fields. "Show me on Buddy Boards" is saved through the member-settings function.

export type BoardPeriod = "this" | "last" | "all"; // "all" = lifetime. Every board has it except Daily streaks (current run only, by design)

export type BoardRow = {
  rank: number;
  name: string;
  avatar_url: string | null;
  value: number;
  is_you: boolean;
};

export type OverallBoard = {
  period: BoardPeriod;
  month_start: string | null; // YYYY-MM-DD, first day of the month shown (null for all time)
  hidden: boolean; // the signed-in member turned boards off for themselves
  rows: BoardRow[]; // up to ten places
  you: { rank: number; value: number } | null; // set only when you are ranked below the ten shown
};

export type TabBoardRow = { rank: number; name: string; avatar_url: string | null; value: number; value2: number | null; is_you: boolean };
export type TabBoard = {
  board: string;
  month_start?: string | null;
  hidden: boolean;
  rows: TabBoardRow[];
  you: { rank: number; value: number; value2: number | null } | null;
  tag: string | null; // Number Nook: today's level
};
export type Overview = {
  hidden: boolean;
  places: { board: string; rank: number }[];
  stats: { focus_blocks: number; check_ins: number; quests: number; stickies: number; events: number; games: number };
};

// Brain Breaks only: "days" = days solved this month (0117, no longer offered), "week" = last week, "days_last" = last month (0137).
export type TabPeriod = BoardPeriod | "days" | "week" | "days_last";

// The boards of one non-Overall tab (brain / habits / community), ranked on the server.
export function useTabBoards(tab: "games" | "brain" | "habits" | "community" | null, period: TabPeriod) {
  const [boards, setBoards] = useState<TabBoard[] | null>(null);
  const [error, setError] = useState(false);
  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!tab) return;
    const mine = ++seq.current;
    setBoards(null);
    try {
      const { data, error: err } = await supabase.functions.invoke("buddy-boards", { body: { action: "boards", tab, period } });
      if (err) throw err;
      if (mine !== seq.current) return;
      setBoards((data as { boards: TabBoard[] }).boards);
      setError(false);
    } catch (e) {
      console.error("Buddy Boards tab failed:", e);
      if (mine === seq.current) setError(true);
    }
  }, [tab, period]);
  useEffect(() => {
    void load();
  }, [load]);
  return { boards, error, reload: load };
}

// "Your places" (all boards but Overall) and "The month so far".
export function useOverview(period: BoardPeriod, refreshKey: unknown) {
  const [data, setData] = useState<Overview | null>(null);
  useEffect(() => {
    let live = true;
    setData(null);
    supabase.functions
      .invoke("buddy-boards", { body: { action: "overview", period } })
      .then(({ data: d, error: err }) => {
        if (live && !err) setData(d as Overview);
      })
      .catch((e) => console.error("Buddy Boards overview failed:", e));
    return () => {
      live = false;
    };
  }, [period, refreshKey]);
  return data;
}

export function useBuddyBoards() {
  const [period, setPeriod] = useState<BoardPeriod>("this");
  const [board, setBoard] = useState<OverallBoard | null>(null);
  const [error, setError] = useState(false);
  const [saving, setSaving] = useState(false);
  const seq = useRef(0);

  const load = useCallback(async (p: BoardPeriod) => {
    const mine = ++seq.current;
    try {
      const { data, error: err } = await supabase.functions.invoke("buddy-boards", { body: { action: "overall", period: p } });
      if (err) throw err;
      if (mine !== seq.current) return; // a newer request replaced this one
      setBoard(data as OverallBoard);
      setError(false);
    } catch (e) {
      console.error("Buddy Boards failed:", e);
      if (mine === seq.current) setError(true);
    }
  }, []);

  useEffect(() => {
    setBoard(null);
    void load(period);
  }, [period, load]);

  // value = true means "show me on the boards".
  const setVisible = useCallback(
    async (value: boolean): Promise<boolean> => {
      setSaving(true);
      try {
        const { error: err } = await supabase.functions.invoke("member-settings", { body: { action: "set", key: "show_on_boards", value } });
        if (err) throw err;
        await load(period);
        return true;
      } catch (e) {
        console.error("Board visibility failed:", e);
        return false;
      } finally {
        setSaving(false);
      }
    },
    [load, period],
  );

  return { period, setPeriod, board, error, saving, setVisible, reload: () => load(period) };
}

// Last month's podium: places 1 to 3 on every monthly board, from the server. Does not follow the period switch.
export type Podium = {
  month_start: string;
  hidden: boolean;
  boards: { board: string; rows: TabBoardRow[] }[];
};
export function usePodium(refreshKey: unknown) {
  const [data, setData] = useState<Podium | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let live = true;
    supabase.functions
      .invoke("buddy-boards", { body: { action: "podium" } })
      .then(({ data: d, error: err }) => {
        if (!live) return;
        if (err) setError(true);
        else {
          setData(d as Podium);
          setError(false);
        }
      })
      .catch((e) => {
        console.error("Buddy Boards podium failed:", e);
        if (live) setError(true);
      });
    return () => {
      live = false;
    };
  }, [refreshKey]);
  return { data, error };
}

// Yesterday's podium (Brain Breaks tab): places 1 to 3 on each daily board for yesterday, from the server.
export type DailyPodium = { day: string; hidden: boolean; boards: { board: string; rows: TabBoardRow[] }[] };
export function useDailyPodium(refreshKey: unknown) {
  const [data, setData] = useState<DailyPodium | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let live = true;
    supabase.functions
      .invoke("buddy-boards", { body: { action: "daily_podium" } })
      .then(({ data: d, error: err }) => {
        if (!live) return;
        if (err) setError(true);
        else {
          setData(d as DailyPodium);
          setError(false);
        }
      })
      .catch((e) => {
        console.error("Buddy Boards daily podium failed:", e);
        if (live) setError(true);
      });
    return () => {
      live = false;
    };
  }, [refreshKey]);
  return { data, error };
}

// Your records: the signed-in member's own all-time bests. The server returns them for the caller only.
export type Records = {
  longest_streak: number | null;
  focus_blocks: number | null;
  games_played: number | null;
  games_won: number | null;
  five_tiles: { guesses: number; ms: number } | null;
  minute_quiz_ms: number | null;
  letter_shuffle_ms: number | null;
  number_nook_ms: number | null;
  word_hunt_ms: number | null;
};
export function useRecords() {
  const [data, setData] = useState<Records | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let live = true;
    supabase.functions
      .invoke("buddy-boards", { body: { action: "records" } })
      .then(({ data: d, error: err }) => {
        if (!live) return;
        if (err) setError(true);
        else setData(d as Records);
      })
      .catch((e) => {
        console.error("Buddy Boards records failed:", e);
        if (live) setError(true);
      });
    return () => {
      live = false;
    };
  }, []);
  return { data, error };
}

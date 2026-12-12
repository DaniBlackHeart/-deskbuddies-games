import { useEffect, useState } from "react";
import { invokeFunction } from "./supabaseClient";
import type { Reply } from "../components/TodaysPlayers";
import { BRAIN_BREAK_TABS, type BrainBreakBoard } from "./dailyFrame";

/** The other four Brain Breaks' facts for the tab strip: the same "daily_players" answer each game's own page uses
 *  (state, and started_ms while a clock is running). Nothing here carries an answer or a board. Loads once, and again when
 *  the tab regains focus, so a game started in another tab shows up. The current game comes from the page's own data. */
export function useBrainBreakTabs(current: BrainBreakBoard) {
  const [others, setOthers] = useState<Partial<Record<BrainBreakBoard, Reply>>>({});

  useEffect(() => {
    let live = true;
    const boards = BRAIN_BREAK_TABS.map((t) => t.board).filter((b) => b !== current);
    const load = async () => {
      const results = await Promise.all(boards.map((b) => invokeFunction<Reply>("buddy-boards", { action: "daily_players", board: b })));
      if (!live) return;
      setOthers((prev) => {
        const next = { ...prev };
        results.forEach((r, i) => { if (r.data) next[boards[i]] = r.data; });
        return next;
      });
    };
    void load();
    const onVisible = () => { if (document.visibilityState === "visible") void load(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [current]);

  return others;
}

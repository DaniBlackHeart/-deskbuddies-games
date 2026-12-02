import { useEffect, useState } from "react";
import { invokeFunction } from "./supabaseClient";
import type { DailyBoard, Reply } from "../components/TodaysPlayers";

/** One fetch shared by the page frame (left column) and the players panel. refreshKey: change it when the member's own result changes. */
export function useDailyPlayers(board: DailyBoard, refreshKey?: string) {
  const [data, setData] = useState<Reply | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    void (async () => {
      const { data: d, error } = await invokeFunction<Reply>("buddy-boards", { action: "daily_players", board });
      if (!live) return;
      if (error || !d) setFailed(true);
      else { setData(d); setFailed(false); }
    })();
    return () => { live = false; };
  }, [board, refreshKey]);

  return { data, failed };
}

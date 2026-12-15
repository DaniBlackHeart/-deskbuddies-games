import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabaseClient";
import { PROGRESS_CHANGED_EVENT } from "./useMemberProgress";

// "Today's rewards" on Home: what can still pay today. One database call
// (my_daily_rewards(), migration 0133) returns the member's own counts for the community day.
// Caps, switches and the daily XP limit all come from the reward config, so the browser only
// displays them. It re-checks every minute, when the tab comes back, and whenever progress changes.

export type DailyCount = { used: number; cap: number; active: boolean };
export type DailyRewards = {
  enabled: boolean;
  xp_full: boolean;
  games: DailyCount;
  focus: DailyCount;
  brain: DailyCount;
};

const REFRESH_MS = 60_000;

export function useDailyRewards() {
  const [data, setData] = useState<DailyRewards | null>(null);

  const refresh = useCallback(async () => {
    const { data: d, error } = await supabase.rpc("my_daily_rewards");
    if (error) {
      console.error("my_daily_rewards failed", error);
      return;
    }
    setData((d as DailyRewards | null) ?? null);
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener(PROGRESS_CHANGED_EVENT, refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(PROGRESS_CHANGED_EVENT, refresh);
    };
  }, [refresh]);

  return data;
}

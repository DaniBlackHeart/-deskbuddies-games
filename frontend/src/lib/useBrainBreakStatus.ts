import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabaseClient";

// Which Brain Breaks the member has already played to the end today, from one
// database call (my_brain_break_status(), migration 0084). Keys are the game
// routes' names ("daily-puzzle", ...). It re-checks on a timer and when the tab
// regains focus, and also when the Manila day changes, so a card that said
// "See result" goes back to "Play" after midnight without a page refresh.

export type BrainBreakStatus = Record<string, boolean>;

const REFRESH_MS = 60_000;

const manilaDay = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);

export function useBrainBreakStatus() {
  const [ended, setEnded] = useState<BrainBreakStatus>({});

  const refresh = useCallback(async () => {
    const { data, error } = await supabase.rpc("my_brain_break_status");
    if (error) {
      console.error("my_brain_break_status failed", error);
      return;
    }
    setEnded((data as BrainBreakStatus) ?? {});
  }, []);

  useEffect(() => {
    let day = manilaDay();
    refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      const now = manilaDay();
      if (now !== day) {
        day = now;
        setEnded({}); // new day: show "Play" straight away, then confirm
      }
      refresh();
    }, REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  return ended;
}

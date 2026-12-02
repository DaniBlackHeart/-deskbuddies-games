import { useCallback, useEffect, useState } from "react";
import { useAuth } from "../contexts/AuthContext";
import { supabase } from "./supabaseClient";

// What the header's deskbits / Buddy Level / Buddy XP chips show.
//
// Buddy XP and deskbits are read from the member's own `member_progress` row.
// The server owns that row (only the reward functions write it) and RLS lets a
// member read only their own, so the browser just displays it.
//
// Level comes from the `level_thresholds` config table (migration 0093: the agreed curve, levels 1 to 50).
// The browser only displays it: it reads the 50 rows once and works out the level from the member's XP.
// Below the first threshold (8 XP) a member is level 0. At the top level (50) the bar stays full.

export type MemberProgress = {
  level: number;
  xp: number;
  deskbits: number;
  /** 0 to 1: how far through the current level. */
  levelProgress: number;
};

const EMPTY: MemberProgress = { level: 0, xp: 0, deskbits: 0, levelProgress: 0 };

/** XP needed to reach each level, ascending (index 0 is level 1). Read once per page load. */
let thresholdsPromise: Promise<number[]> | null = null;
function loadThresholds(): Promise<number[]> {
  if (!thresholdsPromise) {
    thresholdsPromise = Promise.resolve(
      supabase.from("level_thresholds").select("level, xp_required").order("level", { ascending: true })
    )
      .then(({ data, error }) => {
        if (error || !data) throw error ?? new Error("no thresholds");
        return data.map((row) => Number(row.xp_required));
      })
      .catch((err) => {
        console.error("Couldn't load level thresholds:", err);
        thresholdsPromise = null; // try again next time
        return [] as number[];
      });
  }
  return thresholdsPromise;
}

/** Level (0 to the top level) and how far through it, from total XP and the ascending thresholds. */
export function levelFromXp(xp: number, thresholds: number[]): { level: number; levelProgress: number } {
  if (thresholds.length === 0) return { level: 0, levelProgress: 0 };
  let level = 0;
  while (level < thresholds.length && xp >= thresholds[level]) level++;
  if (level >= thresholds.length) return { level, levelProgress: 1 };
  const from = level === 0 ? 0 : thresholds[level - 1];
  const to = thresholds[level];
  return { level, levelProgress: Math.min(1, Math.max(0, (xp - from) / (to - from))) };
}

/** Fired by anything that may have just earned rewards (e.g. a check-in), so the header refreshes. */
export const PROGRESS_CHANGED_EVENT = "debbie:progress-changed";

export function notifyProgressChanged() {
  window.dispatchEvent(new Event(PROGRESS_CHANGED_EVENT));
}

export function useMemberProgress(): MemberProgress {
  const { profile } = useAuth();
  const userId = profile?.id;
  const [progress, setProgress] = useState<MemberProgress>(EMPTY);

  const load = useCallback(async () => {
    if (!userId) return;
    const { data, error } = await supabase
      .from("member_progress")
      .select("xp_total, deskbits_balance")
      .eq("user_id", userId)
      .maybeSingle();
    if (error) {
      console.error("Couldn't load progress:", error);
      return; // keep what's showing rather than flashing zeros
    }
    // No row yet just means nothing has been earned.
    const xp = Number(data?.xp_total ?? 0);
    const thresholds = await loadThresholds();
    setProgress({ ...levelFromXp(xp, thresholds), xp, deskbits: Number(data?.deskbits_balance ?? 0) });
  }, [userId]);

  useEffect(() => {
    load();
    const onVisible = () => {
      if (document.visibilityState === "visible") load();
    };
    window.addEventListener(PROGRESS_CHANGED_EVENT, load);
    window.addEventListener("focus", load);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener(PROGRESS_CHANGED_EVENT, load);
      window.removeEventListener("focus", load);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  return progress;
}

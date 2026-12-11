import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { supabase } from "./supabaseClient";
import { notifyProgressChanged } from "./useMemberProgress";
import type { ActivityId } from "./focusBlock";
import { sounds } from "./sounds";

// Desk Time's Focus Block. The server owns the clock (focus-block Edge
// Function): it stores when the block started and how long it was on hold, and
// decides when it is finished, confirmed or abandoned. This hook only asks and
// displays. Between asks it counts down locally from the server's "time left",
// and it re-asks when the tab comes back, so a refresh, a sleeping laptop or a
// second tab cost nothing.
//
// One copy of this state lives in FocusBlockProvider (mounted once in App), so
// the floating timer, the pop-up, Home and Desk Time all show the same block.

export type BlockPhase = "running" | "held" | "awaiting_confirm";

export type ActiveBlock = {
  id: string;
  activity: string;
  minutes: number;
  goal: string | null;
  held: boolean;
  phase: BlockPhase;
  /** False for "Just a timer" blocks: no confirmation step and no reward. */
  earns: boolean;
  remaining_ms: number;
  /** While awaiting_confirm: time left to tap "I'm still here". */
  confirm_left_ms: number | null;
  /** While on hold: time before the hold runs out and the block stops. */
  hold_left_ms: number | null;
};

export type BlockResult = {
  outcome: "completed" | "cancelled" | "abandoned";
  /** Only for "abandoned": the member never confirmed, or left the block on hold too long. */
  reason?: "unconfirmed" | "paused_too_long";
  minutes: number;
  activity: string;
  reward: { status: string; xp: number; deskbits: number } | null;
};

type Reply = {
  block: ActiveBlock | null;
  finished_today: number;
  result: BlockResult | null;
  not_finished: boolean;
};

export type HistoryRow = {
  id: string;
  activity: string;
  minutes: number;
  goal: string | null;
  ended_at: string | null;
};

type Action = "status" | "start" | "hold" | "resume" | "finish" | "confirm" | "cancel";

async function call(action: Action, extra: Record<string, unknown> = {}): Promise<Reply> {
  const { data, error } = await supabase.functions.invoke("focus-block", { body: { action, ...extra } });
  if (error) throw error;
  return data as Reply;
}

export function useFocusBlockState(enabled: boolean, userId: string | undefined) {
  const [loading, setLoading] = useState(true);
  const [block, setBlock] = useState<ActiveBlock | null>(null);
  const [finishedToday, setFinishedToday] = useState(0);
  const [result, setResult] = useState<BlockResult | null>(null);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [remainingMs, setRemainingMs] = useState(0);
  // "Not now" on the welcome-back pop-up. It only hides the pop-up: the floating card and Desk Time still show the block.
  const [popupDismissedFor, setPopupDismissedFor] = useState<string | null>(null);

  // The server's "time left" at the moment it answered, and when that was here.
  const sync = useRef<{ at: number; remaining: number } | null>(null);
  const finishing = useRef(false);

  const loadHistory = useCallback(async () => {
    if (!userId) return;
    // Own rows only (RLS). The goal is private to its owner.
    const { data, error: err } = await supabase
      .from("focus_blocks")
      .select("id, activity, minutes, goal, ended_at")
      .eq("user_id", userId)
      .eq("status", "completed")
      .order("ended_at", { ascending: false })
      .limit(8);
    if (err) {
      console.error("Couldn't load focus history:", err);
      return;
    }
    setHistory((data ?? []) as HistoryRow[]);
  }, [userId]);

  // Last block this tab saw running, so the chime plays once when it ends (never on a page load).
  const lastRunning = useRef<string | null>(null);

  const apply = useCallback(
    (r: Reply) => {
      const wasRunning = lastRunning.current;
      lastRunning.current = r.block && r.block.phase === "running" ? r.block.id : null;
      if (wasRunning) {
        const toConfirm = r.block?.id === wasRunning && r.block.phase === "awaiting_confirm";
        const timerDone = !r.block && r.result?.outcome === "completed";
        if (toConfirm || timerDone) sounds.focusChime(); // sounds.ts checks the Settings switch and the volume
      }
      setBlock(r.block);
      setFinishedToday(r.finished_today);
      if (r.block) {
        sync.current = { at: performance.now(), remaining: r.block.remaining_ms };
        setRemainingMs(r.block.remaining_ms);
      } else {
        sync.current = null;
        setRemainingMs(0);
      }
      if (r.result) {
        setResult(r.result);
        void loadHistory();
        if (r.result.outcome === "completed") notifyProgressChanged(); // may have paid out
      }
    },
    [loadHistory],
  );

  const run = useCallback(
    async (action: Action, extra?: Record<string, unknown>) => {
      setBusy(true);
      setError(null);
      try {
        const r = await call(action, extra);
        apply(r);
        return r;
      } catch (err) {
        console.error("Focus Block failed:", err);
        setError("Something went wrong with your Focus Block. Please try again.");
        return null;
      } finally {
        setBusy(false);
      }
    },
    [apply],
  );

  // First load.
  useEffect(() => {
    if (!enabled || !userId) {
      setBlock(null);
      setResult(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    call("status")
      .then((r) => {
        if (!cancelled) apply(r);
      })
      .catch((err) => {
        console.error("Focus Block status failed:", err);
        if (!cancelled) setError("Couldn't load your Focus Block. Try refreshing.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    void loadHistory();
    return () => {
      cancelled = true;
    };
  }, [enabled, userId, apply, loadHistory]);

  // Count down locally between server answers; ask the server at zero.
  const counting = !!block && block.phase === "running";
  useEffect(() => {
    if (!counting) return;
    const id = window.setInterval(() => {
      const s = sync.current;
      if (!s) return;
      const left = Math.max(0, s.remaining - (performance.now() - s.at));
      setRemainingMs(left);
      if (left <= 0 && !finishing.current) {
        finishing.current = true;
        // The server decides. If its clock says there is a moment left, wait and ask again.
        call("finish")
          .then((r) => {
            apply(r);
            if (r.not_finished && r.block) window.setTimeout(() => (finishing.current = false), 1500);
            else finishing.current = false;
          })
          .catch((err) => {
            console.error("Focus Block finish failed:", err);
            window.setTimeout(() => (finishing.current = false), 3000);
          });
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [counting, apply]);

  // The 1-hour limits (confirm after the timer, or a long hold). The server applies them whenever it is
  // asked; this just asks again when the hour is up, so a tab left open sees the block end.
  const deadlineMs = block ? (block.phase === "awaiting_confirm" ? block.confirm_left_ms : block.phase === "held" ? block.hold_left_ms : null) : null;
  const blockId = block?.id;
  useEffect(() => {
    if (deadlineMs === null || !blockId) return;
    const id = window.setTimeout(() => {
      call("status").then(apply).catch((err) => console.error("Focus Block deadline check failed:", err));
    }, deadlineMs + 1500);
    return () => window.clearTimeout(id);
  }, [deadlineMs, blockId, block?.phase, apply]);

  // Coming back to the tab: take the server's word for where the block stands.
  useEffect(() => {
    if (!enabled || !userId) return;
    function resync() {
      if (document.visibilityState === "visible") {
        call("status").then(apply).catch((err) => console.error("Focus Block resync failed:", err));
      }
    }
    document.addEventListener("visibilitychange", resync);
    window.addEventListener("focus", resync);
    return () => {
      document.removeEventListener("visibilitychange", resync);
      window.removeEventListener("focus", resync);
    };
  }, [enabled, userId, apply]);

  return {
    loading,
    block,
    remainingMs,
    finishedToday,
    result,
    history,
    busy,
    error,
    popupDismissed: !!block && popupDismissedFor === block.id,
    start: (minutes: number, activity: ActivityId, goal: string) => {
      setResult(null);
      setPopupDismissedFor(null);
      return run("start", { minutes, activity, goal });
    },
    hold: () => run("hold"),
    resume: () => run("resume"),
    confirm: () => run("confirm"),
    cancel: () => run("cancel"),
    dismissPopup: () => setPopupDismissedFor(blockId ?? null),
    dismissResult: () => setResult(null),
  };
}

export type FocusBlockValue = ReturnType<typeof useFocusBlockState>;

export const FocusBlockContext = createContext<FocusBlockValue | undefined>(undefined);

export function useFocusBlock(): FocusBlockValue {
  const ctx = useContext(FocusBlockContext);
  if (!ctx) throw new Error("useFocusBlock must be used within FocusBlockProvider");
  return ctx;
}

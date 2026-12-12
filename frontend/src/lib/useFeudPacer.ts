import { useEffect, useRef } from "react";
import { invokeFunction } from "./supabaseClient";
import { correctedNow, recordServerTime } from "./clockSync";

// Family Feud has no host: the server runs the game. The browsers' only job is
// to say "this step is due" and the server checks its own deadlines before it
// does anything, so a fast or slow clock can't speed the game up or hold it
// back. Every player (and spectator) runs this; the first call to arrive wins,
// the others are harmless.
//
//   dueMs     when the next step is due, in server time (ms), or null if none
//   onResult  called with the server's answer so the page can refresh itself
//             if the game moved on without it

export type PacerResult = { status: string; changed: boolean; due_ms: number | null };

const HEARTBEAT_MS = 30_000;
const RETRY_MS = 1_500;
const MAX_TRIES = 12;

export function useFeudPacer(
  sessionId: string | undefined,
  dueMs: number | null,
  onResult?: (r: PacerResult) => void
) {
  const onResultRef = useRef(onResult);
  onResultRef.current = onResult;

  async function advance(): Promise<PacerResult | null> {
    if (!sessionId) return null;
    const { data } = await invokeFunction<PacerResult & { server_now_ms?: number }>("feud-play", {
      action: "advance",
      session_id: sessionId,
    });
    if (!data) return null;
    recordServerTime(data.server_now_ms);
    onResultRef.current?.(data);
    return data;
  }

  // The step that is due next. A little random spread keeps a full room from
  // all calling in the same instant; if it hasn't moved on yet, try again.
  useEffect(() => {
    if (!sessionId || dueMs === null) return;
    let cancelled = false;
    let timer: number | undefined;
    let tries = 0;

    const fire = async () => {
      if (cancelled) return;
      tries += 1;
      await advance();
      if (cancelled || tries >= MAX_TRIES) return;
      // Still waiting on a slower caller? Check again shortly. The page clears
      // dueMs once it sees the game move on, which cancels this.
      timer = window.setTimeout(fire, RETRY_MS);
    };

    const wait = Math.max(0, dueMs - correctedNow()) + Math.random() * 500;
    timer = window.setTimeout(fire, wait);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, dueMs]);

  // Heartbeat: tells the server you're still here (2 quiet minutes counts as
  // leaving) and picks up anything that was missed while the tab was asleep.
  useEffect(() => {
    if (!sessionId) return;
    const beat = () => {
      if (document.visibilityState === "visible") advance();
    };
    const interval = window.setInterval(beat, HEARTBEAT_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") advance();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);
}

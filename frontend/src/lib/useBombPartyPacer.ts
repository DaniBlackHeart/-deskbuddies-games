import { useEffect, useRef } from "react";
import { invokeFunction } from "./supabaseClient";
import { correctedNow, recordServerTime } from "./clockSync";

// Bomb Party has no host: the server runs the game (same idea as useUnoPacer). The browsers' only job is to say "this
// step is due" and the server checks its own deadlines before it does anything, so a fast or slow clock can't speed the
// game up or hold it back. Every player and spectator runs this; the first call to arrive wins, the others do nothing.
//
//   dueMs     when the next step is due, in server time (ms), or null if none
//   onResult  called with the server's answer so the page can refresh itself

export type PacerResult = { status: string };

const HEARTBEAT_MS = 30_000;
const RETRY_MS = 1_500;
const MAX_TRIES = 12;

export function useBombPartyPacer(
  sessionId: string | undefined,
  dueMs: number | null,
  onResult?: (r: PacerResult) => void
) {
  const onResultRef = useRef(onResult);
  onResultRef.current = onResult;

  async function advance(): Promise<PacerResult | null> {
    if (!sessionId) return null;
    const { data } = await invokeFunction<PacerResult & { server_now_ms?: number }>("bomb-party-play", {
      action: "advance",
      session_id: sessionId,
    });
    if (!data) return null;
    recordServerTime(data.server_now_ms);
    onResultRef.current?.(data);
    return data;
  }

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

  // Heartbeat: tells the server you're still here (2 quiet minutes counts as leaving) and picks up anything missed
  // while the tab was asleep.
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

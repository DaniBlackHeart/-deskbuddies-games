import { useCallback, useEffect, useRef, useState } from "react";
import type { WheelWedge } from "../types";

// Keeps the screen still while the wheel is spinning. The server moves the turn on the moment
// Bankrupt or Lose a Turn is rolled, so without this a refresh (from any broadcast, the pacer or
// the heartbeat) could take the wheel off screen before it has visibly landed.

// A little longer than the CSS transition on .wheel-spinner in global.css (2.2s).
const SPIN_ANIMATION_MS = 2300;
// How long a landed Bankrupt / Lose a Turn stays on screen before the next turn.
// wheel-play adds the same total to the buzzer deadline.
const LANDED_PAUSE_MS = 1800;
// If the spin result never arrives, stop holding and catch up.
const SAFETY_MS = 8000;

export function endsTurn(wedge: WheelWedge) {
  return wedge.type === "bankrupt" || wedge.type === "lose_turn";
}

export function useWheelSpinHold() {
  const heldRef = useRef(false);
  const [held, setHeld] = useState(false);
  const queue = useRef<Array<() => void>>([]);
  const timer = useRef<number | undefined>(undefined);

  /** Ends the hold without running anything that was waiting. */
  const reset = useCallback(() => {
    window.clearTimeout(timer.current);
    heldRef.current = false;
    queue.current = [];
    setHeld(false);
  }, []);

  const release = useCallback(() => {
    const waiting = queue.current;
    reset();
    waiting.forEach((fn) => fn());
  }, [reset]);

  /** Start holding as soon as this player presses Spin, before the result is back. */
  const hold = useCallback(
    (catchUp: () => void) => {
      window.clearTimeout(timer.current);
      heldRef.current = true;
      setHeld(true);
      timer.current = window.setTimeout(() => {
        release();
        catchUp();
      }, SAFETY_MS);
    },
    [release]
  );

  /** The result arrived: onLand runs when the wheel stops, onDone when the screen may move on. */
  const land = useCallback(
    (wedge: WheelWedge, onLand: () => void, onDone: () => void) => {
      window.clearTimeout(timer.current);
      heldRef.current = true;
      setHeld(true);
      const done = () => {
        release();
        onDone();
      };
      timer.current = window.setTimeout(() => {
        onLand();
        if (endsTurn(wedge)) timer.current = window.setTimeout(done, LANDED_PAUSE_MS);
        else done();
      }, SPIN_ANIMATION_MS);
    },
    [release]
  );

  const runOrQueue = useCallback((fn: () => void) => {
    if (heldRef.current) queue.current.push(fn);
    else fn();
  }, []);

  useEffect(() => reset, [reset]);

  return { held, heldRef, hold, land, release, reset, runOrQueue };
}

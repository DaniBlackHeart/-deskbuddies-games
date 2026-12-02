import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "./supabaseClient";

// The Thank-You Board (migration 0096). The thank-you-board Edge Function returns only members who
// chose to be named, as display names. No amounts, dates or counts exist anywhere in this answer.
// A supporter can change only their own choice; who is a supporter is set by the team, not the browser.

export type BoardName = { name: string; is_you: boolean };
export type ThankYouData = { is_supporter: boolean; on_board: boolean; names: BoardName[] };

export function useThankYouBoard() {
  const [data, setData] = useState<ThankYouData | null>(null);
  const [error, setError] = useState(false);
  const [saving, setSaving] = useState(false);
  const alive = useRef(true);

  const call = useCallback(async (body: Record<string, unknown>) => {
    const { data: d, error: err } = await supabase.functions.invoke("thank-you-board", { body });
    if (err) throw err;
    return d as ThankYouData & { saved?: boolean };
  }, []);

  const load = useCallback(async () => {
    try {
      const d = await call({ action: "view" });
      if (!alive.current) return;
      setData(d);
      setError(false);
    } catch (e) {
      console.error("Thank-You Board failed:", e);
      if (alive.current) setError(true);
    }
  }, [call]);

  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  // true = show my name on the board. Resolves to whether it saved.
  const setOnBoard = useCallback(
    async (on: boolean): Promise<boolean> => {
      setSaving(true);
      try {
        const d = await call({ action: "set", on });
        if (alive.current) setData(d);
        return d.saved === true;
      } catch (e) {
        console.error("Thank-You Board choice failed:", e);
        return false;
      } finally {
        if (alive.current) setSaving(false);
      }
    },
    [call],
  );

  return { data, error, saving, setOnBoard, reload: load };
}

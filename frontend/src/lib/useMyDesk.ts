import { useCallback, useEffect, useState } from "react";
import { useAuth } from "../contexts/AuthContext";
import { supabase } from "./supabaseClient";
import { deskFrom, type Desk } from "./deskPlacement";

// Loads the member's saved desk layout and which items they own.
// Both tables are read-only from the browser (RLS: own rows only). Saving goes
// through the desk-save Edge Function, which re-checks ownership on the server.

export function useMyDesk() {
  const { profile } = useAuth();
  const userId = profile?.id;
  const [saved, setSaved] = useState<Desk>(() => deskFrom(null));
  const [owned, setOwned] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    (async () => {
      const [lay, items] = await Promise.all([
        supabase.from("desk_layouts").select("layout").eq("user_id", userId).maybeSingle(),
        supabase.from("member_items").select("item_key").eq("user_id", userId),
      ]);
      if (cancelled) return;
      if (lay.error || items.error) {
        console.error("Couldn't load desk:", lay.error ?? items.error);
        setLoadError(true);
      } else {
        const keys = new Set((items.data ?? []).map((r: { item_key: string }) => r.item_key));
        setOwned(keys);
        setSaved(deskFrom(lay.data?.layout, keys));
      }
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const save = useCallback(async (layout: Desk): Promise<{ ok: true } | { ok: false; message: string }> => {
    const { data, error } = await supabase.functions.invoke("desk-save", { body: { layout } });
    if (error) {
      let message = "Couldn't save your desk. Please try again.";
      try {
        const body = await (error as { context?: Response }).context?.json();
        if (body?.error) message = body.error;
      } catch {
        /* keep the generic message */
      }
      return { ok: false, message };
    }
    setSaved(deskFrom((data as { layout?: unknown })?.layout ?? layout));
    return { ok: true };
  }, []);

  return { saved, loading, loadError, owned, save };
}

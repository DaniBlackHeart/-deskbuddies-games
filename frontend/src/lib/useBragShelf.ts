import { useCallback, useEffect, useRef, useState } from "react";
import { invokeFunction } from "./supabaseClient";

// The Brag Shelf, first version: Keepsakes and Desk Buddies the member has earned, shown on a shelf.
// The brag-shelf Edge Function works out what is owned and how many spots are open; this hook only asks.
// A display only: placing or removing earns and costs nothing.

export type ShelfKind = "keepsake" | "buddy" | "trophy";
export type Tier = "bronze" | "silver" | "gold" | null;
export type ShelfItem = { slot: number; kind: ShelfKind; key: string; name: string; tier: Tier; hidden: boolean; threshold: number | null; step?: number; label?: string; line?: string; count?: number };
export type OwnedTrophy = { kind: ShelfKind; key: string; name: string; tier: Tier; earned_at: string; threshold: number | null; step?: number; label?: string; line?: string; count?: number };
export type Shelf = { slots: number; items: ShelfItem[]; owned: OwnedTrophy[] };
/** What a visitor gets for someone else's shelf: only visible items. */
export type VisitorShelf = { slots: number; items: { slot: number; kind: ShelfKind; key: string; name: string; tier: Tier; step?: number; label?: string; line?: string }[] };

export function useBragShelf() {
  const [shelf, setShelf] = useState<Shelf | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const run = useCallback(async (body: Record<string, unknown>) => {
    if (busyRef.current) return false; // one change at a time
    busyRef.current = true;
    setBusy(true);
    setError("");
    const { data, error: err } = await invokeFunction<Shelf>("brag-shelf", body);
    busyRef.current = false;
    setBusy(false);
    if (err || !data) {
      setError(err ?? "Couldn't reach your shelf. Try again.");
      return false;
    }
    setShelf(data);
    return true;
  }, []);

  useEffect(() => { void run({ action: "mine" }); }, [run]);

  return {
    shelf,
    error,
    busy,
    reload: () => run({ action: "mine" }),
    place: (kind: ShelfKind, key: string, slot: number) => run({ action: "place", kind, key, slot }),
    remove: (slot: number) => run({ action: "remove", slot }),
    setHidden: (slot: number, hidden: boolean) => run({ action: "hide", slot, hidden }),
    swap: (slot: number, other: number) => run({ action: "swap", slot, other }),
  };
}

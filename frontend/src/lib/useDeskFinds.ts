import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "./supabaseClient";
import { notifyProgressChanged } from "./useMemberProgress";

// Desk Finds, the deskbits shop. The server (desk-finds Edge Function) owns the
// catalog, the prices, the balance and every purchase. This hook only asks and
// displays; it never sends a price.

export type Category = "accessories" | "comfort" | "furniture" | "showpieces" | "wardrobe";
export type Tier = "small" | "cozy" | "statement" | "showpiece";

export type FindItem = {
  key: string;
  category: Category;
  name: string;
  tier: Tier;
  price: number;
  is_style: boolean;
  note: string | null;
  owned: boolean;
};

export type FindsData = {
  shop_open: boolean;
  balance: number;
  items: FindItem[];
  purchase: { status: string; price?: number; balance?: number } | null;
};

export type BuyOutcome = {
  status: "purchased" | "already_owned" | "insufficient" | "price_changed" | "shop_closed" | "unavailable" | "error" | "busy";
  price?: number;
  balance?: number;
};

async function call(body: Record<string, unknown>): Promise<FindsData> {
  const { data, error } = await supabase.functions.invoke("desk-finds", { body });
  if (error) throw error;
  return data as FindsData;
}

export function useDeskFinds() {
  const [data, setData] = useState<FindsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [buying, setBuying] = useState(false);
  const alive = useRef(true);
  const inFlight = useRef(false);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const d = await call({ action: "status" });
      if (!alive.current) return;
      setData(d);
      setError(null);
    } catch (err) {
      console.error("Desk Finds failed:", err);
      if (alive.current && !quiet) setError("Couldn't load Desk Finds. Check your connection and try again.");
    } finally {
      if (alive.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void load();
    const again = () => {
      if (document.visibilityState === "visible") void load(true);
    };
    document.addEventListener("visibilitychange", again);
    window.addEventListener("focus", again);
    return () => {
      alive.current = false;
      document.removeEventListener("visibilitychange", again);
      window.removeEventListener("focus", again);
    };
  }, [load]);

  // Buying reports what happened and leaves the words to the pop-up. The browser
  // sends the price it showed, and the server refuses (price_changed) if the real
  // price is different, so nobody pays more than the screen said.
  const buy = useCallback(
    async (item: FindItem): Promise<BuyOutcome> => {
      if (inFlight.current) return { status: "busy" }; // one click, one purchase
      inFlight.current = true;
      setBuying(true);
      try {
        const d = await call({ action: "buy", item_key: item.key, expected_price: item.price });
        if (!alive.current) return { status: "error" };
        setData(d);
        const p = d.purchase;
        if (p?.status === "purchased") {
          notifyProgressChanged();
          return { status: "purchased", price: p.price, balance: d.balance };
        }
        if (p?.status === "already_owned") return { status: "already_owned" };
        if (p?.status === "insufficient") return { status: "insufficient", price: p.price, balance: p.balance };
        if (p?.status === "price_changed") return { status: "price_changed", price: p.price, balance: d.balance };
        if (p?.status === "shop_closed") return { status: "shop_closed" };
        return { status: "unavailable" };
      } catch (err) {
        console.error("Purchase failed:", err);
        void load(true);
        return { status: "error" };
      } finally {
        inFlight.current = false;
        if (alive.current) setBuying(false);
      }
    },
    [load],
  );

  return { data, loading, error, buying, buy, reload: () => load() };
}

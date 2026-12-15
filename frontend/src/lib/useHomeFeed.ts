import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "./supabaseClient";

// "Around Debbie" on Home: little wins from fellow members. The home-feed Edge Function builds
// the lines on the server from finished Focus Blocks, games played and Keepsakes earned, and
// returns only generic text. This hook only asks and displays; reactions are saved on the server.

export type FeedKind = "all" | "focus" | "games" | "wins";
export type ReactionKey = "cheer" | "metoo" | "cozy" | "proud";

export const FEED_KINDS: { key: FeedKind; label: string }[] = [
  { key: "all", label: "All" },
  { key: "focus", label: "Focus" },
  { key: "games", label: "Games" },
  { key: "wins", label: "Milestones" },
];
export const REACTIONS: { key: ReactionKey; label: string }[] = [
  { key: "cheer", label: "Cheer" },
  { key: "metoo", label: "Me too" },
  { key: "cozy", label: "Cozy" },
  { key: "proud", label: "Proud of you" },
];

export type FeedRow = {
  key: string;
  kind: FeedKind;
  user_id: string;
  who: string;
  avatar_url: string | null;
  text: string;
  at: string;
  mine: boolean;
  earned?: { xp: number; deskbits: number } | null;
  counts: Partial<Record<ReactionKey, number>>;
  mine_reactions: ReactionKey[];
};

type ListReply = { total: number; page_size: number; rows: FeedRow[] };

const REFRESH_MS = 60_000;

export function useHomeFeed() {
  const [kind, setKindState] = useState<FeedKind>("all");
  const [page, setPage] = useState(0);
  const [data, setData] = useState<ListReply | null>(null);
  const [error, setError] = useState(false);
  const [reactError, setReactError] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(async (k: FeedKind, p: number) => {
    const mine = ++seq.current;
    try {
      const { data: d, error: e } = await supabase.functions.invoke("home-feed", { body: { action: "list", kind: k, page: p } });
      if (e) throw e;
      if (mine !== seq.current) return;
      setData(d as ListReply);
      setError(false);
    } catch (err) {
      console.error("Around Debbie failed:", err);
      if (mine === seq.current) setError(true);
    }
  }, []);

  useEffect(() => {
    void load(kind, page);
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void load(kind, page);
    }, REFRESH_MS);
    return () => window.clearInterval(id);
  }, [kind, page, load]);

  const setKind = (k: FeedKind) => {
    setData(null);
    setPage(0);
    setKindState(k);
  };

  /** Adds or removes one reaction. Shown at once, then put back if the server says no. */
  async function react(row: FeedRow, reaction: ReactionKey, on: boolean) {
    setReactError(null);
    const patch = (turnOn: boolean) =>
      setData((d) =>
        d
          ? {
              ...d,
              rows: d.rows.map((r) =>
                r.key !== row.key
                  ? r
                  : {
                      ...r,
                      counts: { ...r.counts, [reaction]: Math.max(0, (r.counts[reaction] ?? 0) + (turnOn ? 1 : -1)) },
                      mine_reactions: turnOn
                        ? [...r.mine_reactions.filter((x) => x !== reaction), reaction]
                        : r.mine_reactions.filter((x) => x !== reaction),
                    }
              ),
            }
          : d
      );
    patch(on);
    try {
      const { data: d, error: e } = await supabase.functions.invoke("home-feed", {
        body: { action: "react", key: row.key, reaction, on },
      });
      if (e) throw e;
      const status = (d as { status?: string }).status;
      if (status !== "ok") {
        patch(!on);
        setReactError(status === "too_many" ? "That's a lot of reactions. Try again a bit later." : "That line isn't there any more.");
        void load(kind, page);
      }
    } catch (err) {
      console.error("Reaction failed:", err);
      patch(!on);
      setReactError("Couldn't save that. Try again.");
    }
  }

  return { kind, setKind, page, setPage, data, error, reactError, react };
}

import { useCallback, useEffect, useState } from "react";
import { invokeFunction } from "./supabaseClient";

// Question of the Day card on the Common Room. The qotd Edge Function decides everything:
// whether the feature is on, which question is today's, whether Debbie has posted it yet,
// and the member's own count this week. The browser only asks and displays.
// No answer text exists anywhere: the server stores who answered, never what.

export type QotdQuestion = {
  day: string;
  text: string;
  theme: string;
  /** File name inside /qotd/ (placeholder art until the final banners are approved). */
  banner: string;
  thread_url: string | null;
};

export type QotdData =
  | { enabled: false }
  | {
      enabled: true;
      state: "today" | "yesterday" | "none";
      question?: QotdQuestion;
      channel_url: string | null;
      week?: { count: number; target: number };
      answered_today?: number | null;
      post_time_label: string;
    };

export function useQotd() {
  const [data, setData] = useState<QotdData | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    const { data: d, error } = await invokeFunction<QotdData>("qotd", { action: "today" });
    if (error || !d) { setFailed(true); return; }
    setFailed(false);
    setData(d);
  }, []);

  useEffect(() => { void load(); }, [load]);

  return { data, failed, loading: !data && !failed, reload: load };
}

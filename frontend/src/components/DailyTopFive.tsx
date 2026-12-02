import { useEffect, useState } from "react";
import { invokeFunction } from "../lib/supabaseClient";

// Top 5 today for one daily game, shown inside the "finished" card (design: Debbie_Daily_Boards_Decisions_2026-11-27).
// The server only answers once the member has finished that game today, so this is never shown while playing. Recognition only.
// Hidden members (Buddy Boards visibility off) can see the board but are not on it.

type Row = { rank: number; name: string; avatar_url: string | null; value: number; value2: number | null; is_you: boolean };
type Reply = {
  open: boolean; hidden?: boolean; rows?: Row[]; you?: { rank: number; value: number; value2: number | null } | null;
  solved_today?: number; tag?: string | null;
};
type Board = "five_tiles" | "minute_quiz" | "letter_shuffle" | "number_nook" | "word_hunt";

const mmss = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.round((ms % 60000) / 1000)).padStart(2, "0")}`;
const show = (board: Board, v: number, v2: number | null) =>
  board === "five_tiles" ? `${v} ${v === 1 ? "try" : "tries"} · ${mmss(v2 ?? 0)}` : mmss(v);
const ordinal = (n: number) => {
  const t = n % 100;
  if (t >= 11 && t <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10 > 3 ? 0 : n % 10]}`;
};

export default function DailyTopFive({ board, title }: { board: Board; title: string }) {
  const [data, setData] = useState<Reply | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    void (async () => {
      const { data: d, error } = await invokeFunction<Reply>("buddy-boards", { action: "daily_top", board });
      if (!live) return;
      if (error || !d) setFailed(true);
      else setData(d);
    })();
    return () => { live = false; };
  }, [board]);

  if (failed || !data || !data.open) return null;
  const rows = data.rows ?? [];

  return (
    <section aria-labelledby={`top5-${board}`} style={{ display: "grid", gap: 6, marginTop: 4 }}>
      <h3 id={`top5-${board}`} className="t-h3" style={{ margin: 0 }}>
        Top 5 today · {title}{board === "number_nook" && data.tag ? ` (${data.tag})` : ""}
      </h3>
      {rows.length === 0 ? (
        <p className="text-muted t-body-sm" style={{ margin: 0 }}>Nobody has solved it yet today.</p>
      ) : (
        <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 4 }}>
          {rows.map((r, i) => (
            <li key={i} className="row-between" style={{ gap: 8, fontWeight: r.is_you ? 700 : 400 }}>
              <span className="row" style={{ gap: 8, alignItems: "center", minWidth: 0 }}>
                <span style={{ minWidth: 28 }}>{ordinal(r.rank)}</span>
                {r.avatar_url && <img src={r.avatar_url} alt="" width={20} height={20} style={{ borderRadius: "50%" }} />}
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.name}{r.is_you ? " (you)" : ""}</span>
              </span>
              <span>{show(board, r.value, r.value2)}</span>
            </li>
          ))}
        </ol>
      )}
      {data.you && (
        <p className="t-body-sm" style={{ margin: 0 }}>Your place: {ordinal(data.you.rank)} · {show(board, data.you.value, data.you.value2)}</p>
      )}
      {data.hidden && <p className="text-muted t-body-sm" style={{ margin: 0 }}>You’re hidden from the boards, so you aren’t listed.</p>}
      <p className="text-muted t-body-sm" style={{ margin: 0 }}>Recognition only: placing doesn’t change what you earn. Resets at midnight, Manila time.</p>
    </section>
  );
}

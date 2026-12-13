import { useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { Face } from "./GameRail";
import TrophyIcon from "./TrophyIcon";

// Per-game all-time board (canvas "Game leaderboard"): top 15 by wins, then by fewest games played. It counts finished
// games from the day it was switched on and is separate from the Buddy Boards. Places 1 to 3 show the gold, silver and bronze
// trophy cup (the same ones as the Buddy Boards) in place of the number; 4 and below stay numbers.

type Row = { user_id: string; username: string; avatar_url: string | null; wins: number; games: number };

export default function GameHallOfFame({ game, gameName, myId, refreshKey }: { game: "trivia" | "uno" | "feud" | "impostor" | "wheel" | "rebus" | "in_between" | "bomb_party"; gameName: string; myId?: string; refreshKey?: string | number }) {
  const [rows, setRows] = useState<Row[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data, error } = await supabase.rpc("game_hall_of_fame", { p_game: game, p_limit: 15 });
      if (cancelled) return;
      setRows(error ? [] : ((data as Row[]) ?? []).map((r) => ({ ...r, wins: Number(r.wins), games: Number(r.games) })));
    })();
    return () => {
      cancelled = true;
    };
  }, [game, refreshKey]);

  return (
    <section className="ul-card hof" aria-labelledby="hof-h">
      <div className="ur-panel__head">
        <h2 className="t-h2" id="hof-h" style={{ margin: 0 }}>{gameName} hall of fame</h2>
        <span className="ur-pill ur-pill--muted">All time</span>
      </div>
      <p className="text-muted t-body-sm" style={{ margin: 0 }}>Top 15 players. Bragging rights for this game only. Separate from the Buddy Boards.</p>
      {rows === null && <p className="text-muted" style={{ margin: 0 }}>Loading…</p>}
      {rows && rows.length === 0 && <p className="text-muted" style={{ margin: 0 }}>No finished games yet. Win one to take the first spot.</p>}
      {rows && rows.length > 0 && (
        <ol className="ug-rows hof__list" aria-label="Top 15 players">
          {rows.map((r, i) => (
            <li key={r.user_id} className={"ug-row" + (i === 0 ? " ug-row--win" : "")}>
              {i < 3 ? (
                <span className="hof__trophy" role="img" aria-label={`Rank ${i + 1}`}><TrophyIcon place={(i + 1) as 1 | 2 | 3} size={32} /></span>
              ) : (
                <span className="hof__rank" aria-label={`Rank ${i + 1}`}>{i + 1}</span>
              )}
              <Face name={r.username} avatar={r.avatar_url} />
              <span className="ug-row__name">{r.username}{r.user_id === myId ? " (you)" : ""}</span>
              <span className="text-muted">{r.wins} win{r.wins === 1 ? "" : "s"} · {r.games} game{r.games === 1 ? "" : "s"}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

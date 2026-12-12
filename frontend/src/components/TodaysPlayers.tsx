import { useState } from "react";
import { Link } from "react-router-dom";
import TrophyIcon from "./TrophyIcon";

// "Today's players" panel for one daily game (canvas "Debbie | Daily games pages", 2 Dec 2026; migration 0077).
// Everyone who finished today: ranked solvers first (top three get the trophy mark), then "Played, not solved (not ranked)".
// Shown before starting too. It never carries an answer or a board. Recognition only: placing pays nothing.
// Hidden members (Buddy Boards visibility off) are not listed and are not counted.

type Row = { rank: number; name: string; avatar_url: string | null; value: number; value2: number | null; is_you: boolean };
type NotSolved = { name: string; avatar_url: string | null; why: string; is_you: boolean };
type State = "not_played" | "in_progress" | "solved" | "not_solved";
type Pay = { xp: number; deskbits: number };
export type PayBand = Pay & { label: string; mine: boolean };
export type Reply = {
  hidden: boolean; tag: string | null; played: number; solved: number;
  /** Five Tiles only (migration 0127): each ranked player's tile colours, no letters, sent only once you have finished today's game. */
  tiles?: { open: boolean; items: { rank: number; name: string; marks: string[] }[] };
  rows: Row[]; not_solved: NotSolved[]; you: { state: State; rank: number | null };
  /** What finishing pays right now, from the live reward rules (migration 0078). */
  pays: { solved: Pay; played: Pay };
  /** Days in a row this game was played and not given up (migration 0078). */
  streak: number;
  /** Five Tiles only (migration 0079): a past day's word and your own clock for today. */
  extras?: {
    yesterday_word?: string | null; started_ms?: number | null; elapsed_ms?: number | null;
    /** What each speed (or guess) band pays in total, from the live reward rules (migration 0081). "mine" is the band you landed in. */
    bands?: PayBand[]; partial_bands?: PayBand[]; played?: Pay;
  };
};
export type DailyBoard = "five_tiles" | "minute_quiz" | "letter_shuffle" | "number_nook" | "word_hunt";

const mmss = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.round((ms % 60000) / 1000)).padStart(2, "0")}`;
const show = (board: DailyBoard, v: number, v2: number | null) =>
  board === "five_tiles" ? `${v}/6 · ${mmss(v2 ?? 0)}` : mmss(v);
// Placings are plain numbers (Rika, 2 Dec 2026); trophies mark 1 to 3.
const placeNo = (n: number) => String(n);

function Face({ name, avatar }: { name: string; avatar: string | null }) {
  return avatar ? (
    <img className="bbd-face" src={avatar} alt="" width={32} height={32} referrerPolicy="no-referrer" />
  ) : (
    <span className="bbd-face bbd-face--initial" aria-hidden="true">{(name.trim()[0] ?? "?").toUpperCase()}</span>
  );
}

function youLine(d: Reply): string {
  if (d.hidden) return "You’re hidden from the boards, so you aren’t listed. You can change that in Buddy Boards.";
  switch (d.you.state) {
    case "solved": return "You are on today’s board.";
    case "not_solved": return "Only solved attempts are ranked, so you are not on today’s board.";
    case "in_progress": return "Finish and solve it to join this board.";
    default: return "Solve today’s game to join this board.";
  }
}

const MARK_WORD: Record<string, string> = { c: "right place", p: "in the word, wrong place", a: "not in the word" };
const markLabel = (marks: string[]) =>
  marks.map((m, g) => `Guess ${g + 1}: ${[...m].map((c) => MARK_WORD[c] ?? "unknown").join(", ")}`).join(". ");

/** The colour squares of one player's guesses. Squares only: no letters. The colour is also said in words for screen readers. */
function TileColours({ marks }: { marks: string[] }) {
  return (
    <div className="tp-tiles" role="img" aria-label={markLabel(marks)}>
      {marks.map((m, g) => (
        <div key={g} className="tp-tiles__row" aria-hidden="true">
          {[...m].map((c, i) => <span key={i} className={`tp-tile tp-tile--${c === "c" || c === "p" ? c : "a"}`} />)}
        </div>
      ))}
    </div>
  );
}

export default function TodaysPlayers({ board, data, failed }: { board: DailyBoard; data: Reply | null; failed: boolean }) {
  const id = `tp-${board}`;
  const [openRow, setOpenRow] = useState<number | null>(null);
  // Tile colours only exist for Five Tiles, and only once the viewer has finished (the server decides).
  const tilesOpen = board === "five_tiles" && data?.tiles?.open === true;
  const marksFor = (r: Row) => {
    const t = data?.tiles?.items.find((x) => x.rank === r.rank && x.name === r.name);
    return t && t.marks.length > 0 ? t.marks : null;
  };
  return (
    <section aria-labelledby={id} className="dt-card dt-card--side tp-card">
      <h2 id={id} className="t-h2" style={{ margin: 0 }}>Today’s players</h2>
      {failed && !data ? (
        <p className="text-muted t-body-sm" role="status" style={{ margin: 0 }}>The list didn’t load. Reload the page to try again.</p>
      ) : !data ? (
        <p className="text-muted t-body-sm" aria-busy="true" style={{ margin: 0 }}>Loading…</p>
      ) : (
        <>
          <p className="text-muted t-body-sm" style={{ margin: 0 }}>
            Resets at midnight, Philippine time. {data.played} played today, {data.solved} solved.
            {board === "number_nook" && data.tag ? ` Today’s level: ${data.tag}.` : ""}
            {tilesOpen ? " Tap a row to see how their tiles looked (no letters)." : ""}
            {board === "five_tiles" && !tilesOpen && data.tiles ? " Finish today’s game to see how others’ tiles looked." : ""}
          </p>
          <div className="tp-list" role="region" tabIndex={0} aria-label="Everyone who played today, scrollable list">
            {data.rows.length === 0 ? (
              <p className="text-muted t-body-sm" style={{ margin: 0 }}>Nobody has solved it yet today.</p>
            ) : (
              <ol className="tp-ol">
                {data.rows.map((r, i) => {
                  const marks = tilesOpen ? marksFor(r) : null;
                  const cells = (
                    <>
                      {r.rank <= 3 ? <span className="bbd-trophy"><TrophyIcon place={r.rank as 1 | 2 | 3} size={32} /></span> : <span className="bbd-trophy" aria-hidden="true" />}
                      <span className="bbd-rank">{placeNo(r.rank)}</span>
                      <Face name={r.name} avatar={r.avatar_url} />
                      <span className="bbd-name">{r.is_you ? "You" : r.name}</span>
                      <span className="bbd-value">{show(board, r.value, r.value2)}</span>
                    </>
                  );
                  const open = openRow === i;
                  return (
                    <li key={i} className={"bbd-row" + (r.is_you ? " bbd-row--you" : "") + (marks ? " tp-row--open-able" : "")}>
                      {marks ? (
                        <>
                          <button type="button" className="tp-toggle" aria-expanded={open} aria-controls={`tp-tiles-${i}`}
                            onClick={() => setOpenRow(open ? null : i)}>
                            {cells}
                            <span className={"tp-chev" + (open ? " tp-chev--up" : "")} aria-hidden="true" />
                          </button>
                          {open && <div id={`tp-tiles-${i}`} className="tp-tiles-wrap"><TileColours marks={marks} /></div>}
                        </>
                      ) : cells}
                    </li>
                  );
                })}
              </ol>
            )}
            {data.not_solved.length > 0 && (
              <>
                <h3 className="t-body-sm text-muted" style={{ margin: "6px 0 0", fontWeight: 700 }}>Played, not solved (not ranked)</h3>
                <ul className="tp-ol">
                  {data.not_solved.map((u, i) => (
                    <li key={i} className={"bbd-row" + (u.is_you ? " bbd-row--you" : "")}>
                      <Face name={u.name} avatar={u.avatar_url} />
                      <span className="bbd-name">{u.is_you ? "You" : u.name}</span>
                      <span className="bbd-value text-muted">{u.why}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
          <p className="t-body-sm text-muted" style={{ margin: 0 }}>{youLine(data)}</p>
          <p className="t-body-sm text-muted" style={{ margin: 0 }}>Recognition only: placing doesn’t change what you earn.</p>
          <Link to="/boards" className="t-body-sm" style={{ fontWeight: 700 }}>See all Brain Breaks boards</Link>
        </>
      )}
    </section>
  );
}

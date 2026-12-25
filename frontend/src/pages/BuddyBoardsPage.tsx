import { useState, type ReactNode } from "react";
import AppHeader from "../components/AppHeader";
import TrophyIcon from "../components/TrophyIcon";
import { BRAIN_BREAK_TABS } from "../lib/dailyFrame";
import { useBuddyBoards, useDailyPodium, useOverview, usePodium, useRecords, useTabBoards, type BoardRow, type DailyPodium, type Podium, type Records, type TabBoard, type TabBoardRow } from "../lib/useBuddyBoards";

// Buddy Boards (Debbie Buddy Boards design, 26-28 Nov 2026). Layout follows the design: five tabs,
// the Overall card (top ten in two columns, your place pinned under it), Your places, The month so far,
// Last month's podium and Your records. Everything shows real numbers from the server. Boards with no data
// source say so instead of showing sample numbers.
// Placing rewards are not built.

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function monthLabel(ymd: string) {
  const [y, m] = ymd.split("-").map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

// Placings are plain numbers (Rika, 2 Dec 2026); trophies mark 1 to 3.
const placeNo = (n: number) => String(n);
const ordinal = (n: number) => { const t = n % 100; if (t >= 11 && t <= 13) return `${n}th`; return `${n}${({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th"}`; };
const monthOnly = (ymd: string) => MONTHS[Number(ymd.split("-")[1]) - 1];

const fmt = (n: number) => n.toLocaleString("en-US");

function Face({ name, avatar }: { name: string; avatar: string | null }) {
  return avatar ? (
    <img className="bbd-face" src={avatar} alt="" width={32} height={32} referrerPolicy="no-referrer" />
  ) : (
    <span className="bbd-face bbd-face--initial" aria-hidden="true">{(name.trim()[0] ?? "?").toUpperCase()}</span>
  );
}

function Row({ r, text, trophies = true }: { r: BoardRow | TabBoardRow; text?: string; trophies?: boolean }) {
  return (
    <li className={"bbd-row" + (r.is_you ? " bbd-row--you" : "")}>
      {trophies && r.rank <= 3 ? <span className="bbd-trophy"><TrophyIcon place={r.rank as 1 | 2 | 3} size={32} /></span> : <span className="bbd-trophy" aria-hidden="true" />}
      <span className="bbd-rank">{placeNo(r.rank)}</span>
      <Face name={r.name} avatar={r.avatar_url} />
      <span className="bbd-name">
        {r.name}
        {r.is_you && <span className="badge badge-neutral bbd-you">You</span>}
      </span>
      <span className="bbd-value">{text ?? `${fmt(r.value)} XP`}</span>
    </li>
  );
}

type TabId = "overall" | "games" | "brain" | "habits" | "community";

const TABS: { id: TabId; label: string }[] = [
  { id: "overall", label: "Overall" },
  { id: "games", label: "Games" },
  { id: "brain", label: "Brain Breaks" },
  { id: "habits", label: "Focus and habits" },
  { id: "community", label: "Community" },
];

type Soon = { title: string; sub: string; tag: string; why?: string };

type Fmt = "time" | "tries" | "days" | "count" | "points";
type Def = { key: string; title: string; sub: string; tag: string; fmt: Fmt; empty: string; daily?: boolean };

const mmss = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.round((ms % 60000) / 1000)).padStart(2, "0")}`;
function show(fmt: Fmt, v: number, v2: number | null) {
  if (fmt === "time") return mmss(v);
  if (fmt === "tries") return `${v}/6 · ${mmss(v2 ?? 0)}`;
  if (fmt === "points") return `${fmt2(v)} pts · ${fmt2(v2 ?? 0)} ${v2 === 1 ? "win" : "wins"}`;
  if (fmt === "days") return `${fmt2(v)} ${v === 1 ? "day" : "days"}`;
  return fmt2(v);
}
const fmt2 = (n: number) => n.toLocaleString("en-US");

// Tabs with real boards (migration 0067). Boards in a tab that is not listed here yet stay as "not live" cards.
const GAME_DEFS: [string, string, string][] = [
  ["game_uno", "UNO", "Play one to be the first."],
  ["game_feud", "Family Feud", "Play one to be the first."],
  ["game_trivia", "Trivia Night", "Play one to be the first."],
  ["game_impostor", "Impostor WHO?", "Play one to be the first."],
  ["game_wheel", "Wheel of Fortune", "Play one to be the first."],
  ["game_rebus", "Type What You See", "Play one to be the first."],
  ["game_in_between", "In Between", "Play one to be the first."],
  ["game_bomb_party", "Bomb Party", "Play one to be the first."],
];

const LIVE: Record<"games" | "brain" | "habits" | "community", { heading: string; sub: string; defs: Def[]; soon: Soon[] }> = {
  games: {
    heading: "Games",
    sub: "One board per game. Playing counts, wins count more.",
    defs: GAME_DEFS.map(([key, title, empty]) => ({
      key, title, sub: "Season points. A finished game scores, a win scores more.", tag: "Monthly", fmt: "points" as Fmt,
      empty: `Finish a game of ${title} with at least one other player. ${empty}`,
    })),
    soon: [],
  },
  brain: {
    heading: "Brain Breaks",
    sub: "Fastest solve today. Resets at midnight Manila time. Only solved rounds are ranked.",
    defs: [
      { key: "five_tiles", title: "Five Tiles", sub: "Fewest guesses first, then fastest.", tag: "Today", fmt: "tries", empty: "Solve today’s Five Tiles to be the first.", daily: true },
      { key: "minute_quiz", title: "Minute Quiz", sub: "Fastest correct answer.", tag: "Today", fmt: "time", empty: "Answer today’s Minute Quiz correctly to be the first.", daily: true },
      { key: "letter_shuffle", title: "Letter Shuffle", sub: "Fastest solve.", tag: "Today", fmt: "time", empty: "Solve today’s Letter Shuffle to be the first.", daily: true },
      { key: "number_nook", title: "Number Nook", sub: "Fastest solve. Same level for everyone.", tag: "Today", fmt: "time", empty: "Solve today’s Number Nook to be the first.", daily: true },
      { key: "word_hunt", title: "Word Hunt", sub: "Fastest solve.", tag: "Today", fmt: "time", empty: "Solve today’s Word Hunt to be the first.", daily: true },
    ],
    soon: [],
  },
  habits: {
    heading: "Focus and habits",
    sub: "Showing up, keeping at it, and finishing things. No hours, no pressure.",
    defs: [
      { key: "focus_days", title: "Focus days", sub: "Days with a finished Focus Block.", tag: "Month", fmt: "days", empty: "Finish a Focus Block in Desk Time to be the first." },
      { key: "streaks", title: "Daily streaks", sub: "Check-in days in a row, right now.", tag: "Right now", fmt: "days", empty: "Check in today to start a streak.", daily: true },
      { key: "games_played", title: "Games played", sub: "Rounds finished, win or lose.", tag: "Monthly", fmt: "count", empty: "Finish a round of any game to be the first." },
      { key: "quests", title: "Quests finished", sub: "Side quests completed.", tag: "Month", fmt: "count", empty: "Finish a side quest in Beyond the Desk to be the first." },
    ],
    soon: [],
  },
  community: {
    heading: "Community",
    sub: "Sharing, joining in, kind things, and what you have collected.",
    defs: [
      { key: "stickies_left", title: "Stickies left", sub: "Desk Stickies left on other desks.", tag: "Month", fmt: "count", empty: "Leave a Desk Sticky on a friend’s desk to be the first." },
      { key: "feed_days", title: "Shared in the feed", sub: "Days you shared a post in the Common Room. One a day counts.", tag: "Monthly", fmt: "days", empty: "Share a post in the Common Room to be the first." },
      { key: "reacts_given", title: "Reacts given", sub: "Common Room posts you reacted to. Once per post, up to a daily limit.", tag: "Monthly", fmt: "count", empty: "React to a post in the Common Room to be the first." },
      { key: "events_joined", title: "Events joined", sub: "Community events joined.", tag: "Month", fmt: "count", empty: "Join an event on the Buddy Calendar to be the first." },
      { key: "stamps", title: "Stamps collected", sub: "Stamps in the passport. Never resets.", tag: "All time", fmt: "count", empty: "Collect a stamp to be the first.", daily: true },
      { key: "buddies", title: "Buddies collected", sub: "Buddies in the collection. Never resets.", tag: "All time", fmt: "count", empty: "Earn a buddy to be the first.", daily: true },
    ],
    soon: [],
  },
};

const PLACE_NAMES: Record<string, string> = Object.fromEntries(
  Object.values(LIVE).flatMap((t) => t.defs.map((d) => [d.key, d.title])),
);

function CardHead({ id, title, sub, tag, big }: { id: string; title: string; sub: string; tag: string; big?: boolean }) {
  return (
    <div className="bbd-card-head">
      <div style={{ minWidth: 0 }}>
        <h3 id={id} className={"bbd-h" + (big ? " bbd-h--big" : "")}>{title}</h3>
        <p className="text-muted t-body-sm" style={{ margin: "3px 0 0" }}>{sub}</p>
      </div>
      <span className="bbd-tag">{tag}</span>
    </div>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="bbd-empty text-muted t-body" style={{ margin: 0 }}>{children}</p>;
}

// All-time wording. The values come from the server (0103); Daily streaks has no all-time view.
const ALL_TIME_SUB = {
  games: "Points across every game since rewards went on. Playing counts, wins count more.",
  brain: "Days solved, all time, most days first. Days kept up, not speed, so it stays friendly.",
} as const;
// Brain Breaks past periods (Showing dropdown): days solved, most days first. Recognition only, pays nothing.
// Same wording as the design: "Days solved last week. Speed does not count here."
type BrainPeriod = "today" | "week" | "last" | "all";
function daysDef(d: Def, when: string, tag: string): Def {
  return { ...d, sub: `Days solved ${when}. Speed does not count here.`, tag, fmt: "days", empty: `Nobody has solved ${d.title} ${when} yet. Be the first.` };
}
function allTimeDef(d: Def): Def {
  if (d.key === "streaks" || d.key === "buddies" || d.key === "stamps") return d;
  const base = { ...d, tag: "All time" };
  switch (d.key) {
    case "five_tiles": case "minute_quiz": case "letter_shuffle": case "number_nook": case "word_hunt":
      return { ...base, sub: "Days solved all time. Speed does not count here.", fmt: "days", empty: `Nobody has solved ${d.title} yet. Be the first.` };
    case "focus_days": return { ...base, sub: "Days with a finished Focus Block, all time." };
    case "quests": return { ...base, sub: "Side quests completed, all time." };
    case "stickies_left": return { ...base, sub: "Desk Stickies left on other desks, all time." };
    case "events_joined": return { ...base, sub: "Community events joined, all time." };
    case "games_played": return { ...base, sub: "Rounds finished, win or lose, all time." };
    case "feed_days": return { ...base, sub: "Days you shared a post in the Common Room, all time." };
    case "reacts_given": return { ...base, sub: "Common Room posts you reacted to, all time. Once per post." };
    default: return base;
  }
}

const MONTH_SUB = new Set(["focus_days", "quests", "stickies_left", "events_joined", "games_played"]);

function LiveBoard({ d, b, allTime, period }: { d: Def; b: TabBoard | undefined; allTime: boolean; period: string }) {
  const id = `bbd-b-${d.key}`;
  // Monthly boards name their month, as on the design: "Days with a finished Focus Block in November 2026."
  const monthly = !allTime && (d.tag === "Month" || d.tag === "Monthly");
  const when = monthly ? (b?.month_start ? monthLabel(b.month_start) : period === "last" ? "last month" : "this month") : null;
  const tagText = when ?? (d.key === "number_nook" && b?.tag ? `Today: ${b.tag}` : d.tag);
  const subText = when
    ? d.key.startsWith("game_") ? `Season points in ${when}. Playing counts, wins count more.` : MONTH_SUB.has(d.key) ? `${d.sub.replace(/\.$/, "")} in ${when}.` : d.sub
    : d.sub;
  const rows = b?.rows ?? [];
  if (allTime && d.key === "streaks") {
    return (
      <section className="card bbd-card" aria-labelledby={id}>
        <CardHead id={id} title={d.title} sub="Check-in days in a row, right now." tag="Right now" />
        <Empty>Streaks show your current run only, so there is no all-time record to beat. See This month for the live board.</Empty>
      </section>
    );
  }
  return (
    <section className="card bbd-card" aria-labelledby={id}>
      <CardHead id={id} title={d.title} sub={subText} tag={tagText} />
      {!b ? (
        <Empty>Loading…</Empty>
      ) : rows.length === 0 ? (
        <Empty>{d.empty}</Empty>
      ) : (
        <ol className="bbd-list" aria-label="Top places">
          {rows.map((r, i) => <Row key={i} r={r} text={show(d.fmt, r.value, r.value2)} trophies={false} />)}
        </ol>
      )}
      {b?.you && (
        <div className="bbd-pinned">
          <div aria-hidden="true" className="text-muted" style={{ textAlign: "center" }}>· · ·</div>
          <div className="bbd-row bbd-row--you">
            <span className="bbd-rank">{placeNo(b.you.rank)}</span>
            <span className="bbd-name">You</span>
            <span className="bbd-value">{show(d.fmt, b.you.value, b.you.value2)}</span>
          </div>
        </div>
      )}
    </section>
  );
}

const BOARD_NAME: Record<string, string> = {
  overall: "Overall",
  focus_days: "Focus days",
  quests: "Quests finished",
  stickies_left: "Stickies left",
  events_joined: "Events joined",
  games_played: "Games played",
  ...Object.fromEntries(GAME_DEFS.map(([k, t]) => [k, t])),
  ...Object.fromEntries(BRAIN_BREAK_TABS.map((t) => [t.board, t.label])),
};

// Places 1 to 3 on each monthly board for the month that just closed. Recognition only; nothing is paid here.
function PodiumList({ data, failed }: { data: Podium | null; failed: boolean }) {
  if (failed && !data) return <Empty>The podium didn’t load. Try the page again in a moment.</Empty>;
  if (!data) return <Empty>Loading…</Empty>;
  if (data.boards.length === 0) return <Empty>Nobody placed on a board last month.</Empty>;
  return (
    <ul className="bbd-pod">
      {data.boards.map((b) => (
        <li key={b.board} className="bbd-pod__row">
          <span className="bbd-pod__board">{BOARD_NAME[b.board] ?? b.board}</span>
          <span className="bbd-pod__names">{b.rows.map((r) => (r.is_you ? "You" : r.name)).join(", ")}</span>
        </li>
      ))}
    </ul>
  );
}

// Yesterday's podium (Brain Breaks tab): places 1 to 3 on each daily board for yesterday. Recognition only.
function DailyPodiumList({ data, failed }: { data: DailyPodium | null; failed: boolean }) {
  if (failed && !data) return <Empty>The podium didn’t load. Try the page again in a moment.</Empty>;
  if (!data) return <Empty>Loading…</Empty>;
  if (data.boards.length === 0) return <Empty>No finished days yet. The first podium appears after midnight.</Empty>;
  return (
    <ul className="bbd-pod">
      {data.boards.map((b) => (
        <li key={b.board} className="bbd-pod__row">
          <span className="bbd-pod__board">{BOARD_NAME[b.board] ?? b.board}</span>
          <span className="bbd-pod__names">{b.rows.map((r) => (r.is_you ? "You" : r.name)).join(", ")}</span>
        </li>
      ))}
    </ul>
  );
}

// Your Brain Break records: only the signed-in member's own all-time bests, from the same records the server already returns.
function BrainRecordsList({ data, failed }: { data: Records | null; failed: boolean }) {
  if (failed && !data) return <Empty>Your records didn’t load. Try the page again in a moment.</Empty>;
  if (!data) return <Empty>Loading…</Empty>;
  const rows: [string, string | null][] = [
    ["Five Tiles best", data.five_tiles ? `${data.five_tiles.guesses} ${data.five_tiles.guesses === 1 ? "try" : "tries"} · ${mmss(data.five_tiles.ms)}` : null],
    ["Minute Quiz fastest", data.minute_quiz_ms != null ? mmss(data.minute_quiz_ms) : null],
    ["Letter Shuffle fastest", data.letter_shuffle_ms != null ? mmss(data.letter_shuffle_ms) : null],
    ["Number Nook fastest", data.number_nook_ms != null ? mmss(data.number_nook_ms) : null],
    ["Word Hunt fastest", data.word_hunt_ms != null ? mmss(data.word_hunt_ms) : null],
  ];
  if (rows.every(([, v]) => v === null)) return <Empty>Your bests appear here after your first solved Brain Break.</Empty>;
  return (
    <ul className="bbd-places">
      {rows.map(([name, v]) => (
        <li key={name}><span>{name}</span><b>{v ?? "None yet"}</b></li>
      ))}
    </ul>
  );
}

// Your records: only the signed-in member's own all-time bests. Never shown to anyone else.
function RecordsList({ data, failed }: { data: Records | null; failed: boolean }) {
  if (failed && !data) return <Empty>Your records didn’t load. Try the page again in a moment.</Empty>;
  if (!data) return <Empty>Loading…</Empty>;
  const days = (n: number | null) => (n ? `${fmt2(n)} ${n === 1 ? "day" : "days"}` : null);
  const rows: [string, string | null][] = [
    ["Longest check-in streak", days(data.longest_streak)],
    ["Focus Blocks finished", data.focus_blocks ? fmt2(data.focus_blocks) : null],
    ["Games finished", data.games_played ? fmt2(data.games_played) : null],
    ["Games won", data.games_won ? fmt2(data.games_won) : null],
  ];
  if (rows.every(([, v]) => v === null)) return <Empty>Your bests show up here once you have some. They never reset.</Empty>;
  return (
    <ul className="bbd-places bbd-places--plain">
      {rows.map(([name, v]) => (
        <li key={name}><span>{name}</span><b>{v ?? "None yet"}</b></li>
      ))}
    </ul>
  );
}

function SoonBoard({ id, b }: { id: string; b: Soon }) {
  return (
    <section className="card bbd-card" aria-labelledby={id}>
      <CardHead id={id} title={b.title} sub={b.sub} tag={b.tag} />
      <Empty>{b.why ? `Not live yet. ${b.why}` : "Not live yet. This board fills in once it is switched on."}</Empty>
    </section>
  );
}

export default function BuddyBoardsPage() {
  const { period, setPeriod, board, error, saving, setVisible, reload } = useBuddyBoards();
  const [tab, setTab] = useState<TabId>("overall");
  const [visFailed, setVisFailed] = useState(false);
  const [visOpen, setVisOpen] = useState(false);
  const [tmpHide, setTmpHide] = useState(false);
  const mi = Number(new Intl.DateTimeFormat("en-US", { month: "numeric", timeZone: "Asia/Manila" }).format(new Date())) - 1;
  const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const thisName = board?.month_start && period === "this" ? monthLabel(board.month_start) : MONTH_NAMES[mi];
  const lastName = board?.month_start && period === "last" ? monthLabel(board.month_start) : MONTH_NAMES[(mi + 11) % 12];
  // Brain Breaks has its own Showing options (Today, Last week, last month, All time); every other tab uses the page switch.
  const [brainPeriod, setBrainPeriod] = useState<BrainPeriod>("today");
  const brainTab = tab === "brain";
  const allTime = brainTab ? brainPeriod === "all" : period === "all";
  const lastMonthLong = (() => {
    const y = Number(new Intl.DateTimeFormat("en-US", { year: "numeric", timeZone: "Asia/Manila" }).format(new Date()));
    return `${MONTH_NAMES[(mi + 11) % 12]} ${mi === 0 ? y - 1 : y}`;
  })();

  const rows = (board?.rows ?? []).slice(0, 10); // top ten only; the server already sends ten
  const mine = rows.find((r) => r.is_you);
  const label = allTime ? "All time" : board?.month_start ? monthLabel(board.month_start) : period === "this" ? "This month" : "Last month";
  const place = mine ?? board?.you ?? null;
  const live = tab === "overall" ? null : LIVE[tab];
  const brainDays = brainTab && (brainPeriod === "week" || brainPeriod === "last");
  const brainWhen = brainPeriod === "week" ? "last week" : "last month";
  const brainTag = brainPeriod === "week" ? "Last week" : lastMonthLong;
  const tabPeriod = brainTab ? (brainPeriod === "today" ? "this" : brainPeriod === "week" ? "week" : brainPeriod === "last" ? "days_last" : "all") : period;
  const tabData = useTabBoards(live ? (tab as "games" | "brain" | "habits" | "community") : null, tabPeriod);
  const podium = usePodium(board?.hidden);
  const dailyPodium = useDailyPodium(board?.hidden);
  const records = useRecords();
  const overview = useOverview(period, board?.hidden);
  // Your places, as on the design: Overall, your best game, then one row per habit board. "Not yet" when you are not on a board.
  const rankOf = (k: string) => overview?.places.find((x) => x.board === k)?.rank ?? null;
  const gamePlaces = (overview?.places ?? []).filter((x) => x.board.startsWith("game_")).sort((x, y) => x.rank - y.rank);
  const bestGame = gamePlaces[0];
  const places: { name: string; rank: number | null }[] = [
    { name: "Overall", rank: place ? place.rank : null },
    { name: bestGame ? `Best game: ${PLACE_NAMES[bestGame.board] ?? bestGame.board}` : "Best game", rank: bestGame ? bestGame.rank : null },
    { name: "Stickies left", rank: rankOf("stickies_left") },
    { name: "Focus days", rank: rankOf("focus_days") },
    { name: "Streak", rank: rankOf("streaks") },
    { name: "Quests", rank: rankOf("quests") },
    { name: "Shared", rank: rankOf("feed_days") },
    { name: "Events", rank: rankOf("events_joined") },
  ];
  const mine2 = overview?.stats;
  const stats = mine2
    ? [
        ["Focus Blocks finished", mine2.focus_blocks],
        ["Games finished", mine2.games],
        ["Stickies left", mine2.stickies],
        ["Side quests completed", mine2.quests],
        ["Daily check-ins", mine2.check_ins],
        ["Events joined", mine2.events],
      ]
    : [];

  return (
    <div className="app-shell">
      <AppHeader />
      <main className="container db-page bbd-page" id="buddy-boards">
        <div className="bbd-head">
          <div>
            <h1 className="t-h1" style={{ margin: 0 }}>Buddy Boards</h1>
            <p className="text-muted t-subtitle" style={{ margin: "4px 0 0" }}>How things are going across games, focus and the community. Pick a period at the top right of each tab.</p>
          </div>
          <div className="bbd-controls">
            <button type="button" className="bd-btn" aria-haspopup="dialog" disabled={!board || saving} onClick={() => { setTmpHide(!!board?.hidden); setVisOpen(true); }}>
              {board?.hidden ? "Show my name on boards" : "Hide my name from boards"}
            </button>
            {visFailed && <span role="alert" className="text-muted t-body-sm">That didn’t save. Try again.</span>}
          </div>
        </div>

        <div className="bbd-tabrow">
        <div role="group" aria-label="Board category" className="bbd-tabs">
          {TABS.map((t) => (
            <button key={t.id} type="button" className={"set-chip" + (tab === t.id ? " set-chip--on" : "")} aria-pressed={tab === t.id} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
        <label className="bbd-showing">
          <span className="t-body-sm" style={{ fontWeight: 700 }}>Showing</span>
          {brainTab ? (
            <select className="bbd-select" value={brainPeriod} onChange={(e) => setBrainPeriod(e.target.value as BrainPeriod)}>
              <option value="today">Today</option>
              <option value="week">Last week</option>
              <option value="last">{lastMonthLong} (last month)</option>
              <option value="all">All time</option>
            </select>
          ) : (
            <select className="bbd-select" value={period} onChange={(e) => setPeriod(e.target.value as "this" | "last" | "all")}>
              <option value="this">{thisName} (this month)</option>
              <option value="last">{lastName} (last month)</option>
              <option value="all">All time</option>
            </select>
          )}
        </label>
        </div>

        {live ? (
          <>
            <div>
              <h2 className="t-h2" style={{ margin: 0 }}>{live.heading}</h2>
              <p className="text-muted t-body" style={{ margin: "2px 0 0" }}>{allTime ? (ALL_TIME_SUB[tab as keyof typeof ALL_TIME_SUB] ?? live.sub) : brainDays ? `Days solved ${brainWhen}, most days first. Days kept up, not speed, so it stays friendly.` : live.sub}</p>
            </div>
            {tabData.error && !tabData.boards ? (
              <section className="card">
                <p role="alert" className="t-body" style={{ margin: 0 }}>These boards didn’t load.</p>
                <button type="button" className="btn btn-sm" style={{ marginTop: 8 }} onClick={() => void tabData.reload()}>Try again</button>
              </section>
            ) : (
              <div className={"bbd-boards" + (tab === "habits" ? " bbd-boards--2" : "")}>
                {live.defs.map((d) => <LiveBoard key={d.key} d={allTime ? allTimeDef(d) : brainDays ? daysDef(d, brainWhen, brainTag) : d} allTime={allTime} period={period} b={tabData.boards?.find((x) => x.board === d.key)} />)}
                {live.soon.map((b) => <SoonBoard key={b.title} id={`bbd-${tab}-${b.title.replace(/\W+/g, "-")}`} b={b} />)}
                {tab === "brain" && (
                  <section className="card bbd-card bbd-card--alt" aria-labelledby="bbd-how">
                    <h3 id="bbd-how" className="bbd-h">How these boards work</h3>
                    <ul className="bbd-how t-body-sm">
                      <li>One attempt per game each day. Only solved attempts are ranked.</li>
                      <li>Fastest solve wins the place. Five Tiles counts fewest tries first. Times are measured by the server.</li>
                      <li>Everyone gets the same level on a given day, so one board per game.</li>
                      <li>Recognition only. A place earns no extra XP or deskbits. Playing already pays.</li>
                      <li>Boards start fresh at midnight, Manila time. Use Showing at the top right for last week, last month or all time. Those rank days solved, not speed.</li>
                      <li>Hidden members are not on these boards.</li>
                    </ul>
                  </section>
                )}
              </div>
            )}
            {tab === "brain" && (
              <div className="bbd-pair">
                <section className="card bbd-card" aria-labelledby="bbd-daypod">
                  <CardHead id="bbd-daypod" title="Yesterday’s podium" sub="Top three on each board, 1st to 3rd." tag="Yesterday" />
                  <DailyPodiumList data={dailyPodium.data} failed={dailyPodium.error} />
                </section>
                <section className="card bbd-card bbd-card--alt" aria-labelledby="bbd-brainrec">
                  <CardHead id="bbd-brainrec" title="Your Brain Break records" sub="Only you see this card. Never resets." tag="All time" />
                  <BrainRecordsList data={records.data} failed={records.error} />
                </section>
              </div>
            )}
          </>
        ) : error && !board ? (
          <section className="card">
            <p role="alert" className="t-body" style={{ margin: 0 }}>The boards didn’t load.</p>
            <button type="button" className="btn btn-sm" style={{ marginTop: 8 }} onClick={() => void reload()}>Try again</button>
          </section>
        ) : !board ? (
          <section className="card" aria-busy="true"><p className="text-muted t-body" style={{ margin: 0 }}>Loading the boards…</p></section>
        ) : (
          <>
            <div className="bbd-grid">
              <div className="bbd-left">
              <section className="card bbd-card bbd-card--overall" aria-labelledby="bbd-overall">
                <CardHead id="bbd-overall" title="Overall" sub={allTime ? "Buddy XP earned since the start." : `Buddy XP earned in ${label}.`} tag={label} big />
                {rows.length === 0 ? (
                  <Empty>{allTime ? "Nobody has earned Buddy XP yet." : period === "this" ? "Nobody has earned Buddy XP yet this month. Earn some to be the first." : "No results for that month."}</Empty>
                ) : (
                  <div className="bbd-cols">
                    <ol className="bbd-list" aria-label={`Places ${rows[0].rank} to ${rows[Math.min(4, rows.length - 1)].rank}`}>
                      {rows.slice(0, 5).map((r, i) => <Row key={i} r={r} />)}
                    </ol>
                    {rows.length > 5 && (
                      <ol className="bbd-list" aria-label={`Places ${rows[5].rank} to ${rows[rows.length - 1].rank}`}>
                        {rows.slice(5).map((r, i) => <Row key={i} r={r} />)}
                      </ol>
                    )}
                  </div>
                )}
                {board.you && (
                  <div className="bbd-pinned">
                    <div aria-hidden="true" className="text-muted" style={{ textAlign: "center" }}>· · ·</div>
                    <div className="bbd-row bbd-row--you">
                      <span className="bbd-trophy" aria-hidden="true" />
                      <span className="bbd-rank">{placeNo(board.you.rank)}</span>
                      <span className="bbd-name">You</span>
                      <span className="bbd-value">{fmt(board.you.value)} XP</span>
                    </div>
                  </div>
                )}
              </section>

                <div className="bbd-pair">
              {!allTime && <section className="card bbd-card" aria-labelledby="bbd-month">
                <CardHead id="bbd-month" title="Everyone together" sub="One shared total. No ranks." tag={board?.month_start ? monthOnly(board.month_start) : label} />
                {stats.length === 0 ? (
                  <Empty>Loading…</Empty>
                ) : (
                  <ul className="bbd-stats">
                    {stats.map(([name, n]) => (
                      <li key={name}><span className="bbd-stat-n">{fmt(n as number)}</span><span className="text-muted t-body-sm">{name}</span></li>
                    ))}
                  </ul>
                )}
              </section>}
              <section className="card bbd-card" aria-labelledby="bbd-podium">
                <CardHead id="bbd-podium" title="Last month’s podium" sub="Top three on each board, 1st to 3rd." tag={podium.data ? monthOnly(podium.data.month_start) : "Last month"} />
                <PodiumList data={podium.data} failed={podium.error} />
              </section>
                </div>
              </div>
              <div className="bbd-right">
              <section className="card bbd-card bbd-card--alt" aria-labelledby="bbd-yours">
                <div>
                  <h3 id="bbd-yours" className="bbd-h bbd-h--big">Your places</h3>
                  <p className="text-muted t-body-sm" style={{ margin: "3px 0 0" }}>{allTime ? "Where you stand over all time. Only you see this card." : "Where you stand today. Only you see this card."}</p>
                </div>
                {board.hidden ? (
                  <Empty>You are hidden from the boards. Nobody sees your name or results here. Your progress, rewards and records carry on as normal.</Empty>
                ) : places.some((p) => p.rank !== null) ? (
                  <ul className="bbd-places bbd-places--plain">
                    {places.map((p) => <li key={p.name}><span>{p.name}</span><b className={p.rank === null ? "text-muted" : undefined}>{p.rank === null ? "Not yet" : ordinal(p.rank)}</b></li>)}
                  </ul>
                ) : (
                  <Empty>Your places show up here once you appear on a board.</Empty>
                )}
              </section>
              <section className="card bbd-card bbd-card--alt" aria-labelledby="bbd-records">
                <CardHead id="bbd-records" title="Your records" sub="Only you see this card. Never resets." tag="All time" />
                <RecordsList data={records.data} failed={records.error} />
              </section>
              </div>
            </div>
          </>
        )}
        <section className="card bbd-about" aria-label="About the boards">
          <div><h3 className="bbd-about__h">Seasons</h3>
          <p className="t-body" style={{ margin: "6px 0 0" }}>Monthly boards reset on the 1st at 12:00 am Philippine time. Last month stays viewable. Brain Breaks boards reset every day at midnight, Manila time. Stamps, streaks and buddies never reset.</p>
          </div>
          <div><h3 className="bbd-about__h">Fair play</h3>
          <p className="t-body" style={{ margin: "6px 0 0" }}>Same result, same place. Spending deskbits never changes a place, and wins and losses both count for something.</p>
          </div>
          <div><h3 className="bbd-about__h">Your name</h3>
          <p className="t-body" style={{ margin: "6px 0 0" }}>Members see your name and results only. Journals, goals and Focus history never appear. Hide your name any time with “Hide my name from boards”.</p></div>
        </section>
        {visOpen && (
          <div className="cr-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) setVisOpen(false); }} onKeyDown={(e) => { if (e.key === "Escape") setVisOpen(false); }}>
            <div role="dialog" aria-modal="true" aria-labelledby="bbd-vis-h" className="cr-dialog">
              <div className="row-between" style={{ alignItems: "flex-start" }}>
                <h2 className="t-h2" id="bbd-vis-h" style={{ margin: 0 }}>Show me on the boards?</h2>
                <button type="button" className="bd-btn bd-x" onClick={() => setVisOpen(false)} aria-label="Close">&times;</button>
              </div>
              <div role="radiogroup" aria-labelledby="bbd-vis-h" className="bbd-radios">
                <button type="button" role="radio" aria-checked={!tmpHide} autoFocus className={"bbd-radio" + (!tmpHide ? " bbd-radio--on" : "")} onClick={() => setTmpHide(false)}>
                  <b>Show me</b><span className="text-muted t-body-sm">Your member name and results appear on the boards.</span>
                </button>
                <button type="button" role="radio" aria-checked={tmpHide} className={"bbd-radio" + (tmpHide ? " bbd-radio--on" : "")} onClick={() => setTmpHide(true)}>
                  <b>Hide me</b><span className="text-muted t-body-sm">You are left out of every ranking. Nobody sees your name or results here.</span>
                </button>
              </div>
              <ul className="t-body-sm text-muted" style={{ margin: 0, paddingLeft: 18 }}>
                <li>Hiding does not pause anything. You still earn Buddy XP, deskbits and records.</li>
                <li>Your own records stay yours. You can still see them.</li>
                <li>You can change this whenever you like.</li>
              </ul>
              <div className="row-between" style={{ justifyContent: "flex-end", gap: 10 }}>
                <button type="button" className="bd-btn" onClick={() => setVisOpen(false)}>Cancel</button>
                <button
                  type="button"
                  className="bd-btn bd-btn--primary"
                  disabled={saving}
                  onClick={async () => {
                    if (board && tmpHide !== board.hidden) setVisFailed(!(await setVisible(board.hidden)));
                    setVisOpen(false);
                  }}
                >
                  Save
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

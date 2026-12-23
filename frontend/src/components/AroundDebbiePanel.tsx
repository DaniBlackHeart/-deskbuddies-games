import { useState } from "react";
import { Link } from "react-router-dom";
import PixelIcon, { type PixelIconName } from "./PixelIcon";
import { useAuth } from "../contexts/AuthContext";
import { FEED_KINDS, REACTIONS, useHomeFeed, type FeedRow, type ReactionKey } from "../lib/useHomeFeed";

// Around Debbie (Debbie Home design): a short feed of small wins from other members, with a
// "Showing" filter, Show newer / Show older, and four fixed reactions. Members only, generic
// lines only (a length of time, a game, a Keepsake), never goals, journals or rewards.
// Your own lines show how many reactions they got and can't be reacted to.

function ago(iso: string): string {
  const mins = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} hr ago`;
  const days = Math.round(hrs / 24);
  return days <= 1 ? "Yesterday" : `${days} days ago`;
}

const ICON: Record<ReactionKey, PixelIconName> = {
  cheer: "react-cheer",
  metoo: "react-metoo",
  cozy: "react-cozy",
  proud: "react-proud",
};

function Initial({ row }: { row: FeedRow }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="af-avatar" aria-hidden="true">
      {row.avatar_url && !failed ? (
        <img src={row.avatar_url} alt="" width={36} height={36} referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      ) : (
        (row.who[0] ?? "?").toUpperCase()
      )}
    </span>
  );
}

function Line({ row, open, onToggle, onReact }: { row: FeedRow; open: boolean; onToggle: () => void; onReact: (r: ReactionKey, on: boolean) => void }) {
  const { profile } = useAuth();
  const total = REACTIONS.reduce((n, r) => n + (row.counts[r.key] ?? 0), 0);
  const who = row.mine ? "You" : row.who;
  const reacted = REACTIONS.filter((r) => (row.counts[r.key] ?? 0) > 0);
  return (
    <li className="af-line">
      <Initial row={row} />
      <span className="af-line__text">
        <span className="t-body-sm">
          {row.mine || !row.user_id ? <b>{who}</b> : <Link to={row.user_id === profile?.id ? "/profile" : `/members/${row.user_id}`} className="af-who"><b>{who}</b></Link>} {row.text}
        </span>
        <span className="af-line__meta">
          <span className="t-caption text-muted">{ago(row.at)}</span>
          {row.mine && row.earned && (
            <span
              className="af-earn t-caption"
              role="img"
              aria-label={`Earned ${row.earned.xp} XP and ${row.earned.deskbits} deskbits. Only you see this.`}
              title="Only you see what you earned"
            >
              {row.earned.xp > 0 && (
                <span className="af-earn__item">
                  <PixelIcon name="buddy-xp" size={16} />+{row.earned.xp}
                </span>
              )}
              {row.earned.deskbits > 0 && (
                <span className="af-earn__item">
                  <PixelIcon name="deskbits" size={16} />+{row.earned.deskbits}
                </span>
              )}
            </span>
          )}
        </span>
      </span>
      {row.mine ? (
        <span className="af-count t-caption text-muted">
          {total} {total === 1 ? "reaction" : "reactions"}
        </span>
      ) : (
        <div className="af-react">
          <div className="af-react__row">
            {reacted.map((r) => {
              const on = row.mine_reactions.includes(r.key);
              return (
                <button
                  key={r.key}
                  type="button"
                  className={"af-chip" + (on ? " af-chip--on" : "")}
                  aria-pressed={on}
                  aria-label={`${on ? "Remove your" : "Add"} ${r.label} reaction, ${row.counts[r.key]} so far`}
                  title={r.label}
                  onClick={() => onReact(r.key, !on)}
                >
                  <PixelIcon name={ICON[r.key]} size={16} /> <span>{row.counts[r.key]}</span>
                </button>
              );
            })}
            <button
              type="button"
              className={"af-chip af-chip--add" + (open ? " af-chip--on" : "")}
              aria-expanded={open}
              aria-label={`${open ? "Close the reaction picker for" : "Add a reaction to"} ${row.who}'s line`}
              onClick={onToggle}
            >
              <PixelIcon name="react-add" size={16} />
            </button>
          </div>
          {open && (
            <div role="group" aria-label="Pick a reaction" className="af-picker">
              {REACTIONS.map((r) => {
                const on = row.mine_reactions.includes(r.key);
                return (
                  <button
                    key={r.key}
                    type="button"
                    className={"af-opt" + (on ? " af-opt--on" : "")}
                    aria-pressed={on}
                    aria-label={`${on ? "Remove your" : "React with"} ${r.label}`}
                    onClick={() => onReact(r.key, !on)}
                  >
                    <PixelIcon name={ICON[r.key]} size={16} />
                    <span>{r.label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </li>
  );
}

export default function AroundDebbiePanel({ className }: { className?: string }) {
  const { kind, setKind, page, setPage, data, error, reactError, react } = useHomeFeed();
  const [filterOpen, setFilterOpen] = useState(false);
  const [picker, setPicker] = useState<string | null>(null);
  const label = FEED_KINDS.find((k) => k.key === kind)?.label ?? "All";
  const total = data?.total ?? 0;
  const size = data?.page_size ?? 10;
  const from = total === 0 ? 0 : page * size + 1;
  const to = Math.min(total, page * size + size);

  return (
    <section className={"db-panel" + (className ? " " + className : "")} aria-labelledby="happening">
      <div className="row-between" style={{ alignItems: "flex-start", gap: "8px 12px", flexWrap: "wrap" }}>
        <div>
          <h2 id="happening" className="t-h2" style={{ margin: 0 }}>
            Around Debbie
          </h2>
          <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>
            Little wins from fellow members.
          </p>
        </div>
        <div className="af-filter">
          <span className="t-body-sm text-muted">Showing</span>
          <button
            type="button"
            className="af-chip"
            aria-expanded={filterOpen}
            aria-haspopup="true"
            aria-label={`Showing: ${label}. Change what is shown`}
            onClick={() => setFilterOpen((o) => !o)}
          >
            {label} ▾
          </button>
          {filterOpen && (
            <div role="group" aria-label="Show" className="af-menu">
              {FEED_KINDS.map((k) => (
                <button
                  key={k.key}
                  type="button"
                  className={"md-seg" + (kind === k.key ? " md-seg--on" : "")}
                  aria-pressed={kind === k.key}
                  onClick={() => {
                    setKind(k.key);
                    setFilterOpen(false);
                    setPicker(null);
                  }}
                >
                  {k.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {error && (
        <p className="t-body-sm" role="alert" style={{ margin: "12px 0 0" }}>
          Couldn't load Around Debbie right now. It'll try again in a minute.
        </p>
      )}
      {!error && data === null && <p className="t-body-sm text-muted" style={{ margin: "12px 0 0" }}>Looking around…</p>}
      {!error && data && data.rows.length === 0 && (
        <p className="t-body-sm text-muted" style={{ margin: "12px 0 0" }}>
          Nothing here yet today. It fills up as people finish things.
        </p>
      )}
      {data && data.rows.length > 0 && (
        <>
          <ul className="af-list" aria-label="Recent little wins">
            {data.rows.map((r) => (
              <Line
                key={r.key}
                row={r}
                open={picker === r.key}
                onToggle={() => setPicker((p) => (p === r.key ? null : r.key))}
                onReact={(rx, on) => {
                  setPicker(null);
                  void react(r, rx, on);
                }}
              />
            ))}
          </ul>
          <div className="row-between af-pager">
            <button type="button" className="btn btn-secondary" disabled={page === 0} onClick={() => { setPicker(null); setPage(page - 1); }}>
              Show newer
            </button>
            <span className="t-caption text-muted" aria-live="polite">
              Showing {from} to {to} of {total}
            </span>
            <button type="button" className="btn btn-secondary" disabled={to >= total} onClick={() => { setPicker(null); setPage(page + 1); }}>
              Show older
            </button>
          </div>
        </>
      )}
      {reactError && (
        <p className="t-body-sm" role="alert" style={{ margin: "8px 0 0" }}>
          {reactError}
        </p>
      )}
      <p className="t-caption text-muted" style={{ margin: "12px 0 0" }}>
        Members only. Lines show only what someone finishes or reaches, never goals or journals. You can turn yours off in Settings with “Show me in Who’s around”.
      </p>
    </section>
  );
}

import ReportPlayerButton, { type ReportGame } from "./ReportPlayerButton";

// The room rail shared by the party games (canvas "Room rail"): a Players panel with one row per player and a short status,
// "Report a player" as a small link in the panel head, and an optional Watching list. Games that have the table pot and room
// chat built pass them in as children (rendered under the Players panel); the other games don't draw them yet.

export type RailPlayer = { id: string; name: string; avatar: string | null; status: string; tone?: "ready" | "turn" | "win" | "muted"; removable?: boolean; members?: RailMember[] };
/** Team games: the people on a team row, listed under it so each can be removed. */
export type RailMember = { id: string; name: string };

export function Face({ name, avatar, size = 28 }: { name: string; avatar: string | null; size?: number }) {
  return avatar ? (
    <img className="ur-face" src={avatar} alt="" width={size} height={size} referrerPolicy="no-referrer" />
  ) : (
    <span className="ur-face ur-face--initial" style={{ width: size, height: size }} aria-hidden="true">{(name.trim()[0] ?? "?").toUpperCase()}</span>
  );
}

function RemoveButton({ name, onClick }: { name: string; onClick: () => void }) {
  return (
    <button type="button" className="btn btn-ghost btn-sm" onClick={onClick} aria-label={`Remove ${name}`}>
      Remove
    </button>
  );
}

export type RailWatcher = { id: string; name: string; avatar: string | null };

export default function GameRail({
  game,
  players,
  sessionId,
  canReport,
  watchers,
  onRemove,
  children,
}: {
  game: ReportGame;
  players: RailPlayer[];
  sessionId?: string;
  canReport: boolean;
  watchers?: RailWatcher[];
  /** Shown on rows marked removable. The server decides who may really do it. */
  onRemove?: (id: string, name: string) => void;
  children?: React.ReactNode;
}) {
  return (
    <aside className="ur-rail" aria-label="Room">
      <section className="ur-panel" aria-labelledby="ur-players-h">
        <div className="ur-panel__head">
          <h2 className="ur-panel__title" id="ur-players-h">Players · {players.length}</h2>
          {canReport && sessionId && <ReportPlayerButton game={game} sessionId={sessionId} />}
        </div>
        {players.length === 0 && <p className="text-muted t-body-sm" style={{ margin: 0 }}>No scores yet.</p>}
        {/* A long list scrolls inside the card (about four rows show), so the rail stays short. It takes keyboard focus only when it can scroll. */}
        <ul className="ur-list ur-scroll" {...(players.length > 4 ? { tabIndex: 0, "aria-label": `Players, ${players.length}, scrollable` } : {})}>
          {players.map((p) => (
            <li key={p.id}>
              <div className="ur-row">
                <Face name={p.name} avatar={p.avatar} />
                <span className="ur-row__name">{p.name}</span>
                <span className={`ur-pill ur-pill--${p.tone ?? "muted"}`}>{p.status}</span>
                {p.removable && onRemove && <RemoveButton name={p.name} onClick={() => onRemove(p.id, p.name)} />}
              </div>
              {onRemove && p.members && p.members.length > 0 && (
                <ul className="ur-watch__list">
                  {p.members.map((m) => (
                    <li key={m.id} className="ur-watch__item">
                      {m.name}
                      <RemoveButton name={m.name} onClick={() => onRemove(m.id, m.name)} />
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
        {watchers && (
          <div className="ur-watch">
            <h3 className="ur-watch__title">Watching · {watchers.length}</h3>
            {watchers.length === 0 ? (
              <p className="text-muted t-body-sm" style={{ margin: 0 }}>Nobody is watching right now.</p>
            ) : (
              <ul className="ur-watch__list" {...(watchers.length > 5 ? { tabIndex: 0, "aria-label": `Watching, ${watchers.length}, scrollable` } : {})}>
                {watchers.map((w) => (
                  <li key={w.id} className="ur-watch__item"><Face name={w.name} avatar={w.avatar} size={20} />{w.name}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>
      {children}
    </aside>
  );
}

import ReportPlayerButton, { type ReportGame } from "./ReportPlayerButton";

// The Players panel of the room rail, shared by the party games (canvas "Room rail"): one row per player with a short status, and
// "Report a player" as a small link in the panel head. Pot, predictions, room chat and the Watching list
// are not built (they need server tables), so they are not drawn here.

export type RailPlayer = { id: string; name: string; avatar: string | null; status: string; tone?: "ready" | "turn" | "win" | "muted" };

export function Face({ name, avatar, size = 28 }: { name: string; avatar: string | null; size?: number }) {
  return avatar ? (
    <img className="ur-face" src={avatar} alt="" width={size} height={size} referrerPolicy="no-referrer" />
  ) : (
    <span className="ur-face ur-face--initial" style={{ width: size, height: size }} aria-hidden="true">{(name.trim()[0] ?? "?").toUpperCase()}</span>
  );
}

export default function GameRail({ game, players, sessionId, canReport }: { game: ReportGame; players: RailPlayer[]; sessionId?: string; canReport: boolean }) {
  return (
    <aside className="ur-rail" aria-label="Room">
      <section className="ur-panel" aria-labelledby="ur-players-h">
        <div className="ur-panel__head">
          <h2 className="ur-panel__title" id="ur-players-h">Players · {players.length}</h2>
          {canReport && sessionId && <ReportPlayerButton game={game} sessionId={sessionId} />}
        </div>
        {players.length === 0 && <p className="text-muted t-body-sm" style={{ margin: 0 }}>No scores yet.</p>}
        <ul className="ur-list">
          {players.map((p) => (
            <li key={p.id} className="ur-row">
              <Face name={p.name} avatar={p.avatar} />
              <span className="ur-row__name">{p.name}</span>
              <span className={`ur-pill ur-pill--${p.tone ?? "muted"}`}>{p.status}</span>
            </li>
          ))}
        </ul>
      </section>
    </aside>
  );
}

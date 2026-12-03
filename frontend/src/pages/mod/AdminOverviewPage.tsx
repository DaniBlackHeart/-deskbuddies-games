import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { invokeFunction } from "../../lib/supabaseClient";
import { describeLog, whenManila, type LogRow } from "../../lib/adminLog";

// Admin Overview (design: Debbie | Admin and back-end views, Shell, Overview). Queue tiles, the last five admin actions in a table,
// the earning and shop switches (read-only), and a note on what admins cannot see. The route is Admin-only and every function checks again.
// Only tiles for queues that exist are shown; Reported posts, Duplicate-claim flags and Community health tiles join when those are built.

type Switches = { earning_enabled: boolean; shop_enabled: boolean };

function Tile({ title, count, line, to, link }: { title: string; count: number | null; line: string; to: string; link: string }) {
  return (
    <div className="card adm-tile">
      <span className="adm-tile__title">{title}</span>
      <div className="adm-tile__count" aria-label={count === null ? "Counting" : `${count}`}>{count === null ? "…" : count}</div>
      <div className="t-body-sm text-muted">{count === null ? "Counting…" : line}</div>
      <Link to={to} className="adm-tile__link">
        {link}
        <svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square" aria-hidden="true" style={{ flex: "none", display: "block" }}>
          <path d="M3 9h12M10 4l5 5-5 5" />
        </svg>
      </Link>
    </div>
  );
}

function Panel({ id, title, action, children }: { id: string; title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="card stack" style={{ gap: 12 }}>
      <div className="row-between" style={{ gap: 12 }}>
        <h2 id={id} className="t-h2" style={{ margin: 0 }}>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export default function AdminOverviewPage() {
  const [openReports, setOpenReports] = useState<number | null>(null);
  const [newNotes, setNewNotes] = useState<number | null>(null);
  const [newGameReports, setNewGameReports] = useState<number | null>(null);
  const [log, setLog] = useState<LogRow[] | null>(null);
  const [sw, setSw] = useState<Switches | null>(null);

  useEffect(() => {
    void invokeFunction<{ open_reports: number; new_notes?: number; new_game_reports?: number }>("staff-queue", { action: "summary" }).then(({ data }) => {
      setOpenReports(data ? data.open_reports : null);
      setNewNotes(data ? (data.new_notes ?? 0) : null);
      setNewGameReports(data ? (data.new_game_reports ?? 0) : null);
    });
    void invokeFunction<{ rows: LogRow[] }>("admin-money", { action: "log", limit: 5 }).then(({ data }) => setLog(data ? data.rows : null));
    void invokeFunction<{ settings: Switches }>("admin-economy", { action: "get" }).then(({ data }) => setSw(data ? data.settings : null));
  }, []);

  return (
    <div className="stack" style={{ gap: 22 }}>
      <div>
        <p className="t-body-sm text-muted" style={{ margin: 0, fontWeight: 700, letterSpacing: "0.04em" }}>ADMIN</p>
        <h1 style={{ margin: "2px 0 0" }}>Overview</h1>
        <p className="text-muted" style={{ margin: "4px 0 0" }}>What is waiting for an Admin, and what changed lately.</p>
      </div>

      <section aria-labelledby="ov-wait" className="stack" style={{ gap: 12 }}>
        <h2 id="ov-wait" className="t-h2" style={{ margin: 0 }}>Waiting for an Admin</h2>
        <div className="adm-tiles">
          <Tile title="A Note for Debbie" count={newNotes} line={newNotes === 1 ? "new note nobody has opened" : "new notes nobody has opened"} to="/admin/notes" link="Open inbox" />
          <Tile title="Desk Sticky reports" count={openReports} line="waiting for a decision" to="/admin/reports" link="Open queue" />
          <Tile title="Game reports" count={newGameReports} line={newGameReports === 1 ? "new report nobody has opened" : "new reports nobody has opened"} to="/admin/game-reports" link="Open queue" />
        </div>
      </section>

      <div className="adm-ov">
        <Panel id="ov-recent" title="Recent admin actions">
          {log === null ? (
            <p className="text-muted" style={{ margin: 0 }}>Loading…</p>
          ) : log.length === 0 ? (
            <p className="text-muted" style={{ margin: 0 }}>No actions yet.</p>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table className="adm-table">
                <thead>
                  <tr><th scope="col">WHEN</th><th scope="col">WHO</th><th scope="col">WHAT</th><th scope="col">REASON GIVEN</th></tr>
                </thead>
                <tbody>
                  {log.map((l, i) => (
                    <tr key={i}>
                      <td className="text-muted" style={{ whiteSpace: "nowrap" }}>{whenManila(l.at)}</td>
                      <td style={{ whiteSpace: "nowrap" }}>{l.actor ?? "An admin"}</td>
                      <td>{describeLog(l)}</td>
                      <td>{l.reason ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="t-body-sm text-muted" style={{ margin: 0 }}>
            The last five actions. Every action by every Admin is kept in the Admin log: who, when, what and why. Nothing here can be edited or deleted.{" "}
            <Link to="/admin/log">Open the log</Link>
          </p>
        </Panel>

        <div className="stack" style={{ gap: 16 }}>
          <Panel id="ov-sw" title="Switches">
            {sw === null ? (
              <p className="text-muted" style={{ margin: 0 }}>Loading…</p>
            ) : (
              <div>
                <div className="adm-switch"><span>Earning</span><span className={sw.earning_enabled ? "badge" : "badge badge-neutral"}>{sw.earning_enabled ? "On" : "Off"}</span></div>
                <div className="adm-switch"><span>Desk Finds purchases</span><span className={sw.shop_enabled ? "badge" : "badge badge-neutral"}>{sw.shop_enabled ? "On" : "Off"}</span></div>
              </div>
            )}
            <p className="t-body-sm text-muted" style={{ margin: 0 }}>
              Shown here for reference. Switching either on or off is an Admin action with a reason, in <Link to="/admin/economy">Economy settings</Link>.
            </p>
          </Panel>

          <section aria-labelledby="ov-priv" className="card stack" style={{ gap: 10, background: "var(--color-bg-alt)" }}>
            <div className="row" style={{ gap: 10, alignItems: "center" }}>
              <svg width="20" height="20" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square" aria-hidden="true" style={{ flex: "none", display: "block" }}>
                <path d="M2 9s2.5-5 7-5 7 5 7 5-2.5 5-7 5-7-5-7-5z" />
                <circle cx="9" cy="9" r="2" />
                <path d="M3 15L15 3" />
              </svg>
              <h2 id="ov-priv" className="t-h2" style={{ margin: 0 }}>Not visible to admins</h2>
            </div>
            <p style={{ margin: 0 }}>
              Admin cannot see private goals, journals, reading and habit logs, private photos, Buddybook photos, or payment details. Those are never loaded by an admin function, so there is nothing to hide with a setting.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}

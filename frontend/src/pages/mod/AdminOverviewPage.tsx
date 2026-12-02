import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import PixelIcon from "../../components/PixelIcon";
import { useAuth } from "../../contexts/AuthContext";
import { invokeFunction } from "../../lib/supabaseClient";
import { describeLog, whenManila, type LogRow } from "../../lib/adminLog";

// Admin Overview (design: Shell, Overview). What is waiting, the last five actions, and the earning/shop switches read-only.
// Only the tiles for things that exist are shown. Recent actions and switches are Admin-only: Mods have no access to money or settings.

type Switches = { earning_enabled: boolean; shop_enabled: boolean };

export default function AdminOverviewPage() {
  const { profile } = useAuth();
  const isAdmin = !!profile?.is_admin;
  const [openReports, setOpenReports] = useState<number | null>(null);
  const [newNotes, setNewNotes] = useState<number | null>(null);
  const [newGameReports, setNewGameReports] = useState<number | null>(null);
  const [log, setLog] = useState<LogRow[] | null>(null);
  const [sw, setSw] = useState<Switches | null>(null);

  useEffect(() => {
    document.title = "Admin · DeskBuddies";
    void invokeFunction<{ open_reports: number; new_notes?: number; new_game_reports?: number }>("staff-queue", { action: "summary" }).then(({ data }) => {
      setOpenReports(data ? data.open_reports : null);
      setNewNotes(data ? (data.new_notes ?? 0) : null);
      setNewGameReports(data ? (data.new_game_reports ?? 0) : null);
    });
    if (isAdmin) {
      void invokeFunction<{ rows: LogRow[] }>("admin-money", { action: "log", limit: 5 }).then(({ data }) => setLog(data ? data.rows : null));
      void invokeFunction<{ settings: Switches }>("admin-economy", { action: "get" }).then(({ data }) => setSw(data ? data.settings : null));
    }
  }, [isAdmin]);

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div>
        <h1 style={{ margin: 0 }}>Overview</h1>
        <p className="text-muted" style={{ margin: "4px 0 0" }}>What is waiting for a Mod, and what changed lately.</p>
      </div>

      <section aria-labelledby="ov-wait" className="stack" style={{ gap: 12 }}>
        <h2 id="ov-wait" className="t-h2" style={{ margin: 0 }}>Waiting for a Mod</h2>
        <div className="card row-between" style={{ flexWrap: "wrap", gap: 8 }}>
          <div className="row" style={{ gap: 10, alignItems: "center" }}>
            <PixelIcon name="my-desk" size={32} />
            <div>
              <b>Desk Sticky reports</b>
              <div className="t-body-sm text-muted">{openReports === null ? "Counting…" : openReports === 0 ? "Nothing waiting" : `${openReports} waiting for a decision`}</div>
            </div>
          </div>
          <Link to="/admin/reports" className="btn btn-secondary btn-sm">Open queue</Link>
        </div>
        <div className="card row-between" style={{ flexWrap: "wrap", gap: 8 }}>
          <div className="row" style={{ gap: 10, alignItems: "center" }}>
            <PixelIcon name="reality-break" size={32} />
            <div>
              <b>Game reports</b>
              <div className="t-body-sm text-muted">{newGameReports === null ? "Counting…" : newGameReports === 0 ? "Nothing waiting" : `${newGameReports} new ${newGameReports === 1 ? "report" : "reports"} nobody has opened`}</div>
            </div>
          </div>
          <Link to="/admin/game-reports" className="btn btn-secondary btn-sm">Open queue</Link>
        </div>
        <div className="card row-between" style={{ flexWrap: "wrap", gap: 8 }}>
          <div className="row" style={{ gap: 10, alignItems: "center" }}>
            <PixelIcon name="note-for-debbie" size={32} />
            <div>
              <b>A Note for Debbie</b>
              <div className="t-body-sm text-muted">{newNotes === null ? "Counting…" : newNotes === 0 ? "No new notes" : `${newNotes} new ${newNotes === 1 ? "note" : "notes"} nobody has opened`}</div>
            </div>
          </div>
          <Link to="/admin/notes" className="btn btn-secondary btn-sm">Open inbox</Link>
        </div>
        <p className="t-body-sm text-muted" style={{ margin: 0 }}>Other queues (reported posts, community health) will appear here when they are built.</p>
      </section>

      {isAdmin && (
        <>
          <section aria-labelledby="ov-recent" className="card stack" style={{ gap: 10 }}>
            <div className="row-between">
              <h2 id="ov-recent" className="t-h2" style={{ margin: 0 }}>Recent admin actions</h2>
              <Link to="/admin/log" className="btn btn-secondary btn-sm">Open the log</Link>
            </div>
            {log === null ? (
              <p className="text-muted" style={{ margin: 0 }}>Loading…</p>
            ) : log.length === 0 ? (
              <p className="text-muted" style={{ margin: 0 }}>No actions yet.</p>
            ) : (
              <ul style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 6 }}>
                {log.map((l, i) => (
                  <li key={i} className="t-body-sm">
                    {whenManila(l.at)} · <b>{l.actor ?? "A staff member"}</b> · {describeLog(l)}{l.reason ? ` — ${l.reason}` : ""}
                  </li>
                ))}
              </ul>
            )}
            <p className="t-body-sm text-muted" style={{ margin: 0 }}>Every action is kept in the Admin log: who, when, what and why. Nothing there can be edited or deleted.</p>
          </section>

          <section aria-labelledby="ov-sw" className="card stack" style={{ gap: 8 }}>
            <div className="row-between">
              <h2 id="ov-sw" className="t-h2" style={{ margin: 0 }}>Switches</h2>
              <Link to="/admin/economy" className="btn btn-secondary btn-sm">Change in Economy settings</Link>
            </div>
            {sw === null ? (
              <p className="text-muted" style={{ margin: 0 }}>Loading…</p>
            ) : (
              <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 6 }}>
                <li>Earning: <span className={sw.earning_enabled ? "badge" : "badge badge-neutral"}>{sw.earning_enabled ? "On" : "Off"}</span></li>
                <li>Desk Finds purchases: <span className={sw.shop_enabled ? "badge" : "badge badge-neutral"}>{sw.shop_enabled ? "On" : "Off"}</span></li>
              </ul>
            )}
          </section>
        </>
      )}

      <section className="card stack" style={{ gap: 6 }} aria-labelledby="ov-priv">
        <h2 id="ov-priv" className="t-h2" style={{ margin: 0 }}>Not visible to admins</h2>
        <p style={{ margin: 0 }}>
          Admins can’t see private goals, journals, reading and habit logs, private photos, Buddybook photos or payment details. Those are never loaded by an admin function, so there is nothing to hide with a setting.
        </p>
      </section>
    </div>
  );
}

import { NavLink, Outlet, Link } from "react-router-dom";
import AppHeader from "../../components/AppHeader";
import PixelIcon, { type PixelIconName } from "../../components/PixelIcon";
import { useAuth } from "../../contexts/AuthContext";

// The Admin area frame, from the design "Debbie | Admin and back-end views" (Shell). Left menu, plainer than the member screens.
// Menu entries use the locked Debbie icons where one exists; entries with no icon are words only. Every entry keeps its label.
// The menu only reflects the role: the server checks it again on every action. Mods see only what they may use.
// Role-limited entries are left out, not greyed: Mods have no access to the ledger or settings (Dani, 2 Dec).

type Entry = { to: string; label: string; icon?: PixelIconName; adminOnly?: boolean; end?: boolean };
type Group = { title: string; entries: Entry[] };

const GROUPS: Group[] = [
  { title: "Admin", entries: [{ to: "/admin", label: "Overview", icon: "home", end: true }, { to: "/admin/members", label: "Members", adminOnly: true }] },
  { title: "Content and config", entries: [{ to: "/admin/economy", label: "Economy settings", icon: "desk-finds", adminOnly: true }, { to: "/admin/side-quests", label: "Side Quests config", adminOnly: true }, { to: "/admin/support", label: "Support checks", adminOnly: true }] },
  { title: "Moderation", entries: [{ to: "/admin/reports", label: "Desk Stickies reports", icon: "my-desk" }, { to: "/admin/game-reports", label: "Game reports", icon: "reality-break" }, { to: "/admin/notes", label: "A Note for Debbie", icon: "note-for-debbie" }] },
  { title: "Records", entries: [{ to: "/admin/log", label: "Admin log", adminOnly: true }] },
];

export default function AdminShell() {
  const { profile } = useAuth();
  const isAdmin = !!profile?.is_admin;

  return (
    <div className="app-shell">
      <AppHeader />
      <div className="container adm-layout">
        <aside className="adm-side">
          <p className="adm-side__title">Debbie Admin area</p>
          <p className="t-body-sm text-muted" style={{ margin: "0 0 var(--space-3)" }}>
            <span className="badge">{isAdmin ? "Admin" : "Mod"}</span> {profile?.username ?? ""}
          </p>
          <nav aria-label="Admin">
            {GROUPS.map((g) => {
              const entries = g.entries.filter((e) => isAdmin || !e.adminOnly);
              if (entries.length === 0) return null;
              return (
                <div key={g.title} className="adm-group">
                  <p className="adm-group__title">{g.title}</p>
                  <ul>
                    {entries.map((e) => (
                      <li key={e.to}>
                        <NavLink to={e.to} end={e.end} className={({ isActive }) => `adm-link${isActive ? " adm-link--current" : ""}`}>
                          <span className="adm-link__icon" aria-hidden="true">{e.icon ? <PixelIcon name={e.icon} size={16} /> : null}</span>
                          <span>{e.label}</span>
                        </NavLink>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
            <div className="adm-group">
              <p className="adm-group__title">Elsewhere</p>
              <ul>
                <li><Link to="/mod" className="adm-link"><span className="adm-link__icon" aria-hidden="true" /><span>Game Night tools</span></Link></li>
                <li><Link to="/" className="adm-link"><span className="adm-link__icon" aria-hidden="true"><PixelIcon name="home" size={16} /></span><span>Back to Debbie</span></Link></li>
              </ul>
            </div>
          </nav>
        </aside>
        <main className="adm-main" id="admin-main">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

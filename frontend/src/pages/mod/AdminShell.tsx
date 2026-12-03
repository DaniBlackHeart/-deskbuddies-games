import { useEffect, useState } from "react";
import { NavLink, Outlet, Link } from "react-router-dom";
import PixelIcon, { type PixelIconName } from "../../components/PixelIcon";
import { useAuth } from "../../contexts/AuthContext";

// The Admin area frame, from the design "Debbie | Admin and back-end views" (Shell). Left menu, plainer than the member screens.
// Menu entries use the locked Debbie icons where one exists; entries with no icon are words only. Every entry keeps its label.
// The menu only reflects the role: the server checks it again on every action. Entries a non-admin may not use are left out, not greyed.
// Frame per the canvas (Shell): own plain top bar with the "Admin area" tag, role chip, name and Sign out; full-height left menu.

type Entry = { to: string; label: string; icon?: PixelIconName; adminOnly?: boolean; end?: boolean };
type Group = { title: string; entries: Entry[] };

const GROUPS: Group[] = [
  { title: "Admin", entries: [{ to: "/admin", label: "Overview", icon: "home", end: true }, { to: "/admin/members", label: "Members", adminOnly: true }] },
  { title: "Content and config", entries: [{ to: "/admin/economy", label: "Economy settings", icon: "desk-finds", adminOnly: true }, { to: "/admin/side-quests", label: "Side Quests config", adminOnly: true }, { to: "/admin/support", label: "Support checks", adminOnly: true }] },
  { title: "Moderation", entries: [{ to: "/admin/reports", label: "Desk Stickies reports", icon: "my-desk" }, { to: "/admin/game-reports", label: "Game reports", icon: "reality-break" }, { to: "/admin/notes", label: "A Note for Debbie", icon: "note-for-debbie" }] },
  { title: "Records", entries: [{ to: "/admin/log", label: "Admin log", adminOnly: true }] },
];

export default function AdminShell() {
  const { profile, signOut, verifiedAt } = useAuth();
  const isAdmin = !!profile?.is_admin;
  const name = profile?.username ?? "";
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(t);
  }, []);
  const mins = verifiedAt ? Math.max(0, Math.floor((now - verifiedAt) / 60000)) : null;

  return (
    <div className="app-shell adm-frame">
      <a href="#admin-main" className="skip-link">Skip to content</a>
      <header className="adm-top">
        <div className="adm-top__left">
          <Link to="/admin" className="adm-top__brand">Debbie</Link>
          <span className="adm-tag adm-tag--accent">Admin area</span>
        </div>
        <div className="adm-top__right">
          <span className="adm-top__role text-muted">
            <svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square" aria-hidden="true"><path d="M9 2l6 2.5v4.5c0 3.5-2.5 5.5-6 7-3.5-1.5-6-3.5-6-7V4.5z" /></svg>
            {mins === null ? "Role confirmed" : mins < 1 ? "Role confirmed just now" : `Role confirmed ${mins} ${mins === 1 ? "minute" : "minutes"} ago`}
          </span>
          <span className="adm-tag adm-tag--ok">{isAdmin ? "Admin role" : "Staff role"}</span>
          <span className="adm-top__who"><span className="adm-top__avatar" aria-hidden="true">{(name[0] ?? "A").toUpperCase()}</span>{name}</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void signOut()}>Sign out</button>
        </div>
      </header>
      <div className="adm-body">
        <nav aria-label="Admin" className="adm-side">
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
        <main className="adm-main" id="admin-main">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

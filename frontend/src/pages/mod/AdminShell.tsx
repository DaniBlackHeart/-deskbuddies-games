import { NavLink, Outlet, Link } from "react-router-dom";
import AppHeader from "../../components/AppHeader";
import PixelIcon, { type PixelIconName } from "../../components/PixelIcon";
import { useAuth } from "../../contexts/AuthContext";

// The Admin area frame, from the design "Debbie | Admin and back-end views" (Shell). Left menu, plainer than the member screens.
// Menu entries use the locked Debbie icons where one exists; entries with no icon are words only. Every entry keeps its label.
// The menu only reflects the role: the server checks it again on every action. Entries a non-admin may not use are left out, not greyed.
// Frame: the normal app header on top, then the same page width as the rest of the app with the left menu beside the content.

// "to" is left out for entries whose page is not built yet: they show as a quiet "Soon" row, not a link, so the menu matches the design without sending anyone to a dead page.
type Entry = { to?: string; label: string; icon?: PixelIconName; adminOnly?: boolean; end?: boolean; hint?: string };
type Group = { title: string; entries: Entry[] };

const GROUPS: Group[] = [
  { title: "Admin area", entries: [{ to: "/admin", label: "Overview", icon: "home", end: true }, { to: "/admin/members", label: "Members", adminOnly: true }] },
  {
    title: "Content and config",
    entries: [
      { to: "/admin/desk-finds", label: "Desk Finds catalog", icon: "desk-finds", adminOnly: true },
      { to: "/admin/avatar-parts", label: "Avatar parts", adminOnly: true },
      { to: "/admin/side-quests", label: "Side Quests", icon: "beyond-the-desk", adminOnly: true },
      { to: "/admin/milestones", label: "Milestones and Keepsakes", adminOnly: true },
      { to: "/admin/whats-new", label: "What\u2019s new posts", adminOnly: true },
      { to: "/admin/calendar-events", label: "Buddy Calendar events", icon: "buddy-calendar" },
      { to: "/admin/economy", label: "Economy settings", adminOnly: true },
    ],
  },
  {
    title: "Beta launch grants",
    entries: [
      { to: "/admin/grants", label: "Grants overview", adminOnly: true },
      { to: "/admin/founding-members", label: "Founding Member places", adminOnly: true },
      { to: "/admin/trophies", label: "Trophies", adminOnly: true },
      { to: "/admin/noctaly", label: "Noctaly conversion", adminOnly: true },
      { to: "/admin/support", label: "Supporters", icon: "keep-the-desk-lit", adminOnly: true },
    ],
  },
  { title: "Rewards and corrections", entries: [{ to: "/admin/rewards", label: "Reward ledger", adminOnly: true }, { label: "Grants and reversals", hint: "On the Reward ledger" }, { to: "/admin/claim-flags", label: "Duplicate-claim flags", adminOnly: true }] },
  {
    title: "Moderation",
    entries: [
      { label: "Reported posts", icon: "common-room" },
      { label: "Shared photos" },
      { to: "/admin/reports", label: "Desk Stickies", icon: "my-desk" },
      { to: "/admin/game-reports", label: "Game reports" },
      { to: "/admin/notes", label: "A Note for Debbie", icon: "note-for-debbie" },
    ],
  },
  { title: "Community health", entries: [{ label: "Incomplete onboarding" }, { label: "Inactive members" }] },
  { title: "Records", entries: [{ to: "/admin/log", label: "Admin log", adminOnly: true }] },
  { title: "Later", entries: [{ label: "The Thank-You Board", hint: "after funding rules" }] },
];

function Soon({ e }: { e: Entry }) {
  return (
    <span className="adm-link adm-link--soon" aria-disabled="true">
      <span className="adm-link__icon" aria-hidden="true">{e.icon ? <PixelIcon name={e.icon} size={16} /> : null}</span>
      <span className="adm-link__text">
        <span>{e.label}</span>
        <span className="adm-link__hint">{e.hint ?? "Not built yet"}</span>
      </span>
    </span>
  );
}

export default function AdminShell() {
  const { profile } = useAuth();
  const isAdmin = !!profile?.is_admin;

  return (
    <div className="app-shell">
      <AppHeader />
      <div className="container adm-layout">
        <nav aria-label="Admin" className="adm-side">
          {GROUPS.map((g) => {
            const entries = g.entries.filter((e) => isAdmin || !e.adminOnly);
            if (entries.length === 0) return null;
            return (
              <div key={g.title} className="adm-group">
                <p className="adm-group__title">{g.title}</p>
                <ul>
                  {entries.map((e) => (
                    <li key={e.label}>
                      {!e.to ? <Soon e={e} /> : <NavLink to={e.to} end={e.end} className={({ isActive }) => `adm-link${isActive ? " adm-link--current" : ""}`}>
                        <span className="adm-link__icon" aria-hidden="true">{e.icon ? <PixelIcon name={e.icon} size={16} /> : null}</span>
                        <span>{e.label}</span>
                      </NavLink>}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
          <div className="adm-group">
            <p className="adm-group__title">Elsewhere</p>
            <ul>
              {profile?.is_mod && <li><Link to="/mod" className="adm-link"><span className="adm-link__icon" aria-hidden="true" /><span className="adm-link__text"><span>Game Night tools</span><span className="adm-link__hint">existing MOD page</span></span></Link></li>}
              <li><Link to="/" className="adm-link"><span className="adm-link__icon" aria-hidden="true" /><span>Back to Debbie</span></Link></li>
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

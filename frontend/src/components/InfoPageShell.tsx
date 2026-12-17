import type { ReactNode } from "react";
import { Link, NavLink } from "react-router-dom";
import AppHeader from "./AppHeader";
import { useAuth } from "../contexts/AuthContext";

export type InfoTab = { to: string; label: string; end?: boolean };

// Shared frame for the About Debbie and Privacy and Terms pages, laid out like the "Debbie footer concept" boards:
// a title and italic lead (with an optional picture panel on the right), underlined page tabs, then the sections.
// Members get the normal Debbie header. Visitors who are not signed in get a small bar instead, because
// Privacy and Terms (and About) must be readable before sign-in.
export default function InfoPageShell({
  title,
  lead,
  tabs,
  tabsLabel,
  hero,
  children,
}: {
  title: string;
  lead: string;
  tabs: InfoTab[];
  tabsLabel: string;
  hero?: ReactNode;
  children: ReactNode;
}) {
  const { status } = useAuth();
  const member = status === "member";

  return (
    <div className="app-shell">
      {member ? (
        <AppHeader />
      ) : (
        <header className="info-bar">
          <div className="info-bar__row">
            <Link to={status === "signed_out" ? "/login" : "/"} className="app-brand" aria-label="Debbie">
              <img src="/debbie-mark.svg" alt="" width={32} height={32} className="app-brand__mark" />
              <span className="info-bar__name">Debbie</span>
            </Link>
            {status === "signed_out" && <Link to="/login" className="info-btn info-btn--fill info-btn--sm">Sign in</Link>}
          </div>
        </header>
      )}
      <main className="info-page" id="main">
        <div className="info-head">
          <div className="info-head__text">
            <h1 className="info-title">{title}</h1>
            <p className="info-lead">{lead}</p>
          </div>
          {hero && <div className="info-hero">{hero}</div>}
        </div>
        <nav className="info-tabs" aria-label={tabsLabel}>
          {tabs.map((t) => (
            <NavLink key={t.to} to={t.to} end={t.end} className={({ isActive }) => "info-tab" + (isActive ? " info-tab--on" : "")}>
              {t.label}
            </NavLink>
          ))}
        </nav>
        {children}
      </main>
    </div>
  );
}

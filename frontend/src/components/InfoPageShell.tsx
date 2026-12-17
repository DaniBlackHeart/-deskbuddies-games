import type { ReactNode } from "react";
import { Link, NavLink } from "react-router-dom";
import AppHeader from "./AppHeader";
import { useAuth } from "../contexts/AuthContext";

export type InfoTab = { to: string; label: string; end?: boolean };

// Shared frame for the About Debbie and Privacy and Terms pages. Members get the normal Debbie header.
// Visitors who are not signed in get a small bar instead, because Privacy and Terms (and About) must be readable before sign-in.
export default function InfoPageShell({
  title,
  lead,
  tabs,
  tabsLabel,
  children,
}: {
  title: string;
  lead: string;
  tabs: InfoTab[];
  tabsLabel: string;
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
          <div className="container info-bar__row">
            <Link to={status === "signed_out" ? "/login" : "/"} className="app-brand" aria-label="Debbie">
              <img src="/debbie-mark.svg" alt="" width={32} height={32} className="app-brand__mark" />
              <span className="info-bar__name">Debbie</span>
            </Link>
            {status === "signed_out" && <Link to="/login" className="btn btn-primary btn-sm">Sign in</Link>}
          </div>
        </header>
      )}
      <main className="container db-page info-page" id="main">
        <div className="info-head">
          <h1 className="t-display info-title">{title}</h1>
          <p className="t-body text-muted info-lead">{lead}</p>
        </div>
        <nav className="info-tabs" aria-label={tabsLabel}>
          <ul className="info-tabs__list">
            {tabs.map((t) => (
              <li key={t.to}>
                <NavLink to={t.to} end={t.end} className={({ isActive }) => "info-tab" + (isActive ? " info-tab--on" : "")}>
                  {t.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <div className="info-body">{children}</div>
      </main>
    </div>
  );
}

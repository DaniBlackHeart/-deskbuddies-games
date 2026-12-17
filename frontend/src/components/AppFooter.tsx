import { Link, useLocation } from "react-router-dom";
import { APP_VERSION } from "../lib/appInfo";

// The page footer: two links and one line, from the "Debbie footer concept" design.
// - About Debbie: About, Help and FAQ, Community Rules, Keep the Desk Lit (members only), the Discord link and credits.
// - Privacy and Terms: one page with two tabs.
// Everything else lives where it belongs (A Note for Debbie in the account menu, What's new on Notifications,
// accessibility and motion in Settings). Not shown on live game screens, which fill the whole window.
export default function AppFooter() {
  const { pathname } = useLocation();
  if (/\/play\//.test(pathname) || pathname.startsWith("/admin") || /^\/mod\/.*(host|spectate)/.test(pathname)) return null;

  return (
    <footer className="app-footer">
      <div className="container app-footer__row">
        <nav aria-label="About and legal">
          <ul className="app-footer__links">
            <li><Link to="/about">About Debbie</Link></li>
            <li><Link to="/privacy">Privacy and Terms</Link></li>
          </ul>
        </nav>
        <p className="app-footer__line">
          © DeskBuddies 2026 · Debbie is the DeskBuddies companion · {APP_VERSION}
        </p>
      </div>
    </footer>
  );
}

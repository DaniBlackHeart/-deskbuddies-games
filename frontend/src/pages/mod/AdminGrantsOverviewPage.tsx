import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { invokeFunction } from "../../lib/supabaseClient";
import { describeLog, whenManila, type LogRow } from "../../lib/adminLog";

// Beta launch grants (design: Debbie | Admin and back-end views, Beta launch grants). Admins only (the route and every function behind it check that).
// A hub: one card per thing to hand out or check around launch. A card links to its own page only when that page exists; the others say "Not built yet"
// instead of a dead button. The status words and "Still outstanding" lists are the design's own notes, not live data.
// Recent grant actions are real: the latest grant-type entries from the Admin log (deskbits given or undone, supporter claims, Founding Member places). Founding Member places,
// trophies and the Noctaly conversion have no actions to list because those pages are not built yet.

type Card = {
  title: string; status: string; ok: boolean; text: string; outstanding: string[]; who: string; to?: string;
};
const CARDS: Card[] = [
  { title: "Founding Member places", status: "Dates set", ok: true, text: "Counts claims against the cap, shows places left, and follows the four dated windows.",
    outstanding: ["How the 100 are picked from join dates: a list, or a role.", "Failed claims, rejoiners and exceptions."], who: "Admin only", to: "/admin/founding-members" },
  { title: "Beta Tester trophy", status: "Ready", ok: true, text: "Gives the Beta Tester trophy (or any other catalogue trophy) to a member or a Discord ID.",
    outstanding: ["Art is placeholder v0, fine for beta."], who: "Admin only", to: "/admin/trophies" },
  { title: "Noctaly conversion", status: "Credit not built", ok: false, text: "Dry run first: each member, band, proposed credit. Nothing applied until reviewed.",
    outstanding: ["The level curve is live. The credit function and band table are not.", "Needs the Noctaly snapshot.", "Is beta XP in the same ledger, and is it kept?"], who: "Admin, second reviewer", to: "/admin/noctaly" },
  { title: "Keep the Desk Lit supporters", status: "Decided", ok: true, text: "Checks a reference ID, adds 30 days of the supporter role on each support (stacking), and stores nothing about payment.",
    outstanding: ["Who the verifier is.", "How long reuse fingerprints are kept."], who: "Verifier", to: "/admin/support" },
  { title: "Buddy Calendar", status: "Nothing to grant", ok: true, text: "Server-hosted events only. Event visibility and host codes have their own page.",
    outstanding: ["Member-organized events come next release."], who: "Mod or Admin", to: "/admin/calendar-events" },
];
const GRANT_ACTIONS = new Set(["give_deskbits", "ledger_undo", "foundie_give", "foundie_window", "trophy_grant", "trophy_revoke", "support_confirmed", "support_unmatched", "support_role_removed"]);

function Tile({ c }: { c: Card }) {
  const id = `gr-${c.title.replace(/[^a-z]+/gi, "-").toLowerCase()}`;
  return (
    <section className="card stack" style={{ gap: 10, ...(c.title === "Buddy Calendar" ? { gridColumn: "1 / -1" } : null) }} aria-labelledby={id}>
      <div className="row-between" style={{ gap: 8, alignItems: "flex-start" }}>
        <h2 id={id} className="t-h3" style={{ margin: 0 }}>{c.title}</h2>
        <span className={c.ok ? "badge" : "badge badge-neutral"}>{c.status}</span>
      </div>
      <p style={{ margin: 0 }}>{c.text}</p>
      <div>
        <div className="t-body-sm text-muted" style={{ fontWeight: 700, letterSpacing: "0.04em" }}>STILL OUTSTANDING</div>
        <ul style={{ margin: "4px 0 0", paddingLeft: 20, display: "grid", gap: 4 }}>
          {c.outstanding.map((o) => <li key={o} className="t-body-sm">{o}</li>)}
        </ul>
      </div>
      <div className="row-between" style={{ gap: 8, marginTop: "auto" }}>
        <span className="t-body-sm text-muted">{c.who}</span>
        {c.to ? <Link to={c.to} className="btn btn-secondary btn-sm" aria-label={`Open ${c.title}`}>Open</Link>
          : <span className="t-body-sm text-muted">Not built yet</span>}
      </div>
    </section>
  );
}

export default function AdminGrantsOverviewPage() {
  const [log, setLog] = useState<LogRow[] | null | undefined>(undefined);
  useEffect(() => {
    void invokeFunction<{ rows: LogRow[] }>("admin-money", { action: "log", limit: 100 }).then(({ data }) =>
      setLog(data ? data.rows.filter((r) => GRANT_ACTIONS.has(r.action)).slice(0, 5) : null));
  }, []);

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div>
        <p className="t-body-sm text-muted" style={{ margin: 0, fontWeight: 700, letterSpacing: "0.04em" }}>ADMIN · BETA LAUNCH GRANTS</p>
        <h1 style={{ margin: "2px 0 0" }}>Beta launch grants</h1>
        <p className="text-muted" style={{ margin: "4px 0 0", maxWidth: "62ch" }}>
          The five things to hand out or check around launch. Each opens its own page. Every grant needs a reason and leaves a record.
        </p>
        <div style={{ marginTop: 8 }}><span className="badge">Admin only</span></div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: "var(--space-4)", alignItems: "stretch" }}>
        {CARDS.map((c) => <Tile key={c.title} c={c} />)}
      </div>

      <section className="card stack" style={{ gap: 10 }} aria-labelledby="gr-recent">
        <h2 id="gr-recent" className="t-h3" style={{ margin: 0 }}>Recent grant actions</h2>
        {log === undefined ? (
          <p className="t-body-sm text-muted" style={{ margin: 0 }}>Loading…</p>
        ) : log === null ? (
          <p role="alert" className="t-body-sm" style={{ margin: 0 }}>The recent actions didn’t load. Reload the page to try again.</p>
        ) : log.length === 0 ? (
          <p className="t-body-sm text-muted" style={{ margin: 0 }}>No grants yet. Deskbits given or undone, supporter claims and Founding Member places show here.</p>
        ) : (
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid" }}>
            {log.map((l, i) => (
              <li key={i} style={{ padding: "10px 0", borderTop: i ? "1px solid var(--color-border)" : "none" }}>
                <div className="t-body-sm text-muted">{whenManila(l.at)} · {l.actor ?? "An Admin"}</div>
                <div style={{ fontWeight: 700 }}>{describeLog(l)}</div>
                {l.reason && <div className="t-body-sm text-muted">Reason: {l.reason}</div>}
              </li>
            ))}
          </ul>
        )}
        <p className="t-body-sm text-muted" style={{ margin: 0 }}>Entries cannot be edited or removed. An undo is a new entry. The full list is in the <Link to="/admin/log">Admin log</Link>.</p>
      </section>
    </div>
  );
}

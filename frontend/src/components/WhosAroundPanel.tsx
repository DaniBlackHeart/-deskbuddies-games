import { useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { useWhosAround, type AroundPerson } from "../lib/useWhosAround";

// Who's around (Debbie Home design): the people in a Focus Block right now and
// members who checked in today. Find a member moved to the header (the search
// icon beside deskbits, 2 Dec 2026). A row opens that member's profile (your own
// row opens your Buddy Profile).

function Avatar({ person }: { person: AroundPerson }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="wa-avatar" aria-hidden="true">
      {person.avatar_url && !failed ? (
        <img src={person.avatar_url} alt="" width={44} height={44} referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      ) : (
        (person.name[0] ?? "?").toUpperCase()
      )}
    </span>
  );
}

function focusLine(p: AroundPerson): string {
  if (p.focus_minutes_left !== null) return `Focus Block, about ${p.focus_minutes_left} min left`;
  return p.here_today ? "Checked in today" : "";
}

export default function WhosAroundPanel({ className }: { className?: string }) {
  const { profile } = useAuth();
  const hrefFor = (id: string) => (id === profile?.id ? "/profile" : `/members/${id}`);
  const { around, aroundError } = useWhosAround();

  return (
    <section className={"db-panel" + (className ? " " + className : "")} aria-labelledby="around">
      <h2 id="around" className="t-h2" style={{ margin: 0 }}>
        Who's around
      </h2>
      <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>
        A little company while you work.
      </p>

      <div className="wa-around">
          {aroundError && (
            <p className="t-body-sm">
              <b>We can't see who's around right now.</b>
              <br />
              <span className="text-muted">
                That doesn't mean nobody's there. This list only shows people who checked in or are in a Focus Block in the app. Check the voice channels in Discord, or start a Focus Block and keep your own company.
              </span>
            </p>
          )}
          {!aroundError && around === null && <p className="t-body-sm text-muted">Looking around…</p>}
          {!aroundError && around && around.length === 0 && (
            <p className="t-body-sm text-muted">
              Nobody has checked in or started a Focus Block yet today. That doesn't mean nobody's there; check the voice channels in Discord, or start a Focus Block and keep your own company.
            </p>
          )}
          {!aroundError && around && around.length > 0 && (
            <ul className="wa-list" aria-label="Around today">
              {around.map((p) => (
                <li key={p.id} className="wa-row wa-row--link">
                  <Link to={hrefFor(p.id)} className="wa-row__a" aria-label={`Open ${p.name}'s profile`}>
                    <Avatar person={p} />
                    <span className="wa-row__text">
                      <span className="wa-row__name">{p.name}</span>
                      <span className="wa-row__sub">{focusLine(p)}</span>
                    </span>
                    <span className="wa-row__go" aria-hidden="true">View ›</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
      </div>
    </section>
  );
}

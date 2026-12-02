import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import AppHeader from "../components/AppHeader";
import BuddySprite from "../components/BuddySprite";
import { useThankYouBoard, type BoardName } from "../lib/useThankYouBoard";

// The Thank-You Board (Debbie "Keep the Desk Lit and the Thank-You Board" design). A pinboard of members who
// supported Debbie and chose to be named. Names only: no amounts, dates, counts or order of giving. A to Z
// or shuffled. A supporter chooses to be on it or not, and can take their name off any time.
//
// Not built: paying, the Supporter role and its 30 days, and screenshots. The team adds confirmed supporters in
// the database (migration 0096). Buddies are placeholder art and do not move; the board has no animation.

const BUDDIES = ["mug", "paper", "foundie", "keycap", "pencil"];

function shuffled(names: BoardName[]): BoardName[] {
  const a = [...names];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export default function ThankYouBoardPage() {
  const { data, error, saving, setOnBoard, reload } = useThankYouBoard();
  const [order, setOrder] = useState<"az" | "shuffle">("az");
  const [seed, setSeed] = useState(0);
  const [failed, setFailed] = useState(false);

  const names = useMemo(() => {
    const list = data?.names ?? [];
    return order === "az" ? list : shuffled(list);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.names, order, seed]);

  async function choose(on: boolean) {
    setFailed(false);
    const ok = await setOnBoard(on);
    if (!ok) setFailed(true);
  }

  return (
    <div className="app-shell">
      <AppHeader />
      <main className="container db-page tyb-page" id="thank-you-board">
        <Link to="/keep-the-desk-lit" className="page-back">
          <span aria-hidden="true">‹</span> Keep the Desk Lit
        </Link>
        <div>
          <div className="kdl-eyebrow">THANK YOU</div>
          <h1 className="t-h1" style={{ margin: "2px 0 0" }}>The Thank-You Board</h1>
          <p className="text-muted t-subtitle" style={{ margin: "6px 0 0", maxWidth: 640 }}>
            A pinboard of members who chose to be named for supporting Debbie. Everyone is shown the same way, with no totals, no amounts and no order of giving.
          </p>
        </div>

        {error && !data ? (
          <section className="kdl-card" role="alert">
            <p className="t-body" style={{ margin: 0 }}>The board didn’t load.</p>
            <div><button type="button" className="kdl-btn kdl-btn--primary" onClick={() => void reload()}>Try again</button></div>
          </section>
        ) : !data ? (
          <p className="text-muted t-body" role="status">Opening the board…</p>
        ) : (
          <>
            <section className="kdl-card tyb-board" aria-labelledby="tyb-board-h">
              <div className="tyb-strip" aria-hidden="true">
                {BUDDIES.map((b) => (
                  <span key={b} className={"tyb-buddy" + (b === "foundie" ? " tyb-buddy--lead" : "")}>
                    <BuddySprite id={b} found size={b === "foundie" ? 72 : 52} />
                  </span>
                ))}
              </div>
              <div className="kdl-between">
                <h2 className="kdl-h2" id="tyb-board-h">The board</h2>
                {names.length > 1 && (
                  <div role="group" aria-label="Order" className="set-row">
                    <button type="button" className={"set-chip" + (order === "az" ? " set-chip--on" : "")} aria-pressed={order === "az"} onClick={() => setOrder("az")}>A to Z</button>
                    <button type="button" className={"set-chip" + (order === "shuffle" ? " set-chip--on" : "")} aria-pressed={order === "shuffle"} onClick={() => { setOrder("shuffle"); setSeed((s) => s + 1); }}>Shuffled</button>
                  </div>
                )}
              </div>
              {names.length === 0 ? (
                <p className="kdl-text tyb-empty" style={{ margin: 0 }}>
                  No names yet. The board fills as people choose to be named. Not being on it says nothing about anyone.
                </p>
              ) : (
                <ul className="tyb-names" tabIndex={0} aria-label="Names on the board, scrollable">
                  {names.map((n, i) => (
                    <li key={i} className={"tyb-name" + (n.is_you ? " tyb-name--you" : "")}>
                      <span className="tyb-initial" aria-hidden="true">{(n.name.trim()[0] ?? "?").toUpperCase()}</span>
                      <span className="tyb-text">{n.name}</span>
                      {n.is_you && <span className="badge badge-neutral">You</span>}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <div className="kdl-row">
              <section className="kdl-card" aria-labelledby="tyb-you-h">
                <h2 className="kdl-h2" id="tyb-you-h">Your place on the board</h2>
                {!data.is_supporter ? (
                  <>
                    <p className="kdl-text" style={{ margin: 0 }}>
                      You have not supported Debbie, and that is completely fine. If you ever do, you decide whether your name appears here. You never have to.
                    </p>
                    <div><Link to="/keep-the-desk-lit" className="kdl-btn">See the ways to support</Link></div>
                  </>
                ) : data.on_board ? (
                  <>
                    <p className="kdl-text" style={{ margin: 0 }} role="status">
                      <b>Your name is on the board.</b> It shows only your display name: no amount, no date. You can take it off whenever you like.
                    </p>
                    <div><button type="button" className="kdl-btn" disabled={saving} onClick={() => void choose(false)}>Take my name off</button></div>
                  </>
                ) : (
                  <>
                    <p className="kdl-text" style={{ margin: 0 }} role="status">
                      <b>You are not on the board.</b> That is your choice, and your thanks are the same either way. Would you like your name on it?
                    </p>
                    <div><button type="button" className="kdl-btn kdl-btn--primary" disabled={saving} onClick={() => void choose(true)}>Show my name</button></div>
                  </>
                )}
                {failed && <p className="kdl-small" role="alert" style={{ margin: 0 }}>That didn’t save. Please try again.</p>}
              </section>

              <section className="kdl-card" aria-labelledby="tyb-how-h">
                <h2 className="kdl-h2" id="tyb-how-h">How the board works</h2>
                <ul className="kdl-list">
                  <li><b>Only if you choose.</b> Nobody is added without a clear yes.</li>
                  <li><b>Only your display name.</b> The name on your Debbie profile, which updates if you change it. Never a payment name, a reference, an amount or a date.</li>
                  <li><b>No ranking.</b> Names are in A to Z order or shuffled, never by who gave more or sooner.</li>
                  <li><b>Yours to remove.</b> Your name stays until you take it off.</li>
                </ul>
                <p className="kdl-muted kdl-small" style={{ margin: 0 }}>This board is for people who support Debbie itself. Discord boosters are thanked in Discord.</p>
              </section>
            </div>
          </>
        )}
      </main>
    </div>
  );
}

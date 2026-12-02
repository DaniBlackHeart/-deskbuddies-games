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
// the database (migration 0096). The buddies hop and the confetti falls (both stop for reduced motion); the buddy
// art is placeholder concept art.

// The eight buddies of the design, left to right. Foundie is the larger one in the middle. Phones show the five in
// the middle (Mug Mallow to Pencil Pup). Concept art, placeholder.
const BUDDIES: { id: string; name: string; extra?: boolean }[] = [
  { id: "patch", name: "Patch", extra: true },
  { id: "cloudlet", name: "Cloudlet", extra: true },
  { id: "mug", name: "Mug Mallow" },
  { id: "paper", name: "Paper Pal" },
  { id: "foundie", name: "Foundie" },
  { id: "keycap", name: "Keycap Kitty" },
  { id: "pencil", name: "Pencil Pup" },
  { id: "tabby", name: "Tabby Tab", extra: true },
];
// Plain pixel squares that fall from the top of the strip to the dashed line: [left %, top px, colour].
const CONFETTI: [string, number, string][] = [
  ["4%", 18, "#B5573A"], ["9%", 52, "#F2C75C"], ["14%", 10, "#8FA98A"], ["20%", 40, "#C9A7D9"], ["27%", 6, "#F2C75C"], ["33%", 30, "#B5573A"],
  ["40%", 14, "#8FA98A"], ["46%", 48, "#F2C75C"], ["52%", 8, "#C9A7D9"], ["58%", 34, "#B5573A"], ["64%", 16, "#8FA98A"], ["70%", 50, "#F2C75C"],
  ["76%", 10, "#B5573A"], ["82%", 36, "#C9A7D9"], ["88%", 20, "#8FA98A"], ["94%", 44, "#F2C75C"], ["24%", 58, "#8FA98A"], ["62%", 60, "#C9A7D9"],
];
const PASTEL = ["#F2C4BB", "#F6E3A8", "#CFE0C8", "#BFD8E4", "#E4D2EC"];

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
              <div className="kdl-between">
                <h2 className="kdl-h2" id="tyb-board-h">The board</h2>
                {names.length > 1 && (
                  <div role="group" aria-label="Order" className="set-row">
                    <button type="button" className={"set-chip" + (order === "az" ? " set-chip--on" : "")} aria-pressed={order === "az"} onClick={() => setOrder("az")}>A to Z</button>
                    <button type="button" className={"set-chip" + (order === "shuffle" ? " set-chip--on" : "")} aria-pressed={order === "shuffle"} onClick={() => { setOrder("shuffle"); setSeed((s) => s + 1); }}>Shuffled</button>
                  </div>
                )}
              </div>
              <div className="tyb-panel">
                <div className="tyb-strip" aria-hidden="true">
                  {CONFETTI.map(([left, top, color], i) => (
                    <span
                      key={i}
                      className="tyb-confetti"
                      style={{
                        left, top, background: color,
                        width: i % 3 === 0 ? 10 : 8, height: i % 3 === 1 ? 12 : 8,
                        ["--f" as string]: `-${top + 16}px`, ["--t" as string]: `${170 - top}px`,
                        animationDuration: `${(4.5 + (i % 4) * 0.8).toFixed(1)}s`, animationDelay: `-${(i * 0.9).toFixed(1)}s`,
                      }}
                    />
                  ))}
                  <div className="tyb-buddies">
                    {BUDDIES.map((b, i) => (
                      <span key={b.id} className={"tyb-buddy" + (b.extra ? " tyb-buddy--extra" : "")} style={{ animationDelay: `${(i * 0.17).toFixed(2)}s` }}>
                        <BuddySprite id={b.id} found size={b.id === "foundie" ? 128 : 96} />
                      </span>
                    ))}
                  </div>
                </div>
                {names.length === 0 ? (
                  <p className="kdl-text tyb-empty" style={{ margin: 0 }}>
                    No names yet. The board fills as people choose to be named. Not being on it says nothing about anyone.
                  </p>
                ) : (
                  <ul className="tyb-names" tabIndex={0} aria-label="Supporters who chose to be named. Scroll to see everyone.">
                    {names.map((n, i) => (
                      <li key={i} className={"tyb-name" + (n.is_you ? " tyb-name--you" : "")}>
                        <span className="tyb-pin" aria-hidden="true" />
                        <span className="tyb-initial" aria-hidden="true" style={{ background: PASTEL[i % PASTEL.length] }}>{(n.name.trim()[0] ?? "?").toUpperCase()}</span>
                        <span className="tyb-text">{n.name}</span>
                        {n.is_you && <span className="tyb-you">(you)</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <p className="kdl-muted kdl-small" style={{ margin: 0 }}>
                Names follow each person’s Debbie profile name. Shown in A to Z order, or shuffled. Order never reflects amount or date. The board looks the same whatever the funding state.
              </p>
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

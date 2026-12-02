import { useState } from "react";
import { Link } from "react-router-dom";
import PixelIcon from "./PixelIcon";
import BuddySprite from "./BuddySprite";
import { useWhosAround } from "../lib/useWhosAround";
import { useDeskFinds } from "../lib/useDeskFinds";
import { useBuddyCollection } from "../lib/useBuddyCollection";
import { FINDS_ART, KEYBOARD_ART } from "../lib/findsArt";
import { LENGTHS, lengthLabel, activityLabel } from "../lib/focusBlock";
import { useFocusBlock } from "../lib/useFocusBlock";
import { useIsPhone } from "../lib/useIsPhone";

// "Around your desk" (Debbie nav v4, 24 Nov 2026): Desk Time, Desk Finds,
// Buddy Collection and Desk Stickies are sections of My Desk. Each card shows a
// small preview and a button to its own page, and that page has a Back link here.

export function DeskTimeCard() {
  const { around } = useWhosAround();
  const [mins, setMins] = useState<number>(30);
  const phone = useIsPhone();
  const fb = useFocusBlock();
  const blockMin = fb.block ? Math.ceil(fb.remainingMs / 60_000) : 0;
  // "around" also lists members who only checked in today; only Focus Block people count here.
  const count = around ? around.filter((p) => p.focus_minutes_left !== null).length : null;
  return (
    <section className="ard-card" aria-labelledby="ard-dt">
      <div className="ard-head">
        <span className="ard-icon" aria-hidden="true"><PixelIcon name="desk-time" size={32} /></span>
        <div>
          <h3 id="ard-dt" className="t-h3" style={{ margin: 0 }}>Desk Time</h3>
          <p className="t-body-sm text-muted" style={{ margin: 0 }}>Quiet company for getting things done</p>
        </div>
      </div>
      <div className="ard-box">
        {phone ? (
          <>
            <span className="ard-eyebrow">FOCUS BLOCKS</span>
            <p className="t-body-sm" style={{ margin: 0 }}>Focus Blocks are only on the website for now. Open Debbie on a computer to start one.</p>
            {fb.block && (
              // A block running on the computer, shown read-only: no pause, cancel or confirm here.
              <p className="t-body-sm" role="status" style={{ margin: 0, fontWeight: 700 }}>
                {activityLabel(fb.block.activity)} · {lengthLabel(fb.block.minutes)}:{" "}
                {fb.block.phase === "awaiting_confirm"
                  ? "finished. Confirm it on your computer."
                  : fb.block.held
                    ? "on hold on your computer."
                    : `about ${blockMin} min left.`}
              </p>
            )}
          </>
        ) : (
          <>
            <span className="ard-eyebrow">A FOCUS BLOCK, YOUR WAY</span>
            <div role="group" aria-label="Focus length" className="ard-chips">
              {LENGTHS.map((m) => (
                <button key={m} type="button" aria-pressed={mins === m} className={"md-seg" + (mins === m ? " md-seg--on" : "")} onClick={() => setMins(m)}>
                  {lengthLabel(m)}
                </button>
              ))}
            </div>
          </>
        )}
        {count !== null && (
          <p className="t-body-sm" style={{ margin: 0 }}>
            {count === 0 ? "Nobody else is in a Focus Block right now." : `${count} ${count === 1 ? "member" : "members"} focusing now`}
          </p>
        )}
        <span className="t-caption text-muted">Works in Discord or not. Stepping away never takes back what you earned.</span>
      </div>
      {!phone && <Link to={`/desk-time?minutes=${mins}`} className="btn btn-secondary ard-open">{fb.block ? "Open Desk Time" : "Start a Focus Block"}</Link>}
    </section>
  );
}

function FindTile({ itemKey }: { itemKey: string }) {
  // One Find in three colours: show all three, stacked, at half size to fit the tile.
  if (itemKey === "keyboard_colourway") {
    const order = ["dusk", "rose", "sage"] as const;
    return (
      <span className="ard-find__tile" aria-hidden="true">
        <svg width={32} height={23} viewBox="0 0 64 46" shapeRendering="crispEdges" style={{ display: "block" }}>
          {order.map((c, i) => (
            <g key={c} transform={`translate(0 ${(2 - i) * 11})`}>
              {KEYBOARD_ART[c].layers.map(([fill, d], j) => <path key={j} d={d} fill={fill} />)}
            </g>
          ))}
        </svg>
      </span>
    );
  }
  const a = FINDS_ART[itemKey];
  if (!a) return <span className="ard-find__tile" aria-hidden="true" />;
  const scale = Math.max(1, Math.min(Math.floor(32 / a.w), Math.floor(32 / a.h)));
  return (
    <span className="ard-find__tile" aria-hidden="true">
      <svg width={a.w * scale} height={a.h * scale} viewBox={`0 0 ${a.w} ${a.h}`} shapeRendering="crispEdges" style={{ display: "block" }}>
        {a.layers.map(([fill, d], i) => <path key={i} d={d} fill={fill} />)}
      </svg>
    </span>
  );
}

export function DeskFindsCard() {
  const { data } = useDeskFinds();
  // The three cheapest things you don't own yet. "New this week" needs a release date that doesn't exist yet.
  const few = (data?.items ?? []).filter((i) => !i.owned).sort((a, b) => a.price - b.price).slice(0, 3);
  return (
    <section className="ard-card" aria-labelledby="ard-df">
      <div className="ard-head">
        <span className="ard-icon" aria-hidden="true"><PixelIcon name="desk-finds" size={32} /></span>
        <div>
          <h3 id="ard-df" className="t-h3" style={{ margin: 0 }}>Desk Finds</h3>
          <p className="t-body-sm text-muted" style={{ margin: 0 }}>Spend your deskbits on your desk</p>
        </div>
      </div>
      <div className="ard-box">
        <span className="ard-eyebrow">A FEW FINDS</span>
        {data && few.length === 0 && <p className="t-body-sm text-muted" style={{ margin: 0 }}>You have every Find so far.</p>}
        {few.map((i) => (
          <div key={i.key} className="ard-find">
            <FindTile itemKey={i.key} />
            <b>{i.name}</b>
          </div>
        ))}
        {data && <span className="t-caption text-muted">You have {data.balance.toLocaleString()} deskbits to spend.</span>}
      </div>
      <Link to="/deskfinds" className="btn btn-secondary ard-open">Browse Desk Finds</Link>
    </section>
  );
}

export function BuddyCollectionCard() {
  const { buddies, failed } = useBuddyCollection();
  const found = buddies?.filter((b) => b.found).length ?? 0;
  // Found buddies first, then a few shadows, as in the collection.
  const shown = buddies ? [...buddies].sort((a, b) => Number(b.found) - Number(a.found)).slice(0, 6) : [];
  return (
    <section className="ard-card ard-bc" aria-labelledby="ard-bc">
      <div className="ard-head">
        <span className="ard-icon" aria-hidden="true"><BuddySprite id="paper" found size={32} /></span>
        <div>
          <h3 id="ard-bc" className="t-h3" style={{ margin: 0 }}>Buddy Collection</h3>
          <p className="t-body-sm text-muted" style={{ margin: 0 }}>Every Desk Buddy you have found</p>
        </div>
      </div>
      <div className="ard-box">
        <span className="ard-eyebrow">YOUR DESK BUDDIES</span>
        {failed && !buddies && <p className="t-body-sm text-muted" style={{ margin: 0 }}>Couldn’t load your collection just now.</p>}
        {buddies && (
          <>
            <div className="ard-sprites" aria-hidden="true">
              {shown.map((b) => <BuddySprite key={b.key} id={b.key} found={b.found} size={40} />)}
            </div>
            <p className="t-body-sm" style={{ margin: 0 }}>
              {found} of {buddies.length} found. Shadows are buddies you haven’t met yet.
            </p>
          </>
        )}
      </div>
      <Link to="/buddy-collection" className="btn btn-secondary ard-open">Open Buddy Collection</Link>
    </section>
  );
}

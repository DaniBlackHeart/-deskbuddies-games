import { Link } from "react-router-dom";
import PixelIcon from "./PixelIcon";
import { useBuddybook, type BuddybookData } from "../lib/useBuddybook";

// Buddybook card on Beyond the Desk (Debbie nav v4: Buddybook has no icon in
// the bar; it opens from here). Counts and the two newest entries come from the
// same buddybook function the Buddybook page uses, and are the member's own.

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
type Entry = { id: string; name: string; kind: string; at: string };

function latestOf(d: BuddybookData): Entry[] {
  const out: Entry[] = [];
  for (const s of d.firsts) if (s.earned && s.earned_on) out.push({ id: "s:" + s.key, name: s.name, kind: "Stamp", at: s.earned_on });
  for (const q of d.quests) out.push({ id: "q:" + q.key, name: q.name, kind: "Side Quest", at: q.done_on });
  for (const b of d.buddies) if (b.owned && b.found_at) out.push({ id: "b:" + b.key, name: b.name ?? "Desk Buddy", kind: "Desk Buddy", at: b.found_at });
  for (const k of d.keepsakes) if (k.earned_at) out.push({ id: "k:" + k.key, name: k.name, kind: "Keepsake", at: k.earned_at });
  return out.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 2);
}

// A plain date is shown as written; a timestamp is shown as its Manila date.
const dayLabel = (at: string) =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Manila" }).format(new Date(at));

export default function BuddybookCard() {
  const { data, loading, error } = useBuddybook();
  const latest = data ? latestOf(data) : [];

  return (
    <section className="bd-bbcard" aria-labelledby="bd-bbcard-h">
      <div className="bd-bbcard__head">
        <span className="bd-bbcard__icon" aria-hidden="true">
          <PixelIcon name="buddybook" size={32} />
        </span>
        <div>
          <h2 id="bd-bbcard-h" className="t-h3" style={{ margin: 0 }}>Buddybook</h2>
          <p className="t-body-sm text-muted" style={{ margin: 0 }}>Your stamps and milestones</p>
        </div>
      </div>
      {data ? (
        <>
          <dl className="bd-bbcard__counts">
            <div><dt>Stamps</dt><dd>{data.counts.stamps + data.counts.quests}</dd></div>
            <div><dt>Desk Buddies</dt><dd>{data.counts.buddies}</dd></div>
            <div><dt>Keepsake steps</dt><dd>{data.counts.keepsakes}</dd></div>
          </dl>
          <div className="bd-bbcard__box">
            <span className="bd-bbcard__eyebrow">LATEST IN YOUR BOOK</span>
            {latest.length === 0 && <span className="t-body-sm">Your first entry will appear here.</span>}
            {latest.map((e) => (
              <div key={e.id} className="bd-bbcard__row">
                <div style={{ minWidth: 0 }}>
                  <b className="t-body" style={{ display: "block" }}>{e.name}</b>
                  <span className="t-body-sm text-muted">{e.kind} · {dayLabel(e.at)}</span>
                </div>
                {Date.now() - Date.parse(e.at) < WEEK_MS && <span className="bd-pill">New</span>}
              </div>
            ))}
          </div>
        </>
      ) : (
        <div className="bd-bbcard__box">
          <span className="t-body-sm">
            {loading ? "Opening your Buddybook…" : error ? "Couldn’t load your Buddybook just now. You can still open it." : "Your stamps, buddies and keepsakes live here."}
          </span>
        </div>
      )}
      <p className="t-body-sm text-muted" style={{ margin: 0 }}>Only you can see your Buddybook. Progress and next steps stay here on Beyond the Desk.</p>
      <Link to="/buddybook" className="bd-btn bd-bbcard__open">
        Open Buddybook
      </Link>
    </section>
  );
}

import { useState } from "react";
import type { FormEvent } from "react";
import { Link } from "react-router-dom";
import { invokeFunction } from "../../lib/supabaseClient";

// Members: a plain, read-only record of one member (design "Debbie | Admin and back-end views", Member record).
// No edit buttons here. Changing a balance or undoing a purchase is in the Reward ledger; posts and photos are in Moderation.
// Opening a record is logged with the Admin's name (no reason needed to look). The admin-money function returns a fixed set of
// columns only, so private goals, journals, photos and payment details are never loaded. A missing value reads "not set up", never zero.

type Hit = { id: string; name: string; avatar_url: string | null; state: "member" | "left" };
type Overview = {
  id: string; name: string; avatar_url: string | null; discord_id: string; is_mod: boolean; is_admin: boolean;
  in_server: boolean; confirmed_at: string | null; first_opened: string; last_checkin: string | null;
  progress: { level: number; xp: number; deskbits: number } | null;
  streak: { now: number; best: number };
  owned: { buddies: number; finds: number; avatar_parts: number; trophies: number };
};

const day = (iso: string) => new Date(iso).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", year: "numeric", month: "short", day: "numeric" });
const ago = (iso: string) => {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (m < 1) return "just now";
  if (m < 60) return `${m} minute${m === 1 ? "" : "s"} ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} hour${h === 1 ? "" : "s"} ago`;
  return `${Math.round(h / 24)} days ago`;
};

function Initial({ name, avatar, size }: { name: string; avatar: string | null; size: number }) {
  return avatar ? (
    <img src={avatar} alt="" width={size} height={size} style={{ borderRadius: "50%", flex: "none" }} />
  ) : (
    <span aria-hidden="true" className="adm-initial" style={{ width: size, height: size, fontSize: size * 0.42 }}>{name.slice(0, 1).toUpperCase()}</span>
  );
}

function Row({ label, children, note }: { label: string; children: React.ReactNode; note?: string }) {
  return (
    <div className="adm-fact">
      <dt>{label}</dt>
      <dd>{children}{note && <span className="t-body-sm text-muted" style={{ display: "block" }}>{note}</span>}</dd>
    </div>
  );
}

const unknown = <span className="text-muted">not set up</span>;

export default function AdminMembersPage() {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [total, setTotal] = useState(0);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Hit | null>(null);
  const [rec, setRec] = useState<Overview | null>(null);
  const [recError, setRecError] = useState<string | null>(null);

  async function search(e: FormEvent) {
    e.preventDefault();
    if (q.trim().length < 2) return;
    setSearching(true);
    setSearchError(null);
    const { data, error } = await invokeFunction<{ total: number; members: Hit[] }>("admin-money", { action: "search", q: q.trim() });
    setSearching(false);
    if (error || !data) setSearchError(error ?? "The search didn’t work.");
    else {
      setHits(data.members);
      setTotal(data.total);
    }
  }

  async function open(m: Hit) {
    setPicked(m);
    setRec(null);
    setRecError(null);
    const { data, error } = await invokeFunction<Overview>("admin-money", { action: "overview", user_id: m.id });
    if (error || !data) setRecError(error ?? "The record didn’t load.");
    else setRec(data);
  }

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div>
        <p className="t-body-sm text-muted" style={{ margin: 0, fontWeight: 700, letterSpacing: "0.04em" }}>ADMIN · MEMBERS</p>
        <h1 style={{ margin: "2px 0 0" }}>Members</h1>
        <p className="text-muted" style={{ margin: "4px 0 0" }}>A plain, read-only look at one member. The minimum an Admin needs to answer a question.</p>
      </div>

      <div className="adm-rec">
        <form className="card stack adm-rec__find" style={{ gap: 10 }} onSubmit={(e) => void search(e)} role="search">
          <div className="field" style={{ margin: 0 }}>
            <label htmlFor="mem-search">Find a member</label>
            <div className="adm-search">
              <input id="mem-search" type="text" className="adm-search__input" maxLength={60} value={q} onChange={(e) => setQ(e.target.value)} aria-describedby="mem-search-help" autoComplete="off" />
              <button type="submit" className="adm-search__btn" disabled={q.trim().length < 2 || searching} aria-label="Search">
                <svg width="20" height="20" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square" aria-hidden="true" style={{ flex: "none", display: "block" }}>
                  <circle cx="8" cy="8" r="4.5" />
                  <path d="M11.5 11.5L15 15" />
                </svg>
              </button>
            </div>
          </div>
          <p id="mem-search-help" className="t-body-sm text-muted" style={{ margin: 0 }}>By display name or Discord username. People who never opened Debbie have no record.</p>
          {searchError && <p role="alert" className="t-body-sm" style={{ margin: 0 }}>{searchError}</p>}
          {hits === null && <p className="t-body-sm text-muted" style={{ margin: 0 }}>Type at least 2 letters. Up to 10 matches show at a time.</p>}
          {hits && hits.length === 0 && (
            <div>
              <p style={{ margin: 0, fontWeight: 700 }}>No member found</p>
              <p className="t-body-sm text-muted" style={{ margin: "2px 0 0" }}>Only people who have opened Debbie have a record. A Discord member who never signed in will not appear here, and that says nothing about them.</p>
            </div>
          )}
          {hits && hits.length > 0 && (
            <>
              <ul className="adm-rec__hits">
                {hits.map((m) => (
                  <li key={m.id}>
                    <button type="button" className={`adm-hit${picked?.id === m.id ? " adm-hit--on" : ""}`} aria-pressed={picked?.id === m.id} onClick={() => void open(m)}>
                      <Initial name={m.name} avatar={m.avatar_url} size={28} />
                      <span style={{ minWidth: 0 }}>
                        <span style={{ display: "block", fontWeight: 700, overflowWrap: "anywhere" }}>{m.name}</span>
                        <span className={`badge ${m.state === "member" ? "" : "badge-neutral"}`}>{m.state === "member" ? "Member" : "Left the server"}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              <p className="t-body-sm text-muted" style={{ margin: 0 }}>
                {total > hits.length ? `More than ${hits.length} match. Type more of the name to narrow it down.` : `${total} result${total === 1 ? "" : "s"}`}
              </p>
            </>
          )}
        </form>

        <section className="card stack adm-rec__main" style={{ gap: 14 }} aria-live="polite" aria-busy={!!picked && !rec && !recError}>
          {!picked && <p className="text-muted" style={{ margin: 0 }}>Pick a member to see their record.</p>}
          {picked && recError && !rec && (
            <div role="alert">
              <p style={{ margin: 0, fontWeight: 700 }}>We couldn’t load this record</p>
              <p className="t-body-sm text-muted" style={{ margin: "2px 0 8px" }}>Nothing was changed and nothing was lost. Try again. If it keeps failing, tell Dani.</p>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void open(picked)}>Try again</button>
            </div>
          )}
          {picked && !rec && !recError && <p className="text-muted" style={{ margin: 0 }}>Loading {picked.name}…</p>}
          {rec && (
            <>
              <div className="row" style={{ gap: 12, alignItems: "center", flexWrap: "wrap" }}>
                <Initial name={rec.name} avatar={rec.avatar_url} size={48} />
                <div style={{ minWidth: 0 }}>
                  <h2 className="t-h2" style={{ margin: 0, overflowWrap: "anywhere" }}>{rec.name}</h2>
                  <div className="row" style={{ gap: 6, flexWrap: "wrap", marginTop: 4 }}>
                    <span className={`badge ${rec.in_server ? "" : "badge-neutral"}`}>{rec.in_server ? "Member" : "Left the server"}</span>
                    <span className="badge badge-neutral">{rec.is_admin ? "Admin" : rec.is_mod ? "MOD" : "Not a MOD"}</span>
                  </div>
                </div>
              </div>

              <h3 className="t-h3" style={{ margin: 0 }}>Standing</h3>
              <dl className="adm-facts">
                <Row label="Display name">{rec.name}</Row>
                <Row label="Discord ID">{rec.discord_id}</Row>
                <Row label="In the server" note={rec.in_server && rec.confirmed_at ? `confirmed by Discord ${ago(rec.confirmed_at)}` : undefined}>
                  {rec.in_server ? "Yes" : "No, they left"}
                </Row>
                <Row label="Onboarding stage" note={rec.in_server ? undefined : "Left date and removal date are not recorded yet."}>{rec.in_server ? "Member" : "Left the server"}</Row>
                <Row label="First opened Debbie">{day(rec.first_opened)}</Row>
                <Row label="Last check-in on Debbie">{rec.last_checkin ? day(rec.last_checkin) : "No check-in yet"}</Row>
              </dl>
              <p className="t-body-sm text-muted" style={{ margin: 0 }}>Debbie activity only. It says nothing about activity in Discord: someone quiet on the website may be active in the server.</p>

              <h3 className="t-h3" style={{ margin: 0 }}>Progress (read-only)</h3>
              <dl className="adm-facts">
                <Row label="Buddy Level">{rec.progress ? rec.progress.level : unknown}</Row>
                <Row label="Buddy XP">{rec.progress ? rec.progress.xp : unknown}</Row>
                <Row label="deskbits">{rec.progress ? rec.progress.deskbits : unknown}</Row>
                <Row label="Buddy Streak">{rec.streak.best > 0 ? <>{rec.streak.now} now, best {rec.streak.best}</> : "No check-ins yet"}</Row>
              </dl>
              <p className="t-body-sm text-muted" style={{ margin: 0 }}>Totals come from the ledger once earning is switched on. Until then real members show none.</p>

              <h3 className="t-h3" style={{ margin: 0 }}>Owned (counts only)</h3>
              <dl className="adm-facts">
                <Row label="Desk Buddies">{rec.owned.buddies}</Row>
                <Row label="Desk Finds items">{rec.owned.finds}</Row>
                <Row label="Avatar parts">{rec.owned.avatar_parts}</Row>
                <Row label="Brag Shelf trophies">{rec.owned.trophies}</Row>
                <Row label="Open flags">{unknown}<span className="t-body-sm text-muted" style={{ display: "block" }}>flags arrive with Rewards and corrections</span></Row>
              </dl>
              <p className="t-body-sm text-muted" style={{ margin: 0 }}>
                Item lists open in the Reward ledger, where a reason is required to change anything.{" "}
                <Link to={`/admin/rewards?member=${rec.id}&name=${encodeURIComponent(rec.name)}`}>Open in Reward ledger</Link>
              </p>
            </>
          )}
        </section>

        <aside className="stack adm-rec__side" style={{ gap: 14 }} aria-label="About this record">
          <section className="card stack" style={{ gap: 6, background: "var(--color-bg-alt)" }}>
            <h2 className="t-h3" style={{ margin: 0 }}>Not shown to admins</h2>
            <ul className="t-body-sm" style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 4 }}>
              <li>Private goals, journals, reading and habit logs</li>
              <li>How many days a member logged each kind of activity</li>
              <li>Private side-quest photos and Buddybook photos</li>
              <li>Payment details and payment references</li>
              <li>Private lines in the member’s own Desk Log</li>
            </ul>
            <p className="t-body-sm text-muted" style={{ margin: 0 }}>Not hidden by a setting. The admin functions never load these.</p>
          </section>
          <section className="card stack" style={{ gap: 6 }}>
            <h2 className="t-h3" style={{ margin: 0 }}>No edit buttons here</h2>
            <p className="t-body-sm" style={{ margin: 0 }}>This record is read-only. To change a balance or undo a purchase, use the Reward ledger. To act on a post or photo, use Moderation. Both ask for a reason and leave a record.</p>
          </section>
          <section className="card stack" style={{ gap: 6 }}>
            <h2 className="t-h3" style={{ margin: 0 }}>Looking is logged</h2>
            <p className="t-body-sm" style={{ margin: 0 }}>Opening a record writes a line in the Admin log: who and when. No reason is needed just to look.</p>
          </section>
        </aside>
      </div>
    </div>
  );
}

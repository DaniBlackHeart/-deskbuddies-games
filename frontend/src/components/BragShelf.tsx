import { Link } from "react-router-dom";
import BuddySprite from "./BuddySprite";
import { SHELF_ICONS, trophyKindLine } from "../lib/shelfIcons";
import { REC_ART, REC_ALIAS, REC_SPARK } from "../lib/recognitionArt";
import type { ShelfItem, Shelf, Tier, VisitorShelf } from "../lib/useBragShelf";

// The Brag Shelf, drawn to the design canvas (Profile and Edit shelf). Pieces:
//   BragShelfSection  - the member's own shelf on their Profile (read only, with an "Edit shelf" button).
//   BragShelfView     - what a visitor sees on someone's profile (member-profile sends only visible items).
//   TrophyIcon / trophyKindLine - shared with the Edit shelf page.
// Wording is generic: a card or buddy name and a tier, never anything the member wrote. Placeholder art:
// the code-drawn Keepsake icons from the canvas and the buddy sprites.

function iconFor(key: string): "keep" | "detour" | "wins" {
  if (key === "keep_detour" || key === "keep_many_detours") return "detour";
  if (key === "keep_wins" || key === "keep_full_week") return "wins";
  return "keep";
}

export function TrophyIcon({ kind, id, step = 0 }: { kind: string; id: string; step?: number }) {
  if (kind === "trophy") {
    // Recognition trophy: placeholder art from the canvas. Step 2 adds one spark above the cup, step 3 two.
    const layers = REC_ART[REC_ALIAS[id] ?? id] ?? [];
    return (
      <span className="bs-icon" aria-hidden="true">
        <svg width="32" height="32" viewBox="0 0 16 16" shapeRendering="crispEdges" focusable="false" style={{ display: "block" }}>
          {step >= 2 && <path d={step >= 3 ? REC_SPARK[3] : REC_SPARK[2]} fill="var(--color-primary)" />}
          {layers.map(([fill, d], i) => <path key={i} d={d} fill={fill === "O" ? "var(--bc-outline)" : fill} />)}
        </svg>
      </span>
    );
  }
  if (kind === "buddy") return <span className="bs-icon" aria-hidden="true"><BuddySprite id={id} found size={32} /></span>;
  return (
    <span className="bs-icon" aria-hidden="true">
      <svg width="32" height="32" viewBox="0 0 16 16" shapeRendering="crispEdges" focusable="false" style={{ display: "block" }}>
        {SHELF_ICONS[iconFor(id)].map((p, i) => <path key={i} d={p.d} fill={p.fill === "O" ? "var(--bc-outline)" : p.fill} />)}
      </svg>
    </span>
  );
}

function Line({ it, status }: { it: { kind: string; key: string; name: string; tier: Tier; step?: number; label?: string; line?: string }; status?: string }) {
  return (
    <>
      <TrophyIcon kind={it.kind} id={it.key} step={it.step} />
      <span className="bs-text">
        <b className="bs-name">{it.name}</b>
        <span className="bs-sub">{it.kind === "trophy" ? it.line : trophyKindLine(it.kind, it.tier)}</span>
        {it.label && <span className="bs-count">{it.label}</span>}
        {status && <span className="bs-sub">{status}</span>}
      </span>
    </>
  );
}

/** What another member sees: only the items the owner chose to show. Empty spots do not appear. */
export function BragShelfView({ shelf, ownerName }: { shelf: VisitorShelf | null | undefined; ownerName: string }) {
  const items = shelf?.items ?? [];
  return (
    <section className="card bs-wrap" aria-labelledby="bs-view-h">
      <h2 id="bs-view-h" className="md-h2">The Brag Shelf</h2>
      <p className="text-muted t-body-sm" style={{ margin: 0 }}>
        {items.length > 0 ? `Trophies ${ownerName} has chosen to show.` : "Nothing on the shelf yet."}
      </p>
      {items.length > 0 && (
        <ul className="bs-list">
          {items.map((it) => (
            <li key={it.slot} className="bs-card bs-card--full"><Line it={it} /></li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The member's own shelf on their Profile: every spot, in words whether visitors can see it, and a way into the editor. */
export function BragShelfSection({ shelf, error, onRetry }: { shelf: Shelf | null; error: string; onRetry: () => void }) {
  const bySlot = new Map<number, ShelfItem>((shelf?.items ?? []).map((i) => [i.slot, i]));
  const used = shelf?.items.length ?? 0;
  return (
    <section className="pf-card bs-wrap" aria-labelledby="pf-shelf">
      <h2 className="pf-h2" id="pf-shelf">The Brag Shelf</h2>
      {!shelf ? (
        error ? (
          <>
            <p role="alert" style={{ margin: 0 }}>{error}</p>
            <div><button type="button" className="btn btn-secondary" onClick={onRetry}>Try again</button></div>
          </>
        ) : (
          <p className="text-muted" role="status" style={{ margin: 0 }}>Dusting the shelf…</p>
        )
      ) : (
        <>
          <p style={{ margin: 0 }}>
            {used === 0 ? "Nothing on the shelf yet. Things you earn can go here." : "Visitors can see this shelf. You can hide any item."}
          </p>
          <div className="bs-shelf" aria-label={`Your shelf, ${used} of ${shelf.slots} spots used`}>
            <ul className="bs-shelf__row">
              {Array.from({ length: shelf.slots }, (_, i) => i + 1).map((s) => {
                const it = bySlot.get(s);
                return it ? (
                  <li key={s} className={"bs-spot" + (it.hidden ? " bs-spot--hidden" : "")}>
                    <TrophyIcon kind={it.kind} id={it.key} step={it.step} />
                    <span className="bs-spot__name">{it.name}</span>
                    {it.hidden && <span className="bs-spot__note">Hidden from visitors</span>}
                  </li>
                ) : (
                  <li key={s} className="bs-spot bs-spot--empty"><span className="bs-spot__box" /><span className="bs-vh">Empty slot {s}</span></li>
                );
              })}
            </ul>
            <div className="bs-shelf__board" aria-hidden="true" />
          </div>
          <div><Link to="/profile/shelf" className="btn btn-secondary">Edit shelf</Link></div>
        </>
      )}
    </section>
  );
}

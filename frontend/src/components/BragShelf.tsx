import { useEffect, useRef, useState } from "react";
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

export function TrophyIcon({ kind, id, step = 0, size = 32 }: { kind: string; id: string; step?: number; size?: number }) {
  if (kind === "trophy") {
    // Recognition trophy: placeholder art from the canvas. Step 2 adds one spark above the cup, step 3 two.
    const layers = REC_ART[REC_ALIAS[id] ?? id] ?? [];
    return (
      <span className="bs-icon" aria-hidden="true" style={size === 32 ? undefined : { width: size, height: size }}>
        <svg width={size} height={size} viewBox="0 0 16 16" shapeRendering="crispEdges" focusable="false" style={{ display: "block" }}>
          {step >= 2 && <path d={step >= 3 ? REC_SPARK[3] : REC_SPARK[2]} fill="var(--color-primary)" />}
          {layers.map(([fill, d], i) => <path key={i} d={d} fill={fill === "O" ? "var(--bc-outline)" : fill} />)}
        </svg>
      </span>
    );
  }
  if (kind === "buddy") return <span className="bs-icon" aria-hidden="true" style={size === 32 ? undefined : { width: size, height: size }}><BuddySprite id={id} found size={size} /></span>;
  return (
    <span className="bs-icon" aria-hidden="true" style={size === 32 ? undefined : { width: size, height: size }}>
      <svg width={size} height={size} viewBox="0 0 16 16" shapeRendering="crispEdges" focusable="false" style={{ display: "block" }}>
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

// The design draws six spots to a board. A board holds as many spots as fit across the card (at least 3, at most 10);
// a new board is added only when the spots no longer fit on the ones above.
const MIN_CELL = 112;
function useShelfColumns(ready: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [cols, setCols] = useState(6);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setCols(Math.max(3, Math.min(10, Math.floor((el.clientWidth - 20) / MIN_CELL))));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ready]); // the shelf card only exists once the shelf has loaded, so measure again then
  return [ref, cols] as const;
}

/** The member's own shelf on their Profile, as on the design canvas: wallpaper, wooden boards six spots wide, no captions.
 *  Tap (or hover, or focus) an item for its details; the details card can hide or show it. Scrolls after two rows. */
export function BragShelfSection({ shelf, error, onRetry, onHide, busy }: { shelf: Shelf | null; error: string; onRetry: () => void; onHide?: (slot: number, hidden: boolean) => void; busy?: boolean }) {
  const [wallRef, cols] = useShelfColumns(!!shelf);
  const [sel, setSel] = useState<number | null>(null);
  const [hov, setHov] = useState<number | null>(null);
  const bySlot = new Map<number, ShelfItem>((shelf?.items ?? []).map((i) => [i.slot, i]));
  const used = shelf?.items.length ?? 0;
  const rowCount = shelf ? Math.max(1, Math.ceil(shelf.slots / cols)) : 0;
  const tipSlot = sel ?? hov;
  const earnedOn = (it: ShelfItem) => {
    const o = shelf?.owned.find((x) => x.kind === it.kind && x.key === it.key);
    if (!o?.earned_at) return "";
    const d = new Date(o.earned_at);
    return Number.isNaN(d.getTime()) ? "" : `Earned ${d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Manila" })}.`;
  };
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
          <p className="text-muted" style={{ margin: 0 }}>
            {used === 0 ? "Nothing on the shelf yet. Things you earn can go here." : "Visitors can see this shelf. You can hide any item."}
          </p>
          {used > 0 && <p className="text-muted t-body-sm" style={{ margin: 0 }}>Tap an item for details, then hide or show it. {shelf.slots} spots.</p>}
          <div className="bs-wall" ref={wallRef} role="region" aria-label={`Your shelf, ${used} of ${shelf.slots} spots used. Scrolls when it has more than two rows.`} tabIndex={0}
            onKeyDown={(e) => { if (e.key === "Escape") setSel(null); }}>
            {Array.from({ length: rowCount }, (_, r) => (
              <div key={r}>
                <ul className="bs-row" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
                  {Array.from({ length: cols }, (_, c) => {
                    const s = r * cols + c + 1;
                    const open = s <= shelf.slots;
                    const it = open ? bySlot.get(s) : undefined;
                    if (!open) return <li key={s} className="bs-cell bs-cell--off" aria-hidden="true" />;
                    if (!it) return <li key={s} className="bs-cell"><span className="bs-cell__box" aria-hidden="true" /><span className="bs-vh">Empty spot {s}</span></li>;
                    const big = it.kind === "buddy";
                    const tipOn = tipSlot === s;
                    return (
                      <li key={s} className={"bs-cell" + (it.hidden ? " bs-cell--hidden" : "")} onMouseEnter={() => setHov(s)} onMouseLeave={() => setHov(null)}>
                        <TrophyIcon kind={it.kind} id={it.key} step={it.step} size={big ? 96 : 64} />
                        <button type="button" className="bs-cell__btn" aria-expanded={sel === s} aria-label={`${it.name}, ${it.kind === "trophy" ? it.line ?? "" : trophyKindLine(it.kind, it.tier)}${it.hidden ? ", hidden from visitors" : ""}`}
                          onClick={() => setSel(sel === s ? null : s)} onFocus={() => setHov(s)} onBlur={() => setHov(null)} />
                        {tipOn && (
                          <div role="status" className={"bs-tip" + (c < cols / 2 ? " bs-tip--right" : " bs-tip--left")}>
                            <strong>{it.name}</strong>
                            <span className="bs-tip__kind">{(it.kind === "trophy" ? it.line : trophyKindLine(it.kind, it.tier)) + (it.hidden ? " · Hidden from visitors" : "")}</span>
                            {earnedOn(it) && <span>{earnedOn(it)}</span>}
                            {sel === s && onHide && (
                              <div className="bs-tip__actions">
                                <button type="button" className="es-btn" disabled={busy} onClick={() => onHide(it.slot, !it.hidden)}>{it.hidden ? "Show" : "Hide"}</button>
                              </div>
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
                <div className="bs-plank" aria-hidden="true"><span className="bs-plank__top" /><span className="bs-plank__leg bs-plank__leg--l" /><span className="bs-plank__leg bs-plank__leg--r" /></div>
              </div>
            ))}
          </div>
          <div><Link to="/profile/shelf" className="btn btn-secondary">Edit shelf</Link></div>
        </>
      )}
    </section>
  );
}

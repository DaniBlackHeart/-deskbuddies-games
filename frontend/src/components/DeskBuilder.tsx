import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { Link } from "react-router-dom";
import DeskScene, { DESK_W, DESK_H, ItemArt } from "./DeskScene";
import {
  COLS, ROWS, UNIT, DESK_ITEMS, deskItem, deskItemName, partsOf, ownsDeskItem, fits, findFree, companionsOf,
  type Desk, type Placed,
} from "../lib/deskPlacement";
import {
  ITEMS, LOOK_ITEMS, KEYBOARD_COLOURS, WARDROBE_ITEMS, MAX_COMPANIONS, MUG_ON_COASTER, buddyName, type LookSlot,
} from "../lib/deskCatalog";
import { WARDROBE_BUDDIES, canWear } from "../lib/wardrobeArt";

// "Decorate your desk" (canvas board 06b): drag an item onto the grid, or tap an item and then a square.
// The browser only proposes a layout; the desk-save Edge Function checks ownership and placement.

const TRAY_TABS = ["All", "Tech", "Cozy", "Decor", "Buddies", "Desk top"] as const;
export type TrayTab = (typeof TRAY_TABS)[number];

type Props = {
  saved: Desk;
  initial: Desk;
  initialTab: TrayTab;
  initialSelected?: string;
  /** member_items keys. */
  owned: Set<string>;
  /** Set while Desk Finds' "Preview on my desk first" is showing; nothing can be saved. */
  previewName?: string;
  saveOff: boolean;
  onSave: (desk: Desk) => Promise<{ ok: true } | { ok: false; message: string }>;
  onCancel: () => void;
};

type Cell = { x: number; y: number };
type Drag = { id: string; startX: number; startY: number; moved: boolean };

/** How many things differ from the saved desk. */
function countChanges(a: Desk, b: Desk): number {
  const key = (p?: Placed) => (p ? `${p.x},${p.y},${p.rot},${p.flip}` : "");
  const ids = new Set([...a.placed, ...b.placed].map((p) => p.id));
  let n = [...ids].filter((id) => key(a.placed.find((p) => p.id === id)) !== key(b.placed.find((p) => p.id === id))).length;
  if (a.surface !== b.surface) n++;
  if (a.pad !== b.pad) n++;
  n += (["edge_trim", "lamp_shade", "keyboard"] as const).filter((k) => a.looks[k] !== b.looks[k]).length;
  for (const buddy of WARDROBE_BUDDIES) {
    n += (["scarf", "hat", "glasses", "pack"] as const).filter((k) => (a.wardrobe[buddy]?.[k] ?? "") !== (b.wardrobe[buddy]?.[k] ?? "")).length;
  }
  return n;
}

/** The top-left square that centres the item on the pointed cell, kept inside the desk. */
function originFor(id: string, cell: Cell): Cell {
  const it = deskItem(id)!;
  const clamp = (v: number, max: number) => Math.max(0, Math.min(max, v));
  return { x: clamp(cell.x - Math.floor(it.w / 2), COLS - it.w), y: clamp(cell.y - Math.floor(it.h / 2), ROWS - it.h) };
}

const pct = (v: number, of: number) => `${(v / of) * 100}%`;

export default function DeskBuilder({ saved, initial, initialTab, initialSelected, owned, previewName, saveOff, onSave, onCancel }: Props) {
  const [desk, setDesk] = useState<Desk>(initial);
  const [history, setHistory] = useState<Desk[]>([]);
  const [tab, setTab] = useState<TrayTab>(initialTab);
  const [selected, setSelected] = useState<string>(initialSelected ?? "");
  const [holding, setHolding] = useState("");
  const [hover, setHover] = useState<Cell | null>(null);
  const [dragId, setDragId] = useState("");
  const [blocked, setBlocked] = useState("");
  const [saving, setSaving] = useState(false);
  const board = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  /** A finished drag is followed by a click on the same button; that click must do nothing. */
  const skipClick = useRef(false);
  const focusPlaced = useRef("");

  const changes = countChanges(desk, saved);
  const sel = desk.placed.find((p) => p.id === selected);
  const selItem = sel ? deskItem(sel.id) : undefined;
  const buddyCount = desk.placed.filter((p) => p.id.startsWith("buddy:")).length;

  const change = (next: Desk) => {
    setHistory((h) => [...h.slice(-49), desk]);
    setDesk({ ...next, companions: companionsOf(next.placed) });
  };

  const usedBy = (id: string) => desk.placed.find((p) => partsOf(p.id).some((k) => partsOf(id).includes(k)));

  const lockedMessage = (id: string) => {
    if (id.startsWith("buddy:")) return "That buddy hasn't been found yet. Buddies are found through milestones and the shop.";
    if (id === "find:" + MUG_ON_COASTER.key) return "A mug on a coaster needs both the tea mug and the coaster set. You can buy them in Desk Finds.";
    if (id.startsWith("find:")) return `You don't have the ${deskItemName(id).toLowerCase()} yet. You can buy it in Desk Finds, and then it will be here.`;
    return `${deskItemName(id)} isn't yours yet. It unlocks through a milestone or a Challenge reward.`;
  };
  const fullMessage = `Your desk has room for ${MAX_COMPANIONS} buddies for now. Put one away to seat another.`;

  /** Puts an item at x,y (moving it if it is already there). Returns false, with a reason, if it can't go there. */
  const putAt = (id: string, at: Cell, moveMessage = "That spot is taken. Try another one."): boolean => {
    const current = desk.placed.find((p) => p.id === id);
    if (!current && id.startsWith("buddy:") && buddyCount >= MAX_COMPANIONS) {
      setBlocked(fullMessage);
      return false;
    }
    // The mug, coaster and the pair share items: placing one lets go of the others.
    const others = desk.placed.filter((p) => p.id === id || !partsOf(p.id).some((k) => partsOf(id).includes(k)));
    if (!fits(others, id, at.x, at.y)) {
      setBlocked(moveMessage);
      return false;
    }
    setBlocked("");
    if (current && current.x === at.x && current.y === at.y) return true;
    change({ ...desk, placed: current ? others.map((p) => (p.id === id ? { ...p, ...at } : p)) : [...others, { id, ...at, rot: 0, flip: false }] });
    return true;
  };

  const placeAnywhere = (id: string) => {
    const others = desk.placed.filter((p) => !partsOf(p.id).some((k) => partsOf(id).includes(k)));
    const at = findFree(others, id);
    if (!at) {
      setBlocked("There's no room for that right now. Move or put away something first.");
      return;
    }
    if (putAt(id, at)) {
      setSelected(id);
      focusPlaced.current = id;
    }
  };

  useEffect(() => {
    if (!focusPlaced.current) return;
    board.current?.querySelector<HTMLButtonElement>(`[data-item="${focusPlaced.current}"]`)?.focus();
    focusPlaced.current = "";
  }, [desk]);

  const cellAt = (clientX: number, clientY: number): Cell | null => {
    const r = board.current?.getBoundingClientRect();
    if (!r || clientX < r.left || clientX >= r.right || clientY < r.top || clientY >= r.bottom) return null;
    return { x: Math.floor(((clientX - r.left) / r.width) * COLS), y: Math.floor(((clientY - r.top) / r.height) * ROWS) };
  };

  // Mouse and pen can drag; fingers tap, so that swiping still scrolls the page.
  const startDrag = (id: string) => (e: ReactPointerEvent) => {
    // An item already on the desk can always be moved (that includes a Desk Finds preview).
    if (e.pointerType === "touch" || e.button !== 0 || (!ownsDeskItem(id, owned) && !desk.placed.some((p) => p.id === id))) return;
    drag.current = { id, startX: e.clientX, startY: e.clientY, moved: false };
    skipClick.current = false;
  };

  // The window listeners read the latest desk through this ref.
  const drop = useRef<(id: string, cell: Cell | null) => void>(() => {});
  drop.current = (id, cell) => {
    if (!cell) return;
    if (putAt(id, originFor(id, cell))) {
      setSelected(id);
      setHolding("");
    }
  };

  useEffect(() => {
    const move = (e: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      if (!d.moved && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 6) return;
      d.moved = true;
      setDragId(d.id);
      setHover(cellAt(e.clientX, e.clientY));
    };
    const up = (e: PointerEvent) => {
      const d = drag.current;
      drag.current = null;
      if (!d || !d.moved) return;
      skipClick.current = true;
      setTimeout(() => (skipClick.current = false), 0);
      setDragId("");
      setHover(null);
      drop.current(d.id, cellAt(e.clientX, e.clientY));
    };
    const stop = () => {
      drag.current = null;
      setDragId("");
      setHover(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", stop);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", stop);
    };
  }, []);

  const tapBoard = (clientX: number, clientY: number) => {
    const cell = cellAt(clientX, clientY);
    const id = holding || (sel ? sel.id : "");
    if (!cell || !id) return;
    if (putAt(id, originFor(id, cell))) {
      setSelected(id);
      setHolding("");
    }
  };

  const nudge = (dx: number, dy: number) => {
    if (!sel) return;
    putAt(sel.id, { x: sel.x + dx, y: sel.y + dy }, "It can't go that way. There's an edge or another item there.");
  };
  const alter = (patch: Partial<Placed>) => {
    if (!sel) return;
    change({ ...desk, placed: desk.placed.map((p) => (p.id === sel.id ? { ...p, ...patch } : p)) });
  };
  const putAway = (id: string) => {
    change({ ...desk, placed: desk.placed.filter((p) => p.id !== id) });
    setSelected("");
    setBlocked("");
  };

  const itemKeys = (id: string) => (e: KeyboardEvent) => {
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (arrows[e.key] && selected === id) {
      e.preventDefault();
      nudge(...arrows[e.key]);
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      putAway(id);
    } else if (e.key === "Escape") {
      setSelected("");
    }
  };

  const pickTile = (id: string, byKeyboard: boolean) => {
    if (skipClick.current) return;
    if (!ownsDeskItem(id, owned)) {
      setHolding("");
      setBlocked(lockedMessage(id));
      return;
    }
    setBlocked("");
    const on = usedBy(id);
    if (on) {
      setHolding("");
      setSelected(on.id);
      return;
    }
    if (id.startsWith("buddy:") && buddyCount >= MAX_COMPANIONS) {
      setBlocked(fullMessage);
      return;
    }
    setSelected("");
    if (byKeyboard) placeAnywhere(id);
    else setHolding(holding === id ? "" : id);
  };

  const undo = () => {
    const prev = history[history.length - 1];
    if (!prev) return;
    setDesk(prev);
    setHistory(history.slice(0, -1));
    setBlocked("");
  };

  const save = async () => {
    setSaving(true);
    const res = await onSave(desk);
    setSaving(false);
    if (!res.ok) setBlocked(res.message);
  };

  const styleLook = (slot: LookSlot, value: string) => {
    if (value && !owned.has("find:" + LOOK_ITEMS[slot].key)) {
      setBlocked(`You don't have the ${LOOK_ITEMS[slot].name.toLowerCase()} yet. You can buy it in Desk Finds, and then it will be here.`);
      return;
    }
    setBlocked("");
    change({ ...desk, looks: { ...desk.looks, [slot]: value } });
  };
  const styleSlot = (slot: "surface" | "pad", id: string) => {
    const item = ITEMS[slot].find((i) => i.id === id)!;
    if (!item.open && !owned.has(`${slot}:${id}`)) {
      setBlocked(`${item.name} isn't yours yet. It unlocks through a milestone or a Challenge reward.`);
      return;
    }
    setBlocked("");
    change({ ...desk, [slot]: id });
  };
  /** An item is owned once, so it is worn by one buddy at a time. */
  const toggleWear = (buddy: string, slot: "scarf" | "hat" | "glasses" | "pack", key: string) => {
    const wearing = desk.wardrobe[buddy]?.[slot] === key;
    const next: Desk["wardrobe"] = {};
    for (const [b, w] of Object.entries(desk.wardrobe)) {
      const copy = { ...w };
      if (copy[slot] === key) delete copy[slot];
      next[b] = copy;
    }
    if (wearing) delete next[buddy]?.[slot];
    else next[buddy] = { ...next[buddy], [slot]: key };
    for (const b of Object.keys(next)) if (Object.keys(next[b]).length === 0) delete next[b];
    change({ ...desk, wardrobe: next });
  };

  const active = dragId || holding;
  const ghost = active && hover ? originFor(active, hover) : null;
  const ghostOk = ghost ? fits(desk.placed.filter((p) => p.id === active || !partsOf(p.id).some((k) => partsOf(active).includes(k))), active, ghost.x, ghost.y) : false;

  const hint = holding
    ? `Tap a spot on the desk to place ${deskItemName(holding)}.`
    : sel
      ? `${deskItemName(sel.id)}: drag it or tap a spot to move it, or use the arrows.`
      : "Drag an item onto your desk, or tap it and then tap a spot. Tap an item on the desk to change it.";

  const inTab = DESK_ITEMS.filter((i) => (tab === "All" ? true : tab === "Desk top" ? i.under : i.cat === tab));
  const unfound = inTab.filter((i) => i.cat === "Buddies" && !ownsDeskItem(i.id, owned)).length;
  const tiles = inTab
    .filter((i) => !(i.cat === "Buddies" && !ownsDeskItem(i.id, owned)))
    .map((i) => ({ item: i, own: ownsDeskItem(i.id, owned) }))
    .sort((a, b) => Number(b.own) - Number(a.own));

  const dressable = WARDROBE_BUDDIES.filter((b) => owned.has("companion:" + b)).flatMap((b) => {
    const things = WARDROBE_ITEMS.filter((w) => w.ready && canWear(b, w.slot) && (owned.has("find:" + w.key) || desk.wardrobe[b]?.[w.slot] === w.key));
    return things.length ? [{ buddy: b, things }] : [];
  });

  const chip = (label: string, on: boolean, locked: boolean, pick: () => void) => (
    <button key={label} type="button" className={"md-seg" + (on ? " md-seg--on" : "") + (locked ? " md-seg--locked" : "")} aria-pressed={on} onClick={pick}>
      {locked ? "🔒 " : ""}
      {label}
    </button>
  );

  return (
    <section className="dk" aria-labelledby="dk-h">
      <div className="dk-head">
        <div className="dk-head__text">
          <h2 id="dk-h" className="md-h2">Decorate your desk</h2>
          <div className="dk-hint">
            <span role="status" aria-live="polite">{hint}</span>
            {holding && <button type="button" className="dk-btn" onClick={() => setHolding("")}>Never mind</button>}
          </div>
        </div>
        <div className="md-actions">
          <button type="button" className="btn btn-secondary" onClick={undo} disabled={history.length === 0 || saving}>Undo</button>
          <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={saving}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={changes === 0 || saving || saveOff || !!previewName}>
            {saving ? "Saving…" : changes > 0 ? `Save ${changes} ${changes === 1 ? "change" : "changes"}` : "Nothing to save yet"}
          </button>
        </div>
      </div>

      {previewName && (
        <p className="dk-preview">
          <strong>Preview.</strong> This is {previewName} on your desk. You don’t have it yet, so nothing here can be saved. <Link to="/deskfinds">Back to Desk Finds</Link>
        </p>
      )}

      <div className="dk-cols">
        <div className="dk-main">
          <div className="dk-stick">
          <div className="card dk-boardcard">
            <div className="dk-frame">
              <div
                ref={board}
                className={"dk-board" + (active || sel ? " dk-board--aiming" : "")}
                onClick={(e) => {
                  if (!skipClick.current && !(e.target as HTMLElement).closest("button")) tapBoard(e.clientX, e.clientY);
                }}
                onPointerMove={(e) => {
                  if (holding && e.pointerType !== "touch") setHover(cellAt(e.clientX, e.clientY));
                }}
                onPointerLeave={() => holding && setHover(null)}
              >
                <DeskScene desk={desk} alt="Your desk, seen from above" className="dk-art" />
                <div className="dk-grid" aria-hidden="true" />
                {desk.placed.map((p) => {
                  const it = deskItem(p.id)!;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      data-item={p.id}
                      className={"dk-spot" + (p.id === selected ? " dk-spot--on" : "") + (it.under ? " dk-spot--under" : "")}
                      style={{ left: pct(p.x, COLS), top: pct(p.y, ROWS), width: pct(it.w, COLS), height: pct(it.h, ROWS) }}
                      aria-pressed={p.id === selected}
                      aria-label={`${deskItemName(p.id)}, column ${p.x + 1}, row ${p.y + 1}. ${p.id === selected ? "Arrow keys move it, Delete puts it away." : "Select to move it."}`}
                      title={deskItemName(p.id)}
                      onPointerDown={startDrag(p.id)}
                      onKeyDown={itemKeys(p.id)}
                      onClick={(e) => {
                        if (skipClick.current) return;
                        // Holding something else: a tap here is a tap on the desk (it may sit on a mat).
                        if (holding && e.detail !== 0) return tapBoard(e.clientX, e.clientY);
                        // A selected mat covers a big area: tapping it moves it rather than doing nothing.
                        if (p.id === selected && e.detail !== 0) return tapBoard(e.clientX, e.clientY);
                        setHolding("");
                        setBlocked("");
                        setSelected(p.id);
                      }}
                    />
                  );
                })}
                {ghost && (
                  <div
                    aria-hidden="true"
                    className={"dk-ghost" + (ghostOk ? "" : " dk-ghost--no")}
                    style={{ left: pct(ghost.x, COLS), top: pct(ghost.y, ROWS), width: pct(deskItem(active)!.w, COLS), height: pct(deskItem(active)!.h, ROWS) }}
                  />
                )}
              </div>
            </div>
            <span className="dk-front" aria-hidden="true">FRONT OF DESK · YOU SIT HERE</span>
            <p className="dk-note text-muted">
              Turns a quarter at a time: sticky notes, pen cup, coasters, record player. Flips left to right: lamp, aquarium, mug, cactus. Everything else faces you and only moves.
            </p>
          </div>

          {sel && selItem && (
            <div className="dk-sel" role="group" aria-label="Selected item">
              <strong className="dk-sel__name">{deskItemName(sel.id)}</strong>
              <div className="dk-sel__tools">
                <span className="dk-sel__arrows" role="group" aria-label="Nudge one square">
                  <button type="button" className="dk-btn dk-btn--sq" aria-label="Nudge left" onClick={() => nudge(-1, 0)}>←</button>
                  <button type="button" className="dk-btn dk-btn--sq" aria-label="Nudge up" onClick={() => nudge(0, -1)}>↑</button>
                  <button type="button" className="dk-btn dk-btn--sq" aria-label="Nudge down" onClick={() => nudge(0, 1)}>↓</button>
                  <button type="button" className="dk-btn dk-btn--sq" aria-label="Nudge right" onClick={() => nudge(1, 0)}>→</button>
                </span>
                {selItem.motion === "turn" && <button type="button" className="dk-btn" aria-label="Turn a quarter" onClick={() => alter({ rot: (sel.rot + 1) % 4 })}>Rotate</button>}
                {selItem.motion === "flip" && <button type="button" className="dk-btn" aria-label="Flip left to right" onClick={() => alter({ flip: !sel.flip })}>Flip</button>}
                <button type="button" className="dk-btn" onClick={() => putAway(sel.id)}>Put away</button>
                <button type="button" className="dk-btn dk-btn--main" onClick={() => setSelected("")}>Done</button>
              </div>
            </div>
          )}
          </div>
        </div>

        <section className="card dk-tray" aria-labelledby="dk-tray-h">
          <h2 id="dk-tray-h" className="md-h2">Your items</h2>
          <div className="md-chips" role="group" aria-label="Category">
            {TRAY_TABS.map((t) => (
              <button key={t} type="button" className={"md-seg" + (t === tab ? " md-seg--on" : "")} aria-pressed={t === tab} onClick={() => { setTab(t); setBlocked(""); }}>{t}</button>
            ))}
          </div>

          <div role="status" aria-live="polite">
            {blocked && (
              <p className="md-blocked">
                {blocked} <Link to="/deskfinds" style={{ fontWeight: 700 }}>See Desk Finds</Link>
              </p>
            )}
          </div>

          {tab === "Desk top" && (
            <div className="dk-styles">
              <span className="md-eyebrow">DESK SURFACE</span>
              <div className="md-chips">{ITEMS.surface.map((i) => chip(i.name.replace(" (placeholder)", ""), desk.surface === i.id, !i.open && !owned.has("surface:" + i.id), () => styleSlot("surface", i.id)))}</div>
              <span className="md-eyebrow">MOUSEPAD COLOUR</span>
              <div className="md-chips">{ITEMS.pad.map((i) => chip(i.name.replace(" (placeholder)", "").replace(" mousepad", ""), desk.pad === i.id, !i.open && !owned.has("pad:" + i.id), () => styleSlot("pad", i.id)))}</div>
              <span className="md-eyebrow">LOOKS FROM DESK FINDS</span>
              <div className="md-chips">
                {(["edge_trim", "lamp_shade"] as const).map((k) =>
                  chip(LOOK_ITEMS[k].name, !!desk.looks[k], !desk.looks[k] && !owned.has("find:" + LOOK_ITEMS[k].key), () => styleLook(k, desk.looks[k] ? "" : LOOK_ITEMS[k].key)),
                )}
                {KEYBOARD_COLOURS.map((c) =>
                  chip(`${c.name} keyboard`, desk.looks.keyboard === c.id, desk.looks.keyboard !== c.id && !owned.has("find:" + LOOK_ITEMS.keyboard.key), () => styleLook("keyboard", desk.looks.keyboard === c.id ? "" : c.id)),
                )}
              </div>
              <span className="md-eyebrow">DESK MATS</span>
            </div>
          )}

          <div className="dk-tiles">
            {tiles.map(({ item, own }) => {
              const on = usedBy(item.id);
              const state = !own ? "Not owned yet" : holding === item.id ? "Tap a spot" : on ? "On your desk" : "Tap to use";
              return (
                <button
                  key={item.id}
                  type="button"
                  className={"dk-tile" + (holding === item.id || (on && on.id === selected) ? " dk-tile--on" : "") + (own ? "" : " dk-tile--locked")}
                  aria-pressed={holding === item.id}
                  onPointerDown={on ? undefined : startDrag(item.id)}
                  onClick={(e) => pickTile(item.id, e.detail === 0)}
                >
                  <svg className="dk-tile__art" viewBox={`0 0 ${item.w * UNIT} ${item.h * UNIT}`} shapeRendering="crispEdges" aria-hidden="true" focusable="false">
                    <ItemArt id={item.id} desk={desk} />
                  </svg>
                  <span className="dk-tile__size">
                    {item.w}×{item.h}
                    {item.motion === "turn" ? " · turns" : item.motion === "flip" ? " · flips" : ""}
                  </span>
                  <span className="dk-tile__name">{deskItemName(item.id)}</span>
                  <span className="dk-tile__state">{state}</span>
                </button>
              );
            })}
          </div>
          {unfound > 0 && <p className="text-muted t-body-sm">{unfound} {unfound === 1 ? "buddy" : "buddies"} not found yet.</p>}

          {tab === "Buddies" && (
            <div className="dk-styles">
              <span className="md-eyebrow">WARDROBE</span>
              {dressable.length === 0 && <p className="text-muted t-body-sm" style={{ margin: 0 }}>Scarves, hats, glasses and backpacks from Desk Finds show up here once you have one.</p>}
              {dressable.map(({ buddy, things }) => (
                <div key={buddy}>
                  <strong className="t-body-sm">{buddyName(buddy)}</strong>
                  <div className="md-chips">{things.map((w) => chip(w.name, desk.wardrobe[buddy]?.[w.slot] === w.key, false, () => toggleWear(buddy, w.slot, w.key)))}</div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
      <p className="sr-only">The desk is {DESK_W / UNIT} squares wide and {DESK_H / UNIT} squares deep.</p>
    </section>
  );
}

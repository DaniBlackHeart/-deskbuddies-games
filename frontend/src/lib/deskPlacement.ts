// Free placement on the desk (canvas board 06b): a 24 x 16 grid, one unit = 8 art pixels.
// This file is the browser's copy of the rules; supabase/functions/_shared/deskPlacement.ts is the
// one that decides what may be saved. Keep sizes, motions and ids in step.
//
// An item id is the member_items key that proves ownership ("monitor:basic", "find:pen_cup"),
// except buddies, which are "buddy:<id>" (owned as "companion:<id>").

import {
  BUDDIES, ITEMS, DECOR_SLOTS, MAX_COMPANIONS, MUG_ON_COASTER, DEFAULT_LAYOUT,
  cleanDecor, cleanLooks, cleanWardrobe, type Looks, type Wardrobe, type Slot,
} from "./deskCatalog";

export const COLS = 24;
export const ROWS = 16;
export const UNIT = 8;

export type Placed = { id: string; x: number; y: number; rot: number; flip: boolean };
export type Desk = { surface: string; pad: string; placed: Placed[]; looks: Looks; wardrobe: Wardrobe; companions: string[] };

export type Motion = "turn" | "flip" | "fixed";
export type Category = "Tech" | "Cozy" | "Decor" | "Buddies";
export type DeskItemDef = { id: string; name: string; cat: Category; w: number; h: number; motion: Motion; under?: boolean; art?: string; color: string };

const def = (id: string, name: string, cat: Category, w: number, h: number, motion: Motion = "fixed", extra: Partial<DeskItemDef> = {}): DeskItemDef =>
  ({ id, name, cat, w, h, motion, color: "#C9BCA8", ...extra });

export const DESK_ITEMS: DeskItemDef[] = [
  def("monitor:basic", "Basic monitor", "Tech", 9, 6, "fixed", { art: "monitor" }),
  def("monitor:wide", "Wide monitor (placeholder)", "Tech", 10, 6, "fixed", { color: "#7E8FA0" }),
  def("extra:land", "Extra monitor, landscape (placeholder)", "Tech", 6, 4, "fixed", { color: "#7E8FA0" }),
  def("extra:port", "Extra monitor, portrait (placeholder)", "Tech", 4, 6, "fixed", { color: "#8A9BAA" }),
  def("keyboard:full", "Full-size keyboard, 100%", "Tech", 8, 3, "fixed", { art: "keyboard" }),
  def("keyboard:k80", "80% keyboard (placeholder)", "Tech", 7, 3, "fixed", { color: "#C9D4C2" }),
  def("keyboard:k75", "75% keyboard (placeholder)", "Tech", 7, 3, "fixed", { color: "#E8C9BE" }),
  def("keyboard:k60", "60% keyboard (placeholder)", "Tech", 6, 3, "fixed", { color: "#BFC8D6" }),
  def("mouse:wired", "Wired mouse", "Tech", 4, 4, "fixed", { art: "mouse" }),
  def("mouse:wireless", "Wireless mouse (placeholder)", "Tech", 4, 4, "fixed", { color: "#CFC8BC" }),
  def("lamp:starter", "Small desk lamp", "Cozy", 4, 5, "flip", { art: "lamp" }),
  def("lamp:mushroom", "Mushroom lamp (placeholder)", "Cozy", 4, 5, "flip", { color: "#E8A598" }),
  def("mat:felt", "Felt desk mat (placeholder)", "Cozy", 10, 5, "fixed", { under: true, color: "#9A8F86" }),
  def("find:cozy_desk_mat", "Cozy desk mat", "Cozy", 10, 5, "fixed", { under: true, art: "mat" }),
  def("find:tea_mug_with_steam", "Tea mug with steam", "Cozy", 2, 2, "flip", { art: "tea_mug_with_steam" }),
  def("find:coaster_set", "Coaster set", "Cozy", 2, 2, "turn", { art: "coaster_set" }),
  def("find:mug_on_coaster", "Mug on coaster", "Cozy", 2, 2, "flip", { art: "mug_on_coaster" }),
  def("find:snack_tin", "Snack tin", "Cozy", 2, 2, "fixed", { art: "snack_tin" }),
  def("find:fern_pot", "Fern pot", "Cozy", 2, 2, "fixed", { art: "fern_pot" }),
  def("find:mini_cactus", "Mini cactus", "Decor", 2, 2, "flip", { art: "mini_cactus" }),
  def("find:pen_cup", "Pen cup", "Decor", 2, 2, "turn", { art: "pen_cup" }),
  def("find:sticky_note_stack", "Sticky-note stack", "Decor", 2, 2, "turn", { art: "sticky_note_stack" }),
  def("find:mini_aquarium", "Mini aquarium", "Decor", 4, 4, "flip", { art: "aquarium" }),
  def("find:record_player", "Record player", "Decor", 4, 4, "turn", { art: "record" }),
  ...BUDDIES.map((b) => def("buddy:" + b.id, b.name, "Buddies", 4, 4)),
];

const BY_ID = new Map(DESK_ITEMS.map((i) => [i.id, i]));
export const deskItem = (id: string): DeskItemDef | undefined => BY_ID.get(id);
export const deskItemName = (id: string) => BY_ID.get(id)?.name.replace(" (placeholder)", "") ?? id;

/** The single items an id uses up: the mug-on-coaster pair uses both, so neither can be placed twice. */
export function partsOf(id: string): string[] {
  return id === "find:" + MUG_ON_COASTER.key ? MUG_ON_COASTER.parts.map((p) => "find:" + p) : [id];
}

/** `owned` holds member_items keys. Starter and open-to-all items need no row. */
export function ownsDeskItem(id: string, owned: Set<string>): boolean {
  if (id.startsWith("buddy:")) return owned.has("companion:" + id.slice(6));
  if (id.startsWith("find:")) return partsOf(id).every((p) => owned.has(p));
  const [slot, item] = id.split(":");
  return !!ITEMS[slot as Slot]?.find((i) => i.id === item)?.open || owned.has(id);
}

const overlaps = (a: Placed, ad: DeskItemDef, b: Placed, bd: DeskItemDef) =>
  a.x < b.x + bd.w && a.x + ad.w > b.x && a.y < b.y + bd.h && a.y + ad.h > b.y;

/** Whether `id` can sit at x,y. Mats are an "under" layer: things may sit on them, but not another mat. */
export function fits(placed: Placed[], id: string, x: number, y: number): boolean {
  const it = BY_ID.get(id);
  if (!it || x < 0 || y < 0 || x + it.w > COLS || y + it.h > ROWS) return false;
  const me = { id, x, y, rot: 0, flip: false };
  return !placed.some((p) => {
    if (p.id === id) return false;
    const o = BY_ID.get(p.id);
    return !!o && !!o.under === !!it.under && overlaps(me, it, p, o);
  });
}

/** The free square closest to where we would like it, or null if the desk is full. */
export function findFree(placed: Placed[], id: string, x = 10, y = 7): { x: number; y: number } | null {
  let best: { x: number; y: number; d: number } | null = null;
  for (let cy = 0; cy < ROWS; cy++) {
    for (let cx = 0; cx < COLS; cx++) {
      const d = (cx - x) ** 2 + (cy - y) ** 2;
      if ((!best || d < best.d) && fits(placed, id, cx, cy)) best = { x: cx, y: cy, d };
    }
  }
  return best ? { x: best.x, y: best.y } : null;
}

/** Adds an item near a preferred square. Returns the list unchanged if there is no room or it is already there. */
export function addNear(placed: Placed[], id: string, x?: number, y?: number): Placed[] {
  if (placed.some((p) => partsOf(p.id).some((k) => partsOf(id).includes(k)))) return placed;
  const at = findFree(placed, id, x, y);
  return at ? [...placed, { id, ...at, rot: 0, flip: false }] : placed;
}

/** Keeps only known items that are inside the desk, not doubled and not overlapping. */
export function cleanPlaced(raw: unknown): Placed[] {
  const out: Placed[] = [];
  const used = new Set<string>();
  if (!Array.isArray(raw)) return out;
  for (const r of raw) {
    const p = (r ?? {}) as Record<string, unknown>;
    const it = typeof p.id === "string" ? BY_ID.get(p.id) : undefined;
    if (!it || !Number.isInteger(p.x) || !Number.isInteger(p.y)) continue;
    const x = p.x as number;
    const y = p.y as number;
    if (partsOf(it.id).some((k) => used.has(k)) || !fits(out, it.id, x, y)) continue;
    if (it.cat === "Buddies" && out.filter((o) => o.id.startsWith("buddy:")).length >= MAX_COMPANIONS) continue;
    partsOf(it.id).forEach((k) => used.add(k));
    out.push({
      id: it.id, x, y,
      rot: it.motion === "turn" && [1, 2, 3].includes(p.rot as number) ? (p.rot as number) : 0,
      flip: it.motion === "flip" && p.flip === true,
    });
  }
  return out;
}

// Where a desk saved before free placement lands on the grid (matching the old picture's spots).
const OLD_DECOR_AT: Record<string, [number, number]> = { d1: [21, 5], d2: [21, 8], d3: [5, 2], d4: [5, 5], d5: [8, 13], d6: [12, 13] };
const OLD_BUDDY_AT: [number, number][] = [[19, 0], [1, 12], [19, 12], [5, 12]];

/** Carries a slot-based desk over to the grid: the same items, in roughly the same places. */
function fromSlots(r: Record<string, unknown>, mat: string): Placed[] {
  let out: Placed[] = [];
  const slot = (s: Slot) => {
    const v = r[s];
    return typeof v === "string" && ITEMS[s].some((i) => i.id === v) ? v : (DEFAULT_LAYOUT[s] as string);
  };
  const add = (id: string, x: number, y: number) => { out = addNear(out, id, x, y); };
  add("monitor:" + slot("monitor"), 8, 0);
  add("lamp:" + slot("lamp"), 1, 0);
  if (slot("mat") === "felt") add("mat:felt", 6, 7);
  if (mat) add("find:cozy_desk_mat", 6, 7);
  add("keyboard:" + slot("keyboard"), 7, 8);
  add("mouse:" + slot("mouse"), 17, 7);
  if (slot("extra") !== "none") add("extra:" + slot("extra"), 17, 0);
  const decor = cleanDecor(r.decor);
  if (decor.show) add("find:" + decor.show, 1, 8);
  for (const d of DECOR_SLOTS) if (decor[d]) add("find:" + decor[d], OLD_DECOR_AT[d][0], OLD_DECOR_AT[d][1]);
  const buddies = Array.isArray(r.companions) ? r.companions.filter((c): c is string => typeof c === "string") : [];
  buddies.slice(0, MAX_COMPANIONS).forEach((b, i) => add("buddy:" + b, ...OLD_BUDDY_AT[i]));
  return out;
}

export const companionsOf = (placed: Placed[]) => placed.filter((p) => p.id.startsWith("buddy:")).map((p) => p.id.slice(6));

/**
 * Any stored layout (old slots or new grid) as a desk to draw. Pass `owned` for the member's own desk,
 * so something that was refunded or taken back stops showing.
 */
export function deskFrom(raw: unknown, owned?: Set<string>): Desk {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const looks = cleanLooks(r.looks);
  let placed = Array.isArray(r.placed) ? cleanPlaced(r.placed) : fromSlots(r, looks.mat);
  if (owned) placed = placed.filter((p) => ownsDeskItem(p.id, owned));
  const pick = (s: "surface" | "pad") => (typeof r[s] === "string" && ITEMS[s].some((i) => i.id === r[s]) ? (r[s] as string) : DEFAULT_LAYOUT[s]);
  return {
    surface: pick("surface"),
    pad: pick("pad"),
    placed,
    looks: { ...looks, mat: "" }, // the cozy mat is a placeable item now
    wardrobe: cleanWardrobe(r.wardrobe),
    companions: companionsOf(placed),
  };
}

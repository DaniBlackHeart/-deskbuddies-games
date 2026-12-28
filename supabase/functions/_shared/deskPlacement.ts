// Free placement rules for desk-save and member-profile. Mirror of frontend/src/lib/deskPlacement.ts
// (which adds names and art). If you add an item or change a size, change both.

import { BUDDIES, MAX_COMPANIONS, MUG_ON_COASTER_PARTS } from "./deskCatalog.ts";

export const COLS = 24;
export const ROWS = 16;

type Motion = "turn" | "flip" | "fixed";
type Def = { w: number; h: number; motion: Motion; under?: boolean };

export const DESK_ITEMS: Record<string, Def> = {
  "monitor:basic": { w: 9, h: 6, motion: "fixed" },
  "monitor:wide": { w: 10, h: 6, motion: "fixed" },
  "extra:land": { w: 6, h: 4, motion: "fixed" },
  "extra:port": { w: 4, h: 6, motion: "fixed" },
  "keyboard:full": { w: 8, h: 3, motion: "fixed" },
  "keyboard:k80": { w: 7, h: 3, motion: "fixed" },
  "keyboard:k75": { w: 7, h: 3, motion: "fixed" },
  "keyboard:k60": { w: 6, h: 3, motion: "fixed" },
  "mouse:wired": { w: 4, h: 4, motion: "fixed" },
  "mouse:wireless": { w: 4, h: 4, motion: "fixed" },
  "lamp:starter": { w: 4, h: 5, motion: "flip" },
  "lamp:mushroom": { w: 4, h: 5, motion: "flip" },
  "mat:felt": { w: 10, h: 5, motion: "fixed", under: true },
  "find:cozy_desk_mat": { w: 10, h: 5, motion: "fixed", under: true },
  "find:tea_mug_with_steam": { w: 2, h: 2, motion: "flip" },
  "find:coaster_set": { w: 2, h: 2, motion: "turn" },
  "find:mug_on_coaster": { w: 2, h: 2, motion: "flip" },
  "find:snack_tin": { w: 2, h: 2, motion: "fixed" },
  "find:fern_pot": { w: 2, h: 2, motion: "fixed" },
  "find:mini_cactus": { w: 2, h: 2, motion: "flip" },
  "find:pen_cup": { w: 2, h: 2, motion: "turn" },
  "find:sticky_note_stack": { w: 2, h: 2, motion: "turn" },
  "find:mini_aquarium": { w: 4, h: 4, motion: "flip" },
  "find:record_player": { w: 4, h: 4, motion: "turn" },
  ...Object.fromEntries(BUDDIES.map((b) => ["buddy:" + b, { w: 4, h: 4, motion: "fixed" as Motion }])),
};

export type Placed = { id: string; x: number; y: number; rot: number; flip: boolean };

export const partsOf = (id: string): string[] => (id === "find:mug_on_coaster" ? MUG_ON_COASTER_PARTS.map((p) => "find:" + p) : [id]);

/**
 * Checks a list of placed items. Returns the cleaned list, or why it is refused: unknown item, off the desk,
 * overlapping, the same thing twice, or too many buddies. Ownership is checked by the caller.
 */
export function checkPlaced(raw: unknown): { placed: Placed[] } | { error: string } {
  if (!Array.isArray(raw)) return { error: "placed must be a list" };
  if (raw.length > Object.keys(DESK_ITEMS).length) return { error: "Too many things on the desk" };
  const placed: Placed[] = [];
  const used = new Set<string>();
  for (const r of raw) {
    const p = (r ?? {}) as Record<string, unknown>;
    const id = typeof p.id === "string" && Object.hasOwn(DESK_ITEMS, p.id) ? p.id : "";
    if (!id) return { error: "Unknown desk item" };
    const it = DESK_ITEMS[id];
    const x = p.x as number;
    const y = p.y as number;
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x + it.w > COLS || y + it.h > ROWS) {
      return { error: "Something is off the edge of the desk" };
    }
    if (partsOf(id).some((k) => used.has(k))) return { error: "That item is already on your desk" };
    const hit = placed.some((o) => {
      const od = DESK_ITEMS[o.id];
      return !!od.under === !!it.under && x < o.x + od.w && x + it.w > o.x && y < o.y + od.h && y + it.h > o.y;
    });
    if (hit) return { error: "Two items are overlapping" };
    partsOf(id).forEach((k) => used.add(k));
    placed.push({
      id, x, y,
      rot: it.motion === "turn" && [1, 2, 3].includes(p.rot as number) ? (p.rot as number) : 0,
      flip: it.motion === "flip" && p.flip === true,
    });
  }
  if (placed.filter((p) => p.id.startsWith("buddy:")).length > MAX_COMPANIONS) {
    return { error: `At most ${MAX_COMPANIONS} buddies fit on your desk for now` };
  }
  return { placed };
}

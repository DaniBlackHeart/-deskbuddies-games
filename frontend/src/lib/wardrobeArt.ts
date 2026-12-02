// Buddy wardrobe fitting (Desk Finds). The desk pictures are pre-drawn scenes (160x112), and a buddy
// there is smaller than the 32x32 sprite the item-art anchors were written for, so each buddy is
// fitted by hand to its scene. Coordinates are scene pixels. Only fitted buddies appear here; add a
// buddy only after checking it on the real picture, and add it to WARDROBE_BUDDIES on the server too.
// Placeholder art, in the colours of the Tiny scarf item (sage and cream stripes).

import type { Wear } from "./deskCatalog";

export type WearLayer = [fill: string, d: string][];
const OUT = "var(--spO,#4A3228)";
const SAGE = "#8FA98A";
const CREAM = "#F6EBD9";
const rect = (x: number, y: number, w: number, h: number) => `M${x} ${y}h${w}v${h}h-${w}z`;

/** Paper Pal sits at x 123..138, y 11..32 in scene-paper.png; the mouth is rows 21-22. */
function paperScarf(): WearLayer {
  const stripes = (y: number, flip: boolean) => {
    let sage = "";
    let cream = "";
    for (let i = 0; i < 8; i++) {
      const on = (i % 2 === 0) !== flip;
      if (on) sage += rect(123 + i * 2, y, 2, 1);
      else cream += rect(123 + i * 2, y, 2, 1);
    }
    return { sage, cream };
  };
  const a = stripes(24, false);
  const b = stripes(25, false);
  return [
    [OUT, rect(122, 23, 18, 1) + rect(122, 24, 1, 2) + rect(139, 24, 1, 2) + rect(122, 26, 18, 1) + rect(133, 27, 1, 2) + rect(137, 27, 1, 2) + rect(133, 29, 5, 1)],
    [SAGE, a.sage + b.sage + rect(134, 27, 3, 1)],
    [CREAM, a.cream + b.cream + rect(134, 28, 3, 1)],
  ];
}

type Run = [y: number, x0: number, x1: number]; // inclusive pixel run on one row

/** Stripes of 2px alternating sage/cream along each run, with plain outline runs and an optional hanging tail. */
function stripedScarf(stripeRuns: Run[], outlineRuns: Run[], tail?: { x: number; y: number; w: number; h: number }): WearLayer {
  let sage = "";
  let cream = "";
  stripeRuns.forEach(([y, x0, x1], r) => {
    for (let x = x0; x <= x1; x++) {
      const on = (Math.floor((x - x0) / 2) + r) % 2 === 0;
      if (on) sage += rect(x, y, 1, 1);
      else cream += rect(x, y, 1, 1);
    }
  });
  let out = outlineRuns.map(([y, x0, x1]) => rect(x0, y, x1 - x0 + 1, 1)).join("");
  if (tail) {
    const { x, y, w, h } = tail;
    out += rect(x - 1, y, 1, h + 1) + rect(x + w, y, 1, h + 1) + rect(x - 1, y + h, w + 2, 1);
    for (let i = 0; i < h; i++) {
      if (i % 2 === 0) sage += rect(x, y + i, w, 1);
      else cream += rect(x, y + i, w, 1);
    }
  }
  return [
    [OUT, out],
    [SAGE, sage],
    [CREAM, cream],
  ];
}

// Each fit was drawn against the buddy's own picture (scene-<buddy>.png) so the band sits on its neck or
// body line, under the mouth, inside the outline.
const SCARF_FITS: Record<string, () => WearLayer> = {
  paper: paperScarf,
  // house: a band across the wall under the roof, with a tail down the left wall beside the window
  foundie: () => stripedScarf([[19, 123, 138], [20, 123, 138]], [[21, 122, 139]], { x: 124, y: 22, w: 2, h: 4 }),
  // bookworm: a small band on the neck under the chin
  bookmark: () => stripedScarf([[25, 128, 134], [26, 128, 134]], [[27, 129, 135]]),
  // round body: a band under the mouth, following the curve
  pebble: () => stripedScarf([[26, 123, 137], [27, 124, 136]], [[28, 125, 135]]),
  // onigiri: a band just under the mouth, over the seaweed, with a short tail
  riceball: () => stripedScarf([[25, 123, 138], [26, 123, 138]], [[27, 122, 139]], { x: 134, y: 28, w: 2, h: 3 }),
  // cloud: a band under the mouth, just above the red skirt
  cloudlet: () => stripedScarf([[26, 122, 138], [27, 122, 138]], [[28, 123, 136]]),
  // keycap: a band low on the white face
  keycap: () => stripedScarf([[27, 121, 138], [28, 121, 137]], [[29, 121, 138]]),
  // mug: a band at the neck where the cream face meets the red body
  mug: () => stripedScarf([[19, 123, 134], [20, 122, 135]], [[21, 122, 135]]),
  // patch: a band under the stitched line
  patch: () => stripedScarf([[24, 122, 138], [25, 122, 138]], [[26, 123, 136]]),
  // pencil: a band under the face
  pencil: () => stripedScarf([[25, 126, 135], [26, 126, 135]], [[27, 126, 135]]),
  // snack bag: a band under the chin on the red lower body
  snackling: () => stripedScarf([[26, 123, 138], [27, 124, 137]], [[28, 124, 137]]),
  // spool: a band below the face on the wound thread
  spoolie: () => stripedScarf([[29, 122, 132], [30, 123, 131]], [[31, 123, 131]]),
  // sprout: a band under the mouth
  sprout: () => stripedScarf([[27, 127, 134], [28, 127, 134]], [[29, 127, 134]]),
  // sticky note: a band below the mouth
  sticky: () => stripedScarf([[26, 124, 137], [27, 124, 136]], [[28, 124, 135]]),
  // tabby: a band along the bottom of the wide face
  tabby: () => stripedScarf([[28, 120, 141], [29, 121, 140]], []),
  // ladybug: a band where the head meets the shell
  button: () => stripedScarf([[18, 124, 136], [19, 123, 137]], [[20, 122, 138]]),
};

// Party hat: a small cone (terracotta with cream stripes and a gold pom), drawn in scene pixels so it
// stays about half a buddy wide. cx is the middle column, base the row where the hat's rim sits (the
// buddy's top outline row), w is 7 or 5. The cone is fitted per buddy because heads, ears and sprouts differ.
const HAT_RED = "#C8694A";
const GOLD = "#D6A445";
function partyHat(cx: number, base: number, w: 5 | 7): WearLayer {
  const h = w === 7 ? 7 : 6;
  const top = base - h + 1;
  let out = "";
  let red = "";
  let cream = "";
  let gold = "";
  gold += rect(cx, top, 1, 1);
  // cone rows, narrowest first: [half-width of the fill]
  const half = w === 7 ? [0, 0, 1, 1, 2] : [0, 1, 1, 2];
  half.forEach((hw, i) => {
    const y = top + 1 + i;
    out += rect(cx - hw - 1, y, 1, 1) + rect(cx + hw + 1, y, 1, 1);
    const stripe = i % 2 === 1;
    if (stripe) cream += rect(cx - hw, y, hw * 2 + 1, 1);
    else red += rect(cx - hw, y, hw * 2 + 1, 1);
  });
  const rimY = base;
  const rimHalf = (w === 7 ? 3 : 2);
  out += rect(cx - rimHalf, rimY, rimHalf * 2 + 1, 1);
  return [
    [OUT, out],
    [HAT_RED, red],
    [CREAM, cream],
    [GOLD, gold],
  ];
}
const HAT_FITS: Record<string, () => WearLayer> = {
  paper: () => partyHat(128, 11, 7),
  foundie: () => partyHat(131, 11, 7),
  bookmark: () => partyHat(131, 15, 5),
  pebble: () => partyHat(130, 12, 7),
  riceball: () => partyHat(128, 14, 5),
  button: () => partyHat(130, 11, 7),
  cloudlet: () => partyHat(129, 9, 7),
  keycap: () => partyHat(131, 12, 5),
  mug: () => partyHat(129, 14, 5),
  patch: () => partyHat(130, 15, 7),
  pencil: () => partyHat(131, 11, 5),
  snackling: () => partyHat(130, 12, 7),
  spoolie: () => partyHat(127, 14, 7),
  sprout: () => partyHat(127, 14, 5),
  sticky: () => partyHat(130, 12, 7),
  tabby: () => partyHat(124, 11, 7),
};

// Reading glasses: a thin brown frame around each eye with a bridge between, fitted to the eye pixels of
// each buddy's picture. lx and rx are the left columns of the two eyes, y the top row of the eyes, h the
// eye height (1 or 2) and ew the eye width (1 or 2). Tabby already has huge rimmed eyes, so it has no pair.
const FRAME = "#8C5F3A";
function glasses(lx: number, rx: number, y: number, h: number, ew: number): WearLayer {
  let d = "";
  for (const x of [lx, rx]) {
    const w = ew + 2;
    d += rect(x - 1, y - 1, w, 1) + rect(x - 1, y + h, w, 1) + rect(x - 1, y, 1, h) + rect(x + ew, y, 1, h);
  }
  const gapStart = lx + ew + 1;
  if (rx - 1 > gapStart) d += rect(gapStart, y, rx - 1 - gapStart, 1);
  return [[FRAME, d]];
}
const GLASSES_FITS: Record<string, () => WearLayer> = {
  paper: () => glasses(128, 133, 17, 2, 1),
  foundie: () => glasses(129, 132, 28, 1, 1),
  bookmark: () => glasses(128, 133, 21, 1, 2),
  pebble: () => glasses(126, 134, 21, 2, 1),
  riceball: () => glasses(128, 133, 21, 2, 1),
  button: () => glasses(127, 133, 14, 2, 1),
  cloudlet: () => glasses(126, 133, 23, 1, 2),
  keycap: () => glasses(127, 133, 16, 2, 1),
  mug: () => glasses(126, 131, 16, 2, 1),
  patch: () => glasses(127, 133, 20, 2, 1),
  pencil: () => glasses(128, 133, 17, 2, 1),
  snackling: () => glasses(128, 133, 21, 2, 1),
  spoolie: () => glasses(124, 130, 24, 2, 1),
  sprout: () => glasses(128, 133, 21, 2, 1),
  sticky: () => glasses(128, 133, 18, 2, 1),
};

// Tiny backpack: a small mustard pack peeking out behind the side of the body, 5 wide and 7 tall, with a
// flap line and a cream buckle. x is the buddy's edge column on that side (the pack's own outline column
// shares it) and y the top row. Bookmark has books on both sides and Keycap's tail is on the right, so
// Bookmark has no pack and Keycap wears it on the left.
const PACK = "#D6A445";
const PACK_DARK = "#B8892F";
function backpack(edge: number, top: number, side: "R" | "L" = "R"): WearLayer {
  const x0 = side === "R" ? edge : edge - 4;
  const out = rect(x0, top, 5, 1) + rect(x0, top + 6, 5, 1) + rect(x0, top + 1, 1, 5) + rect(x0 + 4, top + 1, 1, 5);
  const fill = rect(x0 + 1, top + 1, 3, 5);
  const dark = rect(x0 + 1, top + 2, 3, 1);
  const buckle = rect(x0 + 2, top + 4, 1, 1);
  return [
    [OUT, out],
    [PACK, fill],
    [PACK_DARK, dark],
    [CREAM, buckle],
  ];
}
const PACK_FITS: Record<string, () => WearLayer> = {
  paper: () => backpack(139, 20),
  foundie: () => backpack(139, 21),
  pebble: () => backpack(140, 19),
  riceball: () => backpack(140, 23),
  button: () => backpack(140, 20),
  cloudlet: () => backpack(142, 19),
  keycap: () => backpack(120, 21, "L"),
  mug: () => backpack(135, 14),
  patch: () => backpack(139, 21),
  pencil: () => backpack(136, 16),
  snackling: () => backpack(139, 17),
  spoolie: () => backpack(136, 19),
  sprout: () => backpack(135, 19),
  sticky: () => backpack(138, 20),
  tabby: () => backpack(142, 20),
};

/** buddy id -> body slot -> the layers to draw over the scene. */
export function wearLayers(buddy: string, wear: Wear | undefined): WearLayer[] {
  const out: WearLayer[] = [];
  if (wear?.scarf === "tiny_scarf" && SCARF_FITS[buddy]) out.push(SCARF_FITS[buddy]());
  if (wear?.hat === "party_hat" && HAT_FITS[buddy]) out.push(HAT_FITS[buddy]());
  if (wear?.glasses === "reading_glasses" && GLASSES_FITS[buddy]) out.push(GLASSES_FITS[buddy]());
  if (wear?.pack === "tiny_backpack" && PACK_FITS[buddy]) out.unshift(PACK_FITS[buddy]()); // behind the buddy's other things
  return out;
}

/** Whether this buddy has a fitted piece of art for a body slot. */
export function canWear(buddy: string, slot: "scarf" | "hat" | "glasses" | "pack"): boolean {
  if (slot === "scarf") return !!SCARF_FITS[buddy];
  if (slot === "hat") return !!HAT_FITS[buddy];
  if (slot === "glasses") return !!GLASSES_FITS[buddy];
  if (slot === "pack") return !!PACK_FITS[buddy];
  return false;
}

/** Buddies that can wear things (mirrors WARDROBE_BUDDIES on the server). */
export const WARDROBE_BUDDIES = ["paper", "foundie", "bookmark", "pebble", "riceball", "button", "cloudlet", "keycap", "mug", "patch", "pencil", "snackling", "spoolie", "sprout", "sticky", "tabby"] as const;

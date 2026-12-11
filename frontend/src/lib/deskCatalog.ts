// My Desk catalog for display. The SERVER (supabase/functions/_shared/deskCatalog.ts)
// decides what is allowed; this file only gives items names and colours.
// Keep the two in step. All names are placeholders until Rika/Kai approve them.

export type Slot = "surface" | "monitor" | "extra" | "keyboard" | "mouse" | "pad" | "mat" | "lamp";
export const SLOTS: Slot[] = ["surface", "monitor", "extra", "keyboard", "mouse", "pad", "mat", "lamp"];

export const SLOT_LABEL: Record<Slot | "companions" | "decor" | "showpiece" | "looks" | "wardrobe", string> = {
  surface: "Desk surface", monitor: "Monitor", extra: "Extra monitor", keyboard: "Keyboard",
  mouse: "Mouse", pad: "Mousepad", mat: "Desk mat", lamp: "Lamp", companions: "Companions", decor: "Desk items", showpiece: "Showpiece", looks: "Looks", wardrobe: "Wardrobe",
};

export const SLOT_HINT: Record<Slot | "companions" | "decor" | "showpiece" | "looks" | "wardrobe", string> = {
  surface: "Colors are open to everyone for now. More unlock through milestones and Challenge rewards.",
  monitor: "Monitors unlock through milestones and Challenge rewards.",
  extra: "An extra monitor is its own item, landscape or portrait. Each unlocks through milestones and Challenge rewards.",
  keyboard: "Keyboard sizes (60, 75, 80, 100%) unlock through milestones and Challenge rewards.",
  mouse: "Wired or wireless. More unlock through milestones and Challenge rewards.",
  pad: "Colors are open to everyone for now. More unlock through milestones and Challenge rewards.",
  mat: "A desk mat under your keyboard and mouse. Unlocks through milestones and Challenge rewards.",
  lamp: "Colors are open to everyone for now. More unlock through milestones and Challenge rewards.",
  looks: "Looks come from Desk Finds. They change how your desk looks and take no spot. One of each kind at a time, and you keep the ones you swap out.",
  decor: "Desk items come from Desk Finds. Each one can go in one spot. Placing them is free, and your desk keeps what you own.",
  showpiece: "One big showpiece from Desk Finds can sit on the free part of your desk, left of the keyboard. You keep the ones you swap out.",
  wardrobe: "Dress a buddy with things from Desk Finds. Scarves and party hats fit every buddy. Reading glasses fit all but Tabby, who already has big rimmed eyes, and backpacks fit all but Bookmark, who is hemmed in by books.",
  companions: "Seat as many buddies as you like. How many fit will grow as your collection grows (the rule isn't decided).",
};

export type DeskItem = { id: string; name: string; starter?: boolean; open: boolean; swatch: string };

export const ITEMS: Record<Slot, DeskItem[]> = {
  surface: [
    { id: "oak", name: "Warm oak desk", starter: true, open: true, swatch: "#C99A6B" },
    { id: "birch", name: "Pale birch desk (placeholder)", open: true, swatch: "#E9D3A9" },
  ],
  monitor: [
    { id: "basic", name: "Basic monitor", starter: true, open: true, swatch: "#6B7C8A" },
    { id: "wide", name: "Wide monitor (placeholder)", open: false, swatch: "#7E8FA0" },
  ],
  extra: [
    { id: "none", name: "No extra monitor", starter: true, open: true, swatch: "#F3E6D2" },
    { id: "land", name: "Extra monitor, landscape (placeholder)", open: false, swatch: "#7E8FA0" },
    { id: "port", name: "Extra monitor, portrait (placeholder)", open: false, swatch: "#8A9BAA" },
  ],
  keyboard: [
    { id: "full", name: "Full-size keyboard, 100%", starter: true, open: true, swatch: "#D9CBB6" },
    { id: "k80", name: "80% keyboard (placeholder)", open: false, swatch: "#C9D4C2" },
    { id: "k75", name: "75% keyboard (placeholder)", open: false, swatch: "#E8C9BE" },
    { id: "k60", name: "60% keyboard (placeholder)", open: false, swatch: "#BFC8D6" },
  ],
  mouse: [
    { id: "wired", name: "Wired mouse", starter: true, open: true, swatch: "#B8B2A8" },
    { id: "wireless", name: "Wireless mouse (placeholder)", open: false, swatch: "#CFC8BC" },
  ],
  pad: [
    { id: "sage", name: "Sage mousepad", starter: true, open: true, swatch: "#8FA98A" },
    { id: "terracotta", name: "Terracotta mousepad (placeholder)", open: true, swatch: "#C8694A" },
    { id: "cream", name: "Cream mousepad (placeholder)", open: true, swatch: "#F6EBD9" },
  ],
  mat: [
    { id: "none", name: "No desk mat", starter: true, open: true, swatch: "#F3E6D2" },
    { id: "felt", name: "Felt desk mat (placeholder)", open: false, swatch: "#9A8F86" },
  ],
  lamp: [
    { id: "starter", name: "Small desk lamp", starter: true, open: true, swatch: "#F2C766" },
    { id: "mushroom", name: "Mushroom lamp (placeholder)", open: false, swatch: "#E8A598" },
  ],
};

// Buddies. Every one must be earned; none are open to everyone.
export const BUDDIES: { id: string; name: string }[] = [
  { id: "paper", name: "Paper Pal" },
  { id: "sprout", name: "Lamp Sprout" },
  { id: "foundie", name: "Foundie" },
  { id: "mug", name: "Mug Mallow" },
  { id: "sticky", name: "Sticky Sprite" },
  { id: "keycap", name: "Keycap Kitty" },
  // Placeholder names: the desk art exists for these, the names are not final.
  { id: "bookmark", name: "Bookmark (placeholder name)" },
  { id: "button", name: "Button (placeholder name)" },
  { id: "cloudlet", name: "Cloudlet (placeholder name)" },
  { id: "patch", name: "Patch (placeholder name)" },
  { id: "pebble", name: "Pebble (placeholder name)" },
  { id: "pencil", name: "Pencil (placeholder name)" },
  { id: "riceball", name: "Riceball (placeholder name)" },
  { id: "snackling", name: "Snackling (placeholder name)" },
  { id: "spoolie", name: "Spoolie (placeholder name)" },
  { id: "tabby", name: "Tabby (placeholder name)" },
];

/** Provisional: how many buddies fit on the desk. The real rule is undecided. */
export const MAX_COMPANIONS = 4;

/** Desk Finds items that sit on the desk (shop_items.key). Spots are a PROPOSAL (6 slots, staggered). */
export const DECOR_SLOTS = ["d1", "d2", "d3", "d4", "d5", "d6"] as const;
export type DecorSlot = (typeof DECOR_SLOTS)[number];
/** `show` is the one larger showpiece spot (32x32) on the left of the desk; the six small spots are d1..d6. */
export type Decor = Record<DecorSlot, string> & { show: string };
export const SHOWPIECE_ITEMS: { key: string; name: string }[] = [
  { key: "mini_aquarium", name: "Mini aquarium" },
  { key: "record_player", name: "Record player" },
];
/** Top-left of the 32x32 showpiece spot: the free desk area left of the keyboard and desk mat. */
export const SHOW_POS = { x: 6, y: 62 };
/** Top-left of each 16x16 spot on the 160x112 desk scene. */
export const DECOR_POS: Record<DecorSlot, { x: number; y: number }> = {
  d1: { x: 118, y: 40 }, d2: { x: 136, y: 43 }, d3: { x: 50, y: 44 },
  d4: { x: 94, y: 42 }, d5: { x: 66, y: 82 }, d6: { x: 90, y: 80 },
};
export const DECOR_ITEMS: { key: string; name: string }[] = [
  { key: "sticky_note_stack", name: "Sticky-note stack" },
  { key: "pen_cup", name: "Pen cup" },
  { key: "coaster_set", name: "Coaster set" },
  { key: "snack_tin", name: "Snack tin" },
  { key: "mini_cactus", name: "Mini cactus" },
  { key: "tea_mug_with_steam", name: "Tea mug with steam" },
  { key: "fern_pot", name: "Fern pot" },
];
/**
 * A mug can sit on a coaster set and share its spot (proposal, not yet approved by Rika). It is a
 * placement, not a purchase: the member must own BOTH the mug and the coaster set, and while the pair
 * is on the desk neither can be placed on its own. The layout stores this pseudo key in the spot.
 */
export const MUG_ON_COASTER = { key: "mug_on_coaster", name: "Mug on coaster", parts: ["tea_mug_with_steam", "coaster_set"] as const };
export const EMPTY_DECOR: Decor = { d1: "", d2: "", d3: "", d4: "", d5: "", d6: "", show: "" };
/** The shop items one placed key uses up (the pair for the combo, otherwise itself). */
export function decorParts(key: string): readonly string[] {
  return key === MUG_ON_COASTER.key ? MUG_ON_COASTER.parts : [key];
}
export function decorName(key: string): string {
  if (key === MUG_ON_COASTER.key) return MUG_ON_COASTER.name;
  return DECOR_ITEMS.find((i) => i.key === key)?.name ?? SHOWPIECE_ITEMS.find((i) => i.key === key)?.name ?? key;
}
/** Only known spots and items; anything else becomes an empty spot. */
export function cleanDecor(raw: unknown): Decor {
  const out: Decor = { ...EMPTY_DECOR };
  if (!raw || typeof raw !== "object") return out;
  for (const d of DECOR_SLOTS) {
    const v = (raw as Record<string, unknown>)[d];
    if (typeof v === "string" && (v === MUG_ON_COASTER.key || DECOR_ITEMS.some((i) => i.key === v))) out[d] = v;
  }
  const sv = (raw as Record<string, unknown>).show;
  if (typeof sv === "string" && SHOWPIECE_ITEMS.some((i) => i.key === sv)) out.show = sv;
  return out;
}

/**
 * Desk Finds "style swatches": a look, not an object. They take no decor spot, one per style slot,
 * and the member owns each as member_items "find:<key>". Slot ids here are layout.looks keys.
 * Keyboard colourway has one drawing (sage); rose and dusk are an open question in the item art notes.
 */
export const LOOK_SLOTS = ["edge_trim", "lamp_shade", "keyboard", "mat"] as const;
export type LookSlot = (typeof LOOK_SLOTS)[number];
export type Looks = Record<LookSlot, string>;
export const LOOK_ITEMS: Record<LookSlot, { key: string; name: string; label: string }> = {
  edge_trim: { key: "desk_edge_trim", name: "Desk edge trim", label: "Edge trim" },
  lamp_shade: { key: "warm_lamp_shade", name: "Warm lamp shade", label: "Lamp shade" },
  keyboard: { key: "keyboard_colourway", name: "Keyboard colourway", label: "Keyboard colour" },
  mat: { key: "cozy_desk_mat", name: "Cozy desk mat", label: "Cozy mat" },
};
/** The keyboard colourway is one item with three colours; looks.keyboard stores the colour id. */
export const KEYBOARD_COLOURS: { id: string; name: string }[] = [
  { id: "sage", name: "Sage" }, { id: "rose", name: "Rose" }, { id: "dusk", name: "Dusk" },
];
export const EMPTY_LOOKS: Looks = { edge_trim: "", lamp_shade: "", keyboard: "", mat: "" };
/** Only known style slots with their own item; anything else becomes "not applied". */
export function cleanLooks(raw: unknown): Looks {
  const out: Looks = { ...EMPTY_LOOKS };
  if (!raw || typeof raw !== "object") return out;
  for (const k of LOOK_SLOTS) {
    const v = (raw as Record<string, unknown>)[k];
    if (k === "keyboard") {
      // An earlier build saved the item key (sage was the only colour then).
      if (v === LOOK_ITEMS.keyboard.key) out.keyboard = "sage";
      else if (typeof v === "string" && KEYBOARD_COLOURS.some((c) => c.id === v)) out.keyboard = v;
    } else if (v === LOOK_ITEMS[k].key) out[k] = LOOK_ITEMS[k].key;
  }
  return out;
}

/** What one buddy wears, by body slot (all four slots have art). */
export type Wear = { scarf?: string; hat?: string; glasses?: string; pack?: string };
export type Wardrobe = Record<string, Wear>;
export const WARDROBE_ITEMS: { key: string; name: string; slot: "scarf" | "hat" | "glasses" | "pack"; ready: boolean }[] = [
  { key: "tiny_scarf", name: "Tiny scarf", slot: "scarf", ready: true },
  { key: "party_hat", name: "Party hat", slot: "hat", ready: true },
  { key: "reading_glasses", name: "Reading glasses", slot: "glasses", ready: true },
  { key: "tiny_backpack", name: "Tiny backpack", slot: "pack", ready: true },
];
/** Only known buddies and wearable items; anything else is dropped. */
export function cleanWardrobe(raw: unknown): Wardrobe {
  const out: Wardrobe = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [buddy, w] of Object.entries(raw as Record<string, unknown>)) {
    if (!BUDDIES.some((b) => b.id === buddy) || !w || typeof w !== "object") continue;
    const r = w as Record<string, unknown>;
    const wear: Wear = {};
    if (r.scarf === "tiny_scarf") wear.scarf = "tiny_scarf";
    if (r.hat === "party_hat") wear.hat = "party_hat";
    if (r.glasses === "reading_glasses") wear.glasses = "reading_glasses";
    if (r.pack === "tiny_backpack") wear.pack = "tiny_backpack";
    if (wear.scarf || wear.hat || wear.glasses || wear.pack) out[buddy] = wear;
  }
  return out;
}

export type Layout = Record<Slot, string> & { companions: string[]; decor: Decor; looks: Looks; wardrobe: Wardrobe };

export const DEFAULT_LAYOUT: Layout = {
  surface: "oak", monitor: "basic", extra: "none", keyboard: "full",
  mouse: "wired", pad: "sage", mat: "none", lamp: "starter", companions: [], decor: { ...EMPTY_DECOR }, looks: { ...EMPTY_LOOKS }, wardrobe: {},
};

export function itemName(slot: Slot, id: string): string {
  return ITEMS[slot].find((i) => i.id === id)?.name ?? id;
}
export function buddyName(id: string): string {
  return BUDDIES.find((b) => b.id === id)?.name ?? id;
}


/** Which Decorate spot a Desk Finds item belongs to, so "Place on my desk" can open on it. null = no spot of its own. */
export function spotForFind(key: string): "decor" | "showpiece" | "looks" | "wardrobe" | null {
  if (key === MUG_ON_COASTER.key || DECOR_ITEMS.some((i) => i.key === key)) return "decor";
  if (SHOWPIECE_ITEMS.some((i) => i.key === key)) return "showpiece";
  if (Object.values(LOOK_ITEMS).some((l) => l.key === key)) return "looks";
  if (WARDROBE_ITEMS.some((w) => w.key === key)) return "wardrobe";
  return null;
}

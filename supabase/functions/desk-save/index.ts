// desk-save
// Saves a member's My Desk layout: { layout: { surface, pad, placed: [{ id, x, y, rot, flip }], looks, wardrobe } }
//
// The browser only says what it WANTS on the desk. This function decides what
// is allowed: every id must exist, sit on the grid without overlapping, and be
// one the member owns (open to everyone, or a row in member_items). If anything is not allowed the
// whole save is refused and nothing changes. Placing items never costs
// deskbits, Buddy XP or access.

import { jsonResponse, handleOptions, getAdminClient, requireMember } from "../_shared/utils.ts";
import { ALL_ITEMS, OPEN_ITEMS, LOOKS, KEYBOARD_COLOURS, WARDROBE_BUDDIES, WARDROBE_ITEMS, type Slot } from "../_shared/deskCatalog.ts";
import { checkPlaced, partsOf } from "../_shared/deskPlacement.ts";

Deno.serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  const auth = await requireMember(req);
  if ("error" in auth) return auth.error;
  const { user } = auth;

  try {
    const body = await req.json().catch(() => ({}));
    const input = body?.layout;
    if (!input || typeof input !== "object") {
      return jsonResponse({ error: "layout is required" }, 400);
    }

    const admin = getAdminClient();
    const { data: rows, error: itemsErr } = await admin
      .from("member_items")
      .select("item_key")
      .eq("user_id", user.id);
    if (itemsErr) throw itemsErr;
    const owned = new Set((rows ?? []).map((r: { item_key: string }) => r.item_key));

    // A page loaded before free placement sends slots instead of a grid; saving that would undo the new layout.
    if (input.placed === undefined) {
      return jsonResponse({ error: "Decorating was updated. Refresh the page, then try again." }, 409);
    }

    const clean: Record<string, unknown> = {};
    // Desk colour and mousepad colour are styles, not placed items.
    for (const slot of ["surface", "pad"] as const) {
      const id = input[slot];
      if (typeof id !== "string" || !ALL_ITEMS[slot].includes(id)) {
        return jsonResponse({ error: `Unknown item for ${slot}` }, 400);
      }
      if (!OPEN_ITEMS[slot].includes(id) && !owned.has(`${slot}:${id}`)) {
        return jsonResponse({ error: `You don't have that ${slot} item yet`, slot }, 403);
      }
      clean[slot] = id;
    }

    // Everything on the desk: known, on the grid, not overlapping, each owned and used once.
    const checked = checkPlaced(input.placed);
    if ("error" in checked) return jsonResponse({ error: checked.error }, 400);
    for (const p of checked.placed) {
      if (p.id.startsWith("buddy:")) {
        if (!owned.has(`companion:${p.id.slice(6)}`)) return jsonResponse({ error: "That buddy hasn't been found yet", slot: "companion" }, 403);
        continue;
      }
      if (p.id.startsWith("find:")) {
        if (partsOf(p.id).some((k) => !owned.has(k))) return jsonResponse({ error: "You don't have that item yet", slot: "decor" }, 403);
        continue;
      }
      const [slot, item] = p.id.split(":");
      if (!OPEN_ITEMS[slot as Slot].includes(item) && !owned.has(p.id)) {
        return jsonResponse({ error: `You don't have that ${slot} item yet`, slot }, 403);
      }
    }
    clean.placed = checked.placed;
    // Other pages (profiles, Home, Desk Time) read the seated buddies from here.
    clean.companions = checked.placed.filter((p) => p.id.startsWith("buddy:")).map((p) => p.id.slice(6));

    // Looks (style swatches): { edge_trim, lamp_shade, keyboard, mat } each "" or that slot's own item key.
    // Each must be owned ("find:<key>"). A save that does not mention "looks" keeps what is applied.
    const looks: Record<string, string> = {};
    if (input.looks === undefined) {
      const { data: cur3, error: curErr3 } = await admin.from("desk_layouts").select("layout").eq("user_id", user.id).maybeSingle();
      if (curErr3) throw curErr3;
      const old = (cur3?.layout as { looks?: Record<string, unknown> } | null)?.looks ?? {};
      for (const [slotName, key] of Object.entries(LOOKS)) {
        const v = old[slotName];
        if (slotName === "keyboard") looks.keyboard = v === key ? "sage" : typeof v === "string" && KEYBOARD_COLOURS.includes(v) ? v : "";
        else looks[slotName] = v === key ? key : "";
      }
    } else {
      if (!input.looks || typeof input.looks !== "object" || Array.isArray(input.looks)) {
        return jsonResponse({ error: "looks must be an object" }, 400);
      }
      for (const k of Object.keys(input.looks)) {
        if (!(k in LOOKS)) return jsonResponse({ error: "Unknown look" }, 400);
      }
      for (const [slotName, key] of Object.entries(LOOKS)) {
        const v = input.looks[slotName];
        if (v === undefined || v === "") { looks[slotName] = ""; continue; }
        // The keyboard colourway is one item in three colours; the layout holds the colour id.
        if (slotName === "keyboard" ? !KEYBOARD_COLOURS.includes(v) : v !== key) return jsonResponse({ error: "Unknown look" }, 400);
        if (!owned.has(`find:${key}`)) return jsonResponse({ error: "You don't have that look yet", slot: "looks" }, 403);
        looks[slotName] = v;
      }
    }
    clean.looks = looks;

    // Wardrobe: { <buddy>: { <body slot>: <item key> } }. The buddy must be one that can wear things
    // and must be found; the item must be wearable in that slot, owned ("find:<key>"), and worn by one
    // buddy at a time. A save that does not mention "wardrobe" keeps what is already worn.
    const wardrobe: Record<string, Record<string, string>> = {};
    if (input.wardrobe === undefined) {
      const { data: cur2, error: curErr2 } = await admin.from("desk_layouts").select("layout").eq("user_id", user.id).maybeSingle();
      if (curErr2) throw curErr2;
      const old = ((cur2?.layout as { wardrobe?: Record<string, Record<string, unknown>> } | null)?.wardrobe ?? {});
      for (const b of WARDROBE_BUDDIES) {
        for (const [item, slotName] of Object.entries(WARDROBE_ITEMS)) {
          if (old[b]?.[slotName] === item) (wardrobe[b] ??= {})[slotName] = item;
        }
      }
    } else {
      if (!input.wardrobe || typeof input.wardrobe !== "object" || Array.isArray(input.wardrobe)) {
        return jsonResponse({ error: "wardrobe must be an object" }, 400);
      }
      const worn = new Set<string>();
      for (const [buddy, slots] of Object.entries(input.wardrobe as Record<string, unknown>)) {
        if (!WARDROBE_BUDDIES.includes(buddy)) return jsonResponse({ error: "That buddy can't wear things yet" }, 400);
        if (!slots || typeof slots !== "object" || Array.isArray(slots)) return jsonResponse({ error: "wardrobe must be an object" }, 400);
        for (const [slotName, item] of Object.entries(slots as Record<string, unknown>)) {
          if (item === "" || item === undefined) continue;
          if (typeof item !== "string" || WARDROBE_ITEMS[item] !== slotName) return jsonResponse({ error: "Unknown wardrobe item" }, 400);
          if (!owned.has(`find:${item}`)) return jsonResponse({ error: "You don't have that item yet", slot: "wardrobe" }, 403);
          if (!owned.has(`companion:${buddy}`)) return jsonResponse({ error: "That buddy hasn't been found yet", slot: "wardrobe" }, 403);
          if (worn.has(item)) return jsonResponse({ error: "That item is already being worn" }, 400);
          worn.add(item);
          (wardrobe[buddy] ??= {})[slotName] = item;
        }
      }
    }
    clean.wardrobe = wardrobe;

    const { error } = await admin
      .from("desk_layouts")
      .upsert({ user_id: user.id, layout: clean, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
    if (error) throw error;

    return jsonResponse({ layout: clean });
  } catch (err) {
    console.error("desk-save failed:", err);
    return jsonResponse({ error: "Could not save your desk" }, 500);
  }
});

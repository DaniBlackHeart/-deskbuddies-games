// member-profile
// What another member sees when they open someone's profile (from Who's around, Find a member
// or a birthday name on the Buddy Calendar).
//   { id: "<member id>" } -> { id, name, avatar_url, is_mod, since, companions }
// Members only (requireMember). Visibility is decided HERE, on the server: only a name, the Discord
// avatar, the MOD badge, the month they joined Debbie, the buddies keeping their desk seat and the visible
// items on their Brag Shelf are
// sent. Never deskbits, XP, level, streak, stamps, journals, goals, Focus history or Desk Log.
// Someone who is not a verified member is reported as "not found", the same as an unknown id.

import { jsonResponse, handleOptions, getAdminClient, requireMember } from "../_shared/utils.ts";
import { DECOR_SLOTS, isDecorKey, isShowpieceKey, LOOKS, KEYBOARD_COLOURS, WARDROBE_BUDDIES, WARDROBE_ITEMS, SLOTS, ALL_ITEMS, OPEN_ITEMS, type Slot } from "../_shared/deskCatalog.ts";
import { DESK_ITEMS, partsOf } from "../_shared/deskPlacement.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_COMPANIONS = 2;

Deno.serve(async (req) => {
  const opt = handleOptions(req);
  if (opt) return opt;
  try {
    const auth = await requireMember(req);
    if ("error" in auth) return auth.error;

    const body = await req.json().catch(() => ({}));
    const id = typeof body?.id === "string" ? body.id.trim() : "";
    if (!UUID.test(id)) return jsonResponse({ error: "Member not found" }, 404);

    const admin = getAdminClient();
    const { data: p, error } = await admin
      .from("profiles")
      .select("id,username,avatar_url,is_mod,created_at,is_member")
      .eq("id", id)
      .maybeSingle();
    if (error) throw error;
    if (!p || !p.is_member) return jsonResponse({ error: "Member not found" }, 404);

    const { data: lay, error: layErr } = await admin.from("desk_layouts").select("layout").eq("user_id", id).maybeSingle();
    if (layErr) throw layErr;
    const raw = (lay?.layout as { companions?: unknown } | null)?.companions;
    const companions = Array.isArray(raw)
      ? raw.filter((c): c is string => typeof c === "string" && /^[a-z0-9-]{1,30}$/.test(c)).slice(0, MAX_COMPANIONS)
      : [];

    // Desk Finds items on their desk. Only known slot and item ids go out, nothing about what else they own.
    const rawDecor = ((lay?.layout as { decor?: Record<string, unknown> } | null)?.decor ?? {}) as Record<string, unknown>;
    const decor: Record<string, string> = {};
    for (const d of DECOR_SLOTS) {
      const v = rawDecor[d];
      decor[d] = isDecorKey(v) ? v : "";
    }
    decor.show = isShowpieceKey(rawDecor.show) ? rawDecor.show : "";

    // What their buddies wear: only fitted buddies and known items go out.
    const rawLooks = ((lay?.layout as { looks?: Record<string, unknown> } | null)?.looks ?? {}) as Record<string, unknown>;
    const looks: Record<string, string> = {};
    for (const [slotName, key] of Object.entries(LOOKS)) {
      const v = rawLooks[slotName];
      if (slotName === "keyboard") looks.keyboard = v === key ? "sage" : typeof v === "string" && KEYBOARD_COLOURS.includes(v) ? v : "";
      else looks[slotName] = v === key ? key : "";
    }
    const rawWear = ((lay?.layout as { wardrobe?: Record<string, Record<string, unknown>> } | null)?.wardrobe ?? {});
    const wardrobe: Record<string, Record<string, string>> = {};
    for (const b of WARDROBE_BUDDIES) {
      for (const [item, slotName] of Object.entries(WARDROBE_ITEMS)) {
        if (rawWear[b]?.[slotName] === item) (wardrobe[b] ??= {})[slotName] = item;
      }
    }

    // Their desk for the free-placement drawing: known items only, and only what they still own.
    // A desk saved before free placement has no `placed`; the page carries it over from the fields above.
    const stored = (lay?.layout ?? {}) as Record<string, unknown>;
    let placed: unknown[] | undefined;
    if (Array.isArray(stored.placed)) {
      const { data: rows, error: ownErr } = await admin.from("member_items").select("item_key").eq("user_id", id);
      if (ownErr) throw ownErr;
      const owned = new Set((rows ?? []).map((r: { item_key: string }) => r.item_key));
      placed = stored.placed.filter((r: unknown) => {
        const itemId = (r as { id?: unknown } | null)?.id;
        if (typeof itemId !== "string" || !Object.hasOwn(DESK_ITEMS, itemId)) return false;
        const [kind, name] = itemId.split(":");
        if (kind === "buddy") return owned.has(`companion:${name}`);
        if (kind === "find") return partsOf(itemId).every((k) => owned.has(k));
        return OPEN_ITEMS[kind as Slot].includes(name) || owned.has(itemId);
      });
    }
    const desk: Record<string, unknown> = { companions, decor, looks, wardrobe, placed };
    for (const slot of SLOTS) {
      const v = stored[slot];
      if (typeof v === "string" && ALL_ITEMS[slot].includes(v)) desk[slot] = v;
    }

    // Their Brag Shelf: only visible items that they still own, inside their slot count. Hidden items never leave the database.
    const { data: shelf, error: shelfErr } = await admin.rpc("shelf_state", { p_user: id, p_owner: false });
    if (shelfErr) console.error("member-profile: shelf_state failed:", shelfErr);

    return jsonResponse({
      id: p.id,
      name: p.username,
      desk,
      avatar_url: p.avatar_url ?? null,
      is_mod: !!p.is_mod,
      since: p.created_at,
      companions,
      decor,
      looks,
      wardrobe,
      shelf: shelfErr ? null : shelf,
    });
  } catch (err) {
    console.error("member-profile failed:", err);
    return jsonResponse({ error: "Could not open this profile" }, 500);
  }
});

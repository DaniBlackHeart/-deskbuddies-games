import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import AppHeader from "../components/AppHeader";
import { BuddyCollectionCard, DeskFindsCard, DeskTimeCard } from "../components/MyDeskAroundCards";
import { MyPinBoard } from "../components/DeskStickies";
import DeskScene from "../components/DeskScene";
import { WARDROBE_BUDDIES, canWear } from "../lib/wardrobeArt";
import { useMyDesk } from "../lib/useMyDesk";
import {
  spotForFind, ITEMS, SLOTS, SLOT_LABEL, BUDDIES, MAX_COMPANIONS, DECOR_SLOTS, DECOR_ITEMS, SHOWPIECE_ITEMS, MUG_ON_COASTER, decorParts, WARDROBE_ITEMS,
  itemName, buddyName, decorName, LOOK_SLOTS, LOOK_ITEMS, KEYBOARD_COLOURS, type Layout, type Slot, type DecorSlot, type LookSlot,
} from "../lib/deskCatalog";

// My Desk: look at your desk, decorate it, save. Follows the "Debbie My Desk"
// design. Placing an item never costs deskbits, Buddy XP or access. The browser
// only asks for a layout; the desk-save Edge Function checks ownership.

type Spot = Slot | "companions" | "decor" | "showpiece" | "looks" | "wardrobe";
const SPOTS: Spot[] = [...SLOTS, "decor", "showpiece", "looks", "companions", "wardrobe"];

/** Desk Finds "Preview on my desk first": put an item you don't own yet on a copy of your desk. Nothing here can be saved. */
function withPreview(l: Layout, key: string): Layout {
  const out: Layout = { ...l, companions: [...l.companions], decor: { ...l.decor }, looks: { ...l.looks }, wardrobe: JSON.parse(JSON.stringify(l.wardrobe)) };
  const lookSlot = LOOK_SLOTS.find((s) => LOOK_ITEMS[s].key === key);
  const wear = WARDROBE_ITEMS.find((w) => w.key === key);
  if (lookSlot) {
    out.looks[lookSlot] = lookSlot === "keyboard" ? KEYBOARD_COLOURS[0]?.id ?? "sage" : key;
  } else if (SHOWPIECE_ITEMS.some((i) => i.key === key)) {
    out.decor.show = key;
  } else if (wear) {
    const buddy = out.companions[0];
    if (buddy) out.wardrobe[buddy] = { ...out.wardrobe[buddy], [wear.slot]: key };
  } else {
    const parts = decorParts(key);
    for (const d of DECOR_SLOTS) if (parts.some((k) => decorParts(out.decor[d]).includes(k))) out.decor[d] = "";
    const free = DECOR_SLOTS.find((d) => !out.decor[d]) ?? "d1";
    out.decor[free] = key;
  }
  return out;
}

function sceneFor(l: Layout): string {
  // Art exists for one buddy at a time; show the first seated one.
  return `/desk/scene-${l.companions[0] ?? "none"}.png`;
}

export default function MyDeskPage() {
  const { saved, loading, loadError, isOwned, ownsFind, save } = useMyDesk();
  const [decorSlot, setDecorSlot] = useState<DecorSlot>("d1");
  const [draft, setDraft] = useState<Layout | null>(null);
  // Which spot to scroll to and focus when Decorate opens (set when Desk Finds sends you to an item's own spot).
  const focusSpot = useRef<Spot | "">("");
  const [notice, setNotice] = useState("");
  const [blocked, setBlocked] = useState("");
  const [saving, setSaving] = useState(false);
  const [params, setParams] = useSearchParams();
  // Set while Desk Finds' "Preview on my desk first" is showing. Saving is off until you leave it.
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  // One step of Undo: the draft as it was before the last pick, and which spot that pick was in.
  const [undo, setUndo] = useState<{ prev: Layout; label: string } | null>(null);
  const pickLabel = useRef("");

  const decorating = draft !== null;
  const cur: Layout = draft ?? saved;
  const commit = (next: Layout) => {
    if (draft) setUndo({ prev: draft, label: pickLabel.current });
    setDraft(next);
  };
  const changes = draft
    ? SLOTS.filter((s) => draft[s] !== saved[s]).length +
      (draft.companions.slice().sort().join() !== saved.companions.slice().sort().join() ? 1 : 0) +
      DECOR_SLOTS.filter((d) => draft.decor[d] !== saved.decor[d]).length +
      (draft.decor.show !== saved.decor.show ? 1 : 0) +
      LOOK_SLOTS.filter((k) => draft.looks[k] !== saved.looks[k]).length +
      WARDROBE_BUDDIES.reduce((n, b) => n + (["scarf", "hat", "glasses", "pack"] as const).filter((k) => (draft.wardrobe[b]?.[k] ?? "") !== (saved.wardrobe[b]?.[k] ?? "")).length, 0)
    : 0;

  const startAt = (s: Spot) => () => {
    setDraft({ ...saved, companions: [...saved.companions], decor: { ...saved.decor }, looks: { ...saved.looks }, wardrobe: JSON.parse(JSON.stringify(saved.wardrobe)) });
    focusSpot.current = s === "surface" ? "" : s;
    setUndo(null);
    setNotice("");
    setBlocked("");
  };
  const cancel = () => {
    setPreviewKey(null);
    setDraft(null);
    setUndo(null);
    setBlocked("");
  };
  const doSave = async () => {
    if (!draft) return;
    setSaving(true);
    const res = await save(draft);
    setSaving(false);
    if (res.ok) {
      setDraft(null);
      setUndo(null);
      setBlocked("");
      setNotice("Saved. Your desk will look like this next time you visit.");
    } else {
      setBlocked(res.message);
    }
  };

  const pickSlotItem = (slot: Slot, id: string) => {
    if (!draft) return;
    if (!isOwned(slot, id)) {
      setBlocked(
        `Can't place ${itemName(slot, id)}: it isn't in My Stuff yet. It unlocks through a milestone or a Challenge reward, and only then can it go on your desk.`,
      );
      return;
    }
    setBlocked("");
    commit({ ...draft, [slot]: id });
  };
  const pickDecor = (key: string, at: DecorSlot = decorSlot) => {
    if (!draft) return;
    if (key === "") {
      setBlocked("");
      commit({ ...draft, decor: { ...draft.decor, [at]: "" } });
      return;
    }
    const parts = decorParts(key);
    if (!parts.every(ownsFind)) {
      setBlocked(
        key === MUG_ON_COASTER.key
          ? "A mug on a coaster needs both the tea mug and the coaster set. You can buy them in Desk Finds, and then it will be here."
          : `You don't have the ${decorName(key).toLowerCase()} yet. You can buy it in Desk Finds, and then it will be here.`,
      );
      return;
    }
    setBlocked("");
    // Each item is owned once, so it can sit in one spot: picking it moves it here, and a spot that
    // used the same mug or coaster (alone or as the pair) lets go of it.
    const next = { ...draft.decor };
    for (const d of DECOR_SLOTS) if (parts.some((k) => decorParts(next[d]).includes(k))) next[d] = "";
    next[at] = key;
    commit({ ...draft, decor: next });
  };
  const pickShow = (key: string) => {
    if (!draft) return;
    if (key !== "" && !ownsFind(key)) {
      setBlocked(`You don't have the ${decorName(key).toLowerCase()} yet. You can buy it in Desk Finds, and then it will be here.`);
      return;
    }
    setBlocked("");
    commit({ ...draft, decor: { ...draft.decor, show: key } });
  };
  /** value: "" takes the look off; the keyboard takes a colour id, the others their item key. */
  const pickLook = (slot: LookSlot, value: string) => {
    if (!draft) return;
    if (value !== "" && !ownsFind(LOOK_ITEMS[slot].key)) {
      setBlocked(`You don't have the ${LOOK_ITEMS[slot].name.toLowerCase()} yet. You can buy it in Desk Finds, and then it will be here.`);
      return;
    }
    setBlocked("");
    commit({ ...draft, looks: { ...draft.looks, [slot]: value } });
  };
  /** itemKey "" takes off whatever the buddy wears in that body slot. */
  const itemName_ = (key: string) => (WARDROBE_ITEMS.find((w) => w.key === key)?.name ?? "item").toLowerCase();
  const pickWear = (buddy: string, slot: "scarf" | "hat" | "glasses" | "pack", itemKey: string) => {
    if (!draft) return;
    if (itemKey !== "" && !ownsFind(itemKey)) {
      setBlocked(`You don't have the ${itemName_(itemKey)} yet. You can buy it in Desk Finds, and then it will be here.`);
      return;
    }
    setBlocked("");
    // An item is owned once, so it is worn by one buddy at a time.
    const next: Layout["wardrobe"] = {};
    for (const [b, w] of Object.entries(draft.wardrobe)) {
      if (itemKey !== "" && w[slot] === itemKey) {
        const rest = { ...w };
        delete rest[slot];
        if (rest.scarf || rest.hat || rest.glasses || rest.pack) next[b] = rest;
        continue;
      }
      next[b] = { ...w };
    }
    if (itemKey !== "") next[buddy] = { ...next[buddy], [slot]: itemKey };
    else if (next[buddy]) {
      delete next[buddy][slot];
      if (!next[buddy].scarf && !next[buddy].hat && !next[buddy].glasses && !next[buddy].pack) delete next[buddy];
    }
    commit({ ...draft, wardrobe: next });
  };
  const pickBuddy = (id: string | "none") => {
    if (!draft) return;
    if (id === "none") {
      setBlocked("");
      commit({ ...draft, companions: [] });
      return;
    }
    if (!isOwned("companions", id)) {
      setBlocked(
        "Can't place this buddy yet: it hasn't been found. Buddies are found through milestones and the shop, and only then can they go on your desk.",
      );
      return;
    }
    const has = draft.companions.includes(id);
    if (!has && draft.companions.length >= MAX_COMPANIONS) {
      setBlocked(`Your desk has room for ${MAX_COMPANIONS} buddies for now. Take one off to seat another.`);
      return;
    }
    setBlocked("");
    commit({
      ...draft,
      companions: has ? draft.companions.filter((c) => c !== id) : [...draft.companions, id],
    });
  };

  // Home's "Decorate" button arrives here with ?decorate=1 and opens Decorate straight away, on the first spot (Desk surface).
  // Desk Finds adds &spot=... so "Place on my desk" opens on the spot that item belongs to.
  useEffect(() => {
    if (!loading && !loadError && params.get("decorate") === "1") {
      const asked = params.get("spot") as Spot | null;
      const first: Spot = asked && SPOTS.includes(asked) ? asked : "surface";
      const base: Layout = { ...saved, companions: [...saved.companions], decor: { ...saved.decor }, looks: { ...saved.looks }, wardrobe: JSON.parse(JSON.stringify(saved.wardrobe)) };
      const pv = params.get("preview");
      const previewing = !!pv && spotForFind(pv) !== null && !ownsFind(pv);
      setDraft(previewing ? withPreview(base, pv) : base);
      setPreviewKey(previewing ? pv : null);
      focusSpot.current = first === "surface" ? "" : first;
      // An item placed from Desk Finds goes into the first free desk-item spot, so it never replaces something already placed.
      if (first === "decor") setDecorSlot(DECOR_SLOTS.find((d) => !saved.decor[d]) ?? "d1");
      setParams({}, { replace: true });
    }
  }, [loading, loadError, params, saved, setParams, ownsFind]);

  useEffect(() => {
    if (!decorating || !focusSpot.current) return;
    const el = document.getElementById("spot-" + focusSpot.current);
    focusSpot.current = "";
    el?.scrollIntoView({ block: "center" });
    el?.focus({ preventScroll: true });
  }, [decorating]);

  const names = cur.companions.map(buddyName);
  const companionLine =
    names.length > 1
      ? `${names.join(" and ")} are keeping your seat.`
      : names.length === 1
        ? `${names[0]} is keeping your seat.`
        : "Your companion spot is waiting for your first buddy.";
  const sceneAlt =
    names.length > 1
      ? "Your desk with several buddies seated. This picture shows only one."
      : names.length === 1
        ? `Your desk with ${names[0]} on the companion mat`
        : "Your desk with an empty spot for a companion";

  const rows: { slot: Spot; label: string; value: string; color: string }[] = [
    ...SLOTS.map((s) => {
      const it = ITEMS[s].find((i) => i.id === cur[s]) ?? ITEMS[s][0];
      return { slot: s as Spot, label: SLOT_LABEL[s], value: it.name, color: it.swatch };
    }),
    {
      slot: "decor",
      label: SLOT_LABEL.decor,
      value: DECOR_SLOTS.filter((d) => cur.decor[d]).map((d) => decorName(cur.decor[d])).join(", ") || "Nothing placed yet",
      color: "#F2C766",
    },
    {
      slot: "showpiece",
      label: SLOT_LABEL.showpiece,
      value: cur.decor.show ? decorName(cur.decor.show) : "Nothing on show yet",
      color: "#6FB5C9",
    },
    {
      slot: "looks",
      label: SLOT_LABEL.looks,
      value: LOOK_SLOTS.filter((k) => cur.looks[k]).map((k) => (k === "keyboard" ? `Keyboard colourway (${cur.looks.keyboard})` : LOOK_ITEMS[k].name)).join(", ") || "Nothing applied yet",
      color: "#E8A598",
    },
    {
      slot: "wardrobe",
      label: SLOT_LABEL.wardrobe,
      value: WARDROBE_BUDDIES.filter((b) => cur.wardrobe[b]?.scarf || cur.wardrobe[b]?.hat || cur.wardrobe[b]?.glasses || cur.wardrobe[b]?.pack).map((b) => `${buddyName(b)}: ${[cur.wardrobe[b]?.scarf && "tiny scarf", cur.wardrobe[b]?.hat && "party hat", cur.wardrobe[b]?.glasses && "reading glasses", cur.wardrobe[b]?.pack && "tiny backpack"].filter(Boolean).join(" and ")}`).join(", ") || "Nothing worn yet",
      color: "#8FA98A",
    },
    {
      slot: "companions",
      label: SLOT_LABEL.companions,
      value: names.length ? names.join(", ") : "Empty spot",
      color: "#FBF3E3",
    },
  ];

  // Decorate rows (design, 16 Dec): one row per spot with a dropdown. Spots that take several things
  // (Desk items, Looks, Companions, Wardrobe) use "Add or remove…" and tick what is placed.
  type Opt = { value: string; text: string; own: boolean; on: boolean };
  type DecorRow = { spot: Spot; label: string; color: string; multi: boolean; opts: Opt[]; pick: (value: string) => void; changed: boolean };
  const sameList = (a: string[], b: string[]) => a.slice().sort().join() === b.slice().sort().join();
  const toggleDecor = (key: string) => {
    if (!draft) return;
    const placed = DECOR_SLOTS.filter((d) => draft.decor[d] === key);
    if (placed.length > 0) {
      setBlocked("");
      commit({ ...draft, decor: { ...draft.decor, ...Object.fromEntries(placed.map((d) => [d, ""])) } });
      return;
    }
    const free = DECOR_SLOTS.find((d) => !draft.decor[d]);
    if (!free) {
      setBlocked(`Desk items has room for ${DECOR_SLOTS.length} things. Take one off to place another.`);
      return;
    }
    pickDecor(key, free);
  };
  const decorRows: DecorRow[] = draft
    ? [
        ...SLOTS.map((sl): DecorRow => ({
          spot: sl,
          label: SLOT_LABEL[sl],
          color: ITEMS[sl].find((i) => i.id === cur[sl])?.swatch ?? "#F3E6D2",
          multi: false,
          changed: draft[sl] !== saved[sl],
          opts: ITEMS[sl].map((it) => ({ value: it.id, text: it.name + (it.starter ? " · Starter" : ""), own: isOwned(sl, it.id), on: cur[sl] === it.id })),
          pick: (v) => pickSlotItem(sl, v),
        })),
        {
          spot: "decor",
          label: SLOT_LABEL.decor,
          color: "#F2C766",
          multi: true,
          changed: DECOR_SLOTS.some((d) => draft.decor[d] !== saved.decor[d]),
          opts: [...DECOR_ITEMS, { key: MUG_ON_COASTER.key, name: MUG_ON_COASTER.name }].map((it) => {
            const on = DECOR_SLOTS.some((d) => draft.decor[d] === it.key);
            return { value: it.key, text: it.name, own: on || decorParts(it.key).every(ownsFind), on };
          }),
          pick: toggleDecor,
        },
        {
          spot: "showpiece",
          label: SLOT_LABEL.showpiece,
          color: "#6FB5C9",
          multi: false,
          changed: draft.decor.show !== saved.decor.show,
          opts: [{ value: "", text: "Empty spot", own: true, on: cur.decor.show === "" }, ...SHOWPIECE_ITEMS.map((it) => ({ value: it.key, text: it.name, own: ownsFind(it.key), on: cur.decor.show === it.key }))],
          pick: pickShow,
        },
        {
          spot: "looks",
          label: SLOT_LABEL.looks,
          color: "#E8A598",
          multi: true,
          changed: LOOK_SLOTS.some((k) => draft.looks[k] !== saved.looks[k]),
          opts: LOOK_SLOTS.flatMap((k): Opt[] =>
            k === "keyboard"
              ? KEYBOARD_COLOURS.map((c) => ({ value: "kb:" + c.id, text: `Keyboard colourway: ${c.name}`, own: ownsFind(LOOK_ITEMS.keyboard.key), on: cur.looks.keyboard === c.id }))
              : [{ value: k, text: LOOK_ITEMS[k].name, own: ownsFind(LOOK_ITEMS[k].key), on: cur.looks[k] === LOOK_ITEMS[k].key }],
          ),
          pick: (v) => {
            if (v.startsWith("kb:")) {
              const c = v.slice(3);
              pickLook("keyboard", cur.looks.keyboard === c ? "" : c);
            } else {
              const k = v as LookSlot;
              pickLook(k, cur.looks[k] === LOOK_ITEMS[k].key ? "" : LOOK_ITEMS[k].key);
            }
          },
        },
        {
          spot: "companions",
          label: SLOT_LABEL.companions,
          color: "#FBF3E3",
          multi: true,
          changed: !sameList(draft.companions, saved.companions),
          opts: [
            { value: "none", text: "Empty spot", own: true, on: cur.companions.length === 0 },
            ...BUDDIES.map((b) => {
              const own = isOwned("companions", b.id);
              return { value: b.id, text: own ? b.name : "Not yet found", own, on: cur.companions.includes(b.id) };
            }),
          ],
          pick: pickBuddy,
        },
        {
          spot: "wardrobe",
          label: SLOT_LABEL.wardrobe,
          color: "#8FA98A",
          multi: true,
          changed: WARDROBE_BUDDIES.some((b) => (["scarf", "hat", "glasses", "pack"] as const).some((k) => (draft.wardrobe[b]?.[k] ?? "") !== (saved.wardrobe[b]?.[k] ?? ""))),
          opts: WARDROBE_BUDDIES.filter((b) => isOwned("companions", b)).flatMap((b) =>
            WARDROBE_ITEMS.filter((w) => w.ready && canWear(b, w.slot)).map((w) => ({ value: `${b}|${w.slot}|${w.key}`, text: `${buddyName(b)}: ${w.name}`, own: ownsFind(w.key) || cur.wardrobe[b]?.[w.slot] === w.key, on: cur.wardrobe[b]?.[w.slot] === w.key })),
          ),
          pick: (v) => {
            const [b, slot, key] = v.split("|") as [string, "scarf" | "hat" | "glasses" | "pack", string];
            pickWear(b, slot, cur.wardrobe[b]?.[slot] === key ? "" : key);
          },
        },
      ]
    : [];

  if (loading) {
    return (
      <div className="app-shell">
        <AppHeader />
        <div className="container db-page">
          <h1 className="t-h1">My Desk</h1>
          <p className="text-muted t-body" role="status">Setting up your desk…</p>
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <AppHeader />
      <main className="container db-page md-page" id="my-desk">
        <div className="md-head">
          <div>
            <h1 className="t-h1">My Desk</h1>
            <p className="text-muted t-body">Your own little corner of DeskBuddies. Arrange it however feels like yours.</p>
          </div>
          <div className="md-views">
            <div role="group" aria-label="Change View" className="md-views__row">
              <button type="button" aria-pressed="true" className="md-seg md-seg--on">Desktop</button>
              <button type="button" aria-disabled="true" aria-label="Workspace, locked" className="md-seg md-seg--locked">🔒 Workspace</button>
              <button type="button" aria-disabled="true" aria-label="Room, locked" className="md-seg md-seg--locked">🔒 Room</button>
            </div>
            <span className="text-muted t-body-sm">More views unlock as your Buddy Collection grows. Requirements are still provisional.</span>
          </div>
        </div>

        {loadError && (
          <p className="md-blocked" role="alert">
            Couldn't load your saved desk, so you're seeing the starter desk. Refresh to try again. Saving is turned off until it loads.
          </p>
        )}

        <div role="status" aria-live="polite">
          {notice && <div className="md-notice">✓ {notice}</div>}
        </div>

        <div className="md-grid">
          <div className={"md-left" + (decorating ? " md-left--dec" : "")}>
          <section className="card md-stage" aria-labelledby="md-stage-h">
            <h2 id="md-stage-h" className="sr-only">Your desk</h2>
            {decorating && (
              <div className="md-decorating">
                <strong>{previewKey ? "Preview" : "Decorating"}</strong>
                <span className="text-muted t-body-sm">
                  {previewKey
                    ? `This is ${decorName(previewKey)} on your desk. You don't have it yet, so nothing here can be saved. Press Cancel when you're done.`
                    : "Nothing changes until you press Save."}
                </span>
                {previewKey && <Link to="/deskfinds" className="t-body-sm">Back to Desk Finds</Link>}
              </div>
            )}
            <div className="md-scene">
              <DeskScene src={sceneFor(cur)} alt={sceneAlt} decor={cur.decor} looks={cur.looks} buddy={cur.companions[0]} wardrobe={cur.wardrobe} className="md-scene__img" />
            </div>
            <div className="md-stage__bar">
              <div className="md-stage__text">
                <strong>Desktop view</strong>
                <span className="text-muted">{companionLine}</span>
              </div>
              <div className="md-actions">
                {!decorating ? (
                  <>
                    <button type="button" className="btn btn-primary" onClick={startAt("surface")} disabled={loadError}>
                      Decorate
                    </button>
                    <Link to="/my-desk/visitor-preview" className="btn btn-secondary">
                      See how visitors see it
                    </Link>
                  </>
                ) : null}
              </div>
            </div>
            <p className="text-muted t-body-sm">
              Placeholder art: only the companion spot redraws, and it can show one buddy. Item names are placeholders.
            </p>
          </section>
          {!decorating && <MyPinBoard />}
          </div>

          <div className="md-side">
            {!decorating ? (
              <>
                <h2 className="md-around">Around your desk</h2>
                <DeskTimeCard />
                <DeskFindsCard />
                <BuddyCollectionCard />
              {/* "On your desk" is kept as text for screen readers only (design, 12 Dec 2026): Decorate already changes every spot. */}
              <section className="sr-only" aria-labelledby="md-on-h">
                <h2 id="md-on-h">On your desk</h2>
                <ul id="md-ondesk-text">
                  {rows.map((r) => (
                    <li key={r.slot}>{r.label}: {r.value}</li>
                  ))}
                </ul>
              </section>
              </>
            ) : (
              <section className="card md-dr" aria-labelledby="md-dec-h">
                <h2 id="md-dec-h" className="md-h2">Decorate</h2>
                <div className="md-dr__actions">
                  <button type="button" className="btn btn-primary" onClick={doSave} disabled={changes === 0 || saving || loadError || previewKey !== null}>
                    {saving ? "Saving…" : changes > 0 ? `Save ${changes} ${changes === 1 ? "change" : "changes"}` : "Nothing to save yet"}
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={cancel} disabled={saving}>
                    Cancel
                  </button>
                </div>
                {undo && changes > 0 && (
                  <div className="md-dr__undo" role="status" aria-live="polite">
                    <span>{undo.label} changed.</span>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => {
                        setDraft(undo.prev);
                        setUndo(null);
                        setBlocked("");
                      }}
                    >
                      Undo
                    </button>
                  </div>
                )}
                <p className="text-muted t-body-sm">Pick what goes in each spot. Nothing changes until you press Save.</p>
                <div role="status" aria-live="polite">
                  {blocked && <p className="md-blocked">{blocked}</p>}
                </div>
                <div className="md-dr__rows">
                  {decorRows.map((r) => {
                    const id = "spot-" + r.spot;
                    const onDesk = rows.find((x) => x.slot === r.spot)?.value;
                    return (
                      <div key={r.spot} className="md-dr__row">
                        <span aria-hidden="true" className="md-swatch" style={{ background: r.color }} />
                        <label htmlFor={id} className="md-dr__label">
                          <strong>{r.label + (r.changed ? " · changed" : "")}</strong>
                          {r.multi && <span className="t-body-sm text-muted">On desk: {onDesk}</span>}
                        </label>
                        <select
                          id={id}
                          className="md-dr__select"
                          value={r.multi ? "" : (r.opts.find((o) => o.on)?.value ?? "")}
                          onChange={(e) => {
                            const v = e.target.value;
                            if (v === "" && r.multi) return;
                            pickLabel.current = r.label;
                            r.pick(v);
                          }}
                        >
                          {r.multi && <option value="">Add or remove…</option>}
                          {r.opts.map((o) => (
                            <option key={o.value} value={o.value} disabled={!o.own}>
                              {(r.multi && o.on ? "✓ " : "") + o.text + (o.own ? "" : " · not owned yet")}
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
                </div>
                <p className="text-muted t-body-sm">
                  Greyed-out items aren't yours yet. They unlock through milestones and Challenge rewards, or <Link to="/deskfinds" style={{ fontWeight: 700 }}>Desk Finds</Link>.
                </p>
              </section>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

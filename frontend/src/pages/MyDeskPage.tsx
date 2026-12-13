import { Fragment, useEffect, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import AppHeader from "../components/AppHeader";
import { BuddyCollectionCard, DeskFindsCard, DeskTimeCard } from "../components/MyDeskAroundCards";
import { MyPinBoard } from "../components/DeskStickies";
import DeskScene from "../components/DeskScene";
import { WARDROBE_BUDDIES, canWear } from "../lib/wardrobeArt";
import { useMyDesk } from "../lib/useMyDesk";
import {
  spotForFind, ITEMS, SLOTS, SLOT_LABEL, SLOT_HINT, BUDDIES, MAX_COMPANIONS, DECOR_SLOTS, DECOR_ITEMS, SHOWPIECE_ITEMS, MUG_ON_COASTER, decorParts, WARDROBE_ITEMS,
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
  const [spot, setSpot] = useState<Spot>("surface");
  const [notice, setNotice] = useState("");
  const [blocked, setBlocked] = useState("");
  const [saving, setSaving] = useState(false);
  const [params, setParams] = useSearchParams();
  // Set while Desk Finds' "Preview on my desk first" is showing. Saving is off until you leave it.
  const [previewKey, setPreviewKey] = useState<string | null>(null);

  const decorating = draft !== null;
  const cur: Layout = draft ?? saved;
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
    setSpot(s);
    setNotice("");
    setBlocked("");
  };
  const cancel = () => {
    setPreviewKey(null);
    setDraft(null);
    setBlocked("");
  };
  const doSave = async () => {
    if (!draft) return;
    setSaving(true);
    const res = await save(draft);
    setSaving(false);
    if (res.ok) {
      setDraft(null);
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
    setDraft({ ...draft, [slot]: id });
  };
  const pickDecor = (key: string) => {
    if (!draft) return;
    if (key === "") {
      setBlocked("");
      setDraft({ ...draft, decor: { ...draft.decor, [decorSlot]: "" } });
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
    next[decorSlot] = key;
    setDraft({ ...draft, decor: next });
  };
  const pickShow = (key: string) => {
    if (!draft) return;
    if (key !== "" && !ownsFind(key)) {
      setBlocked(`You don't have the ${decorName(key).toLowerCase()} yet. You can buy it in Desk Finds, and then it will be here.`);
      return;
    }
    setBlocked("");
    setDraft({ ...draft, decor: { ...draft.decor, show: key } });
  };
  /** value: "" takes the look off; the keyboard takes a colour id, the others their item key. */
  const pickLook = (slot: LookSlot, value: string) => {
    if (!draft) return;
    if (value !== "" && !ownsFind(LOOK_ITEMS[slot].key)) {
      setBlocked(`You don't have the ${LOOK_ITEMS[slot].name.toLowerCase()} yet. You can buy it in Desk Finds, and then it will be here.`);
      return;
    }
    setBlocked("");
    setDraft({ ...draft, looks: { ...draft.looks, [slot]: value } });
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
    setDraft({ ...draft, wardrobe: next });
  };
  const pickBuddy = (id: string | "none") => {
    if (!draft) return;
    if (id === "none") {
      setBlocked("");
      setDraft({ ...draft, companions: [] });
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
    setDraft({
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
      setSpot(first);
      // An item placed from Desk Finds goes into the first free desk-item spot, so it never replaces something already placed.
      if (first === "decor") setDecorSlot(DECOR_SLOTS.find((d) => !saved.decor[d]) ?? "d1");
      setParams({}, { replace: true });
    }
  }, [loading, loadError, params, saved, setParams, ownsFind]);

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
                ) : (
                  <>
                    <button type="button" className="btn btn-primary" onClick={doSave} disabled={changes === 0 || saving || loadError || previewKey !== null}>
                      {saving ? "Saving…" : changes > 0 ? `Save changes (${changes})` : "Save changes"}
                    </button>
                    <button type="button" className="btn btn-secondary" onClick={cancel} disabled={saving}>
                      Cancel
                    </button>
                  </>
                )}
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
              <section className="card" aria-labelledby="md-dec-h">
                <h2 id="md-dec-h" className="md-h2">Decorate</h2>
                <p className="text-muted t-body-sm">Pick a spot, then pick something from My Stuff.</p>
                <div role="group" aria-label="Spot to decorate" className="md-chips">
                  {SPOTS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      aria-pressed={spot === s}
                      className={"md-seg" + (spot === s ? " md-seg--on" : "")}
                      onClick={() => {
                        setSpot(s);
                        setBlocked("");
                      }}
                    >
                      {SLOT_LABEL[s]}
                    </button>
                  ))}
                </div>
                <div className="md-changing" role="status" aria-live="polite">
                  <span className="md-eyebrow">YOU’RE CHANGING</span>
                  <p className="md-changing__text">
                    <strong>{SLOT_LABEL[spot]}</strong>
                    <span> · now on your desk: {rows.find((r) => r.slot === spot)?.value}</span>
                  </p>
                </div>
                <span className="md-eyebrow">MY STUFF · {SLOT_LABEL[spot].toUpperCase()}</span>
                <div className="md-tiles">
                  {spot === "companions" ? (
                    <Groups
                      lockedLabel="Not yet found"
                      tiles={[
                        { key: "none", own: true, empty: true, props: { on: cur.companions.length === 0, own: true, name: "Empty spot", state: cur.companions.length === 0 ? "On your desk" : "Owned", color: "#F3E6D2", onPick: () => pickBuddy("none") } },
                        ...BUDDIES.map((b) => {
                          const own = isOwned("companions", b.id);
                          const on = cur.companions.includes(b.id);
                          return { key: b.id, own, props: { on, own, name: own ? b.name : "Not yet found", state: on ? "On your desk" : own ? "Owned" : "Locked", color: "#FBF3E3", onPick: () => pickBuddy(b.id) } };
                        }),
                      ]}
                    />
                  ) : spot === "wardrobe" ? (
                    <>
                      {WARDROBE_BUDDIES.map((b) => {
                        const found = isOwned("companions", b);
                        return (
                          <div key={b} style={{ gridColumn: "1 / -1", display: "grid", gap: 10 }}>
                            <strong className="t-body">{buddyName(b)}</strong>
                            {!found && <p className="text-muted t-body-sm" style={{ margin: 0 }}>{buddyName(b)} hasn't been found yet. Find them first, then dress them here.</p>}
                            {found && !cur.companions.includes(b) && <p className="text-muted t-body-sm" style={{ margin: 0 }}>{buddyName(b)} isn't on your desk right now. They still keep what they wear, and you will see it when they sit there.</p>}
                            {found && cur.companions.length > 0 && cur.companions[0] !== b && cur.companions.includes(b) && <p className="text-muted t-body-sm" style={{ margin: 0 }}>The desk picture shows one buddy at a time, so {buddyName(b)}'s outfit shows when they are the first on your desk.</p>}
                            {found && (
                              <>
                                {(["scarf", "hat", "glasses", "pack"] as const).filter((slot) => canWear(b, slot)).map((slot) => {
                                  const wornKey = cur.wardrobe[b]?.[slot] ?? "";
                                  return (
                                    <Fragment key={slot}>
                                      <Tile on={wornKey === ""} own name={slot === "scarf" ? "No scarf" : slot === "hat" ? "No hat" : slot === "glasses" ? "No glasses" : "No backpack"} state={wornKey === "" ? "Chosen" : "Take it off"} color="#F3E6D2" onPick={() => pickWear(b, slot, "")} />
                                      {WARDROBE_ITEMS.filter((w) => w.ready && w.slot === slot).map((w) => {
                                        const on = wornKey === w.key;
                                        return (
                                          <Tile
                                            key={w.key}
                                            on={on}
                                            own={ownsFind(w.key)}
                                            name={w.name}
                                            state={on ? "Worn" : ownsFind(w.key) ? "Owned" : "Not owned yet"}
                                            color={slot === "hat" ? "#C8694A" : slot === "glasses" ? "#8C5F3A" : slot === "pack" ? "#D6A445" : "#8FA98A"}
                                            onPick={() => pickWear(b, slot, w.key)}
                                          />
                                        );
                                      })}
                                    </Fragment>
                                  );
                                })}
                              </>
                            )}
                          </div>
                        );
                      })}
                      <p className="text-muted t-body-sm" style={{ gridColumn: "1 / -1", margin: 0 }}>
                        Every Desk Finds wardrobe item can be worn now. A few buddies skip one: Tabby has no glasses (it already has big rimmed eyes) and Bookmark has no backpack (it is hemmed in by books).
                      </p>
                    </>
                  ) : spot === "looks" ? (
                    <Groups
                      tiles={LOOK_SLOTS.flatMap((k) => {
                        const it = LOOK_ITEMS[k];
                        const own = ownsFind(it.key);
                        if (k === "keyboard") {
                          // One item, three colours: pick a colour, tap it again to take it off.
                          return KEYBOARD_COLOURS.map((c) => {
                            const on = cur.looks.keyboard === c.id;
                            return {
                              key: "kb-" + c.id,
                              own,
                              props: {
                                on, own,
                                name: `Keyboard colourway: ${c.name}`,
                                state: on ? "Applied · tap to take off" : own ? "Owned · tap to apply" : "Not owned yet",
                                color: c.id === "sage" ? "#8FA98A" : c.id === "rose" ? "#C98578" : "#586A8C",
                                onPick: () => pickLook("keyboard", on ? "" : c.id),
                              },
                            };
                          });
                        }
                        const on = cur.looks[k] === it.key;
                        return [{ key: k, own, props: { on, own, name: it.name, state: on ? "Applied · tap to take off" : own ? "Owned · tap to apply" : "Not owned yet", color: "#E8A598", onPick: () => pickLook(k, on ? "" : it.key) } }];
                      })}
                    />
                  ) : spot === "showpiece" ? (
                    <Groups
                      tiles={[
                        { key: "none", own: true, empty: true, props: { on: cur.decor.show === "", own: true, name: "Empty spot", state: cur.decor.show === "" ? "On show: nothing" : "Take it off", color: "#F3E6D2", onPick: () => pickShow("") } },
                        ...SHOWPIECE_ITEMS.map((it) => {
                          const own = ownsFind(it.key);
                          const on = cur.decor.show === it.key;
                          return { key: it.key, own, props: { on, own, name: it.name, state: on ? "On show" : own ? "Owned" : "Not owned yet", color: "#6FB5C9", onPick: () => pickShow(it.key) } };
                        }),
                      ]}
                    />
                  ) : spot === "decor" ? (
                    <>
                      <div role="group" aria-label="Spot on the desk" className="md-chips" style={{ gridColumn: "1 / -1" }}>
                        {DECOR_SLOTS.map((d, i) => (
                          <button
                            key={d}
                            type="button"
                            aria-pressed={decorSlot === d}
                            className={"md-seg" + (decorSlot === d ? " md-seg--on" : "")}
                            onClick={() => { setDecorSlot(d); setBlocked(""); }}
                          >
                            Spot {i + 1}{cur.decor[d] ? " ·" : ""}
                          </button>
                        ))}
                      </div>
                      <Groups
                        tiles={[
                          { key: "none", own: true, empty: true, props: { on: cur.decor[decorSlot] === "", own: true, name: "Empty spot", state: cur.decor[decorSlot] === "" ? "In this spot" : "Take it off", color: "#F3E6D2", onPick: () => pickDecor("") } },
                          ...DECOR_ITEMS.map((it) => {
                            const own = ownsFind(it.key);
                            const at = DECOR_SLOTS.findIndex((d) => decorParts(cur.decor[d]).includes(it.key));
                            const paired = at >= 0 && cur.decor[DECOR_SLOTS[at]] === MUG_ON_COASTER.key;
                            const on = at >= 0 && DECOR_SLOTS[at] === decorSlot && !paired;
                            return {
                              key: it.key,
                              own,
                              props: {
                                on, own, name: it.name,
                                state: on ? "In this spot" : paired ? `On a coaster in spot ${at + 1}` : at >= 0 ? `In spot ${at + 1}` : own ? "Owned" : "Not owned yet",
                                color: "#F2C766",
                                onPick: () => pickDecor(it.key),
                              },
                            };
                          }),
                          (() => {
                            const own = MUG_ON_COASTER.parts.every(ownsFind);
                            const at = DECOR_SLOTS.findIndex((d) => cur.decor[d] === MUG_ON_COASTER.key);
                            const on = at >= 0 && DECOR_SLOTS[at] === decorSlot;
                            return {
                              key: MUG_ON_COASTER.key,
                              own,
                              props: {
                                on, own, name: MUG_ON_COASTER.name,
                                state: on ? "In this spot" : at >= 0 ? `In spot ${at + 1}` : own ? "Uses your mug and coaster set" : "Needs the tea mug and the coaster set",
                                color: "#F2C766",
                                onPick: () => pickDecor(MUG_ON_COASTER.key),
                              },
                            };
                          })(),
                        ]}
                      />
                    </>
                  ) : (
                    <Groups
                      tiles={ITEMS[spot].map((it) => {
                        const own = isOwned(spot, it.id);
                        const on = cur[spot] === it.id;
                        return { key: it.id, own, props: { on, own, name: it.name + (it.starter ? " · Starter" : ""), state: on ? "On your desk" : own ? "Owned" : "Not owned yet", color: it.swatch, onPick: () => pickSlotItem(spot, it.id) } };
                      })}
                    />
                  )}
                </div>
                <div role="status" aria-live="polite">
                  {blocked && <p className="md-blocked">{blocked}</p>}
                </div>
                <p className="text-muted t-body-sm">{SLOT_HINT[spot]}</p>
                <p className="t-body-sm"><strong>{changes === 0 ? "No changes yet." : `${changes} ${changes === 1 ? "change" : "changes"} not saved.`}</strong></p>
              </section>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

type TileProps = { on: boolean; own: boolean; name: string; state: string; color: string; onPick: () => void };
type TileSpec = { key: string; own: boolean; empty?: boolean; props: TileProps };

/** Items you have come first under "Yours", then the ones you don't have yet (still dashed, no prices), as in the design. */
function Groups({ tiles, lockedLabel = "Not owned yet" }: { tiles: TileSpec[]; lockedLabel?: string }): ReactNode {
  const mine = tiles.filter((t) => t.own);
  const rest = tiles.filter((t) => !t.own);
  return (
    <>
      <h3 className="md-group" style={{ gridColumn: "1 / -1" }}>Yours · {mine.filter((t) => !t.empty).length}</h3>
      {mine.map((t) => <Tile key={t.key} {...t.props} />)}
      {rest.length > 0 && (
        <>
          <h3 className="md-group" style={{ gridColumn: "1 / -1" }}>{lockedLabel} · {rest.length}</h3>
          {rest.map((t) => <Tile key={t.key} {...t.props} />)}
        </>
      )}
    </>
  );
}

function Tile(props: TileProps) {
  return (
    <button
      type="button"
      aria-pressed={props.on}
      className={"md-tile" + (props.on ? " md-tile--on" : "") + (props.own ? "" : " md-tile--locked")}
      onClick={props.onPick}
    >
      <span aria-hidden="true" className="md-swatch" style={{ background: props.color }} />
      <span className="md-tile__text">
        <strong>{props.name}</strong>
        <span>{props.state}</span>
      </span>
    </button>
  );
}

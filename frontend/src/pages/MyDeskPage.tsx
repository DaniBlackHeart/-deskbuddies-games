import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import AppHeader from "../components/AppHeader";
import { BuddyCollectionCard, DeskFindsCard, DeskTimeCard } from "../components/MyDeskAroundCards";
import { MyPinBoard } from "../components/DeskStickies";
import DeskScene from "../components/DeskScene";
import DeskBuilder, { type TrayTab } from "../components/DeskBuilder";
import { canWear } from "../lib/wardrobeArt";
import { useMyDesk } from "../lib/useMyDesk";
import { addNear, deskItem, deskItemName, partsOf, type Desk } from "../lib/deskPlacement";
import { spotForFind, ITEMS, LOOK_SLOTS, LOOK_ITEMS, KEYBOARD_COLOURS, WARDROBE_ITEMS, SHOWPIECE_ITEMS, buddyName, decorName } from "../lib/deskCatalog";

// My Desk: look at your desk, decorate it, save. Decorating is free placement on a grid (canvas board
// 06b). Placing an item never costs deskbits, Buddy XP or access. The browser only asks for a layout;
// the desk-save Edge Function checks ownership and placement.

/** Which tray tab the old Decorate spot names (still used by Desk Finds links) land on. */
const SPOT_TAB: Record<string, TrayTab> = {
  decor: "Decor", showpiece: "Decor", looks: "Desk top", surface: "Desk top", pad: "Desk top", mat: "Desk top",
  companions: "Buddies", wardrobe: "Buddies", monitor: "Tech", extra: "Tech", keyboard: "Tech", mouse: "Tech", lamp: "Cozy",
};

/** Desk Finds "Preview on my desk first": put an item you don't own yet on a copy of your desk. Nothing here can be saved. */
function withPreview(d: Desk, key: string): { desk: Desk; selected: string } {
  const out: Desk = { ...d, looks: { ...d.looks }, wardrobe: JSON.parse(JSON.stringify(d.wardrobe)) };
  const lookSlot = LOOK_SLOTS.find((s) => s !== "mat" && LOOK_ITEMS[s].key === key);
  const wear = WARDROBE_ITEMS.find((w) => w.key === key);
  if (lookSlot) {
    out.looks[lookSlot] = lookSlot === "keyboard" ? KEYBOARD_COLOURS[0]?.id ?? "sage" : key;
  } else if (wear) {
    const buddy = out.companions.find((b) => canWear(b, wear.slot));
    if (buddy) out.wardrobe[buddy] = { ...out.wardrobe[buddy], [wear.slot]: key };
  } else {
    const id = "find:" + key;
    const item = deskItem(id);
    if (item) {
      // A mug or coaster already out is lifted first, so the pair can be shown.
      const others = out.placed.filter((p) => !partsOf(p.id).some((k) => partsOf(id).includes(k)));
      out.placed = addNear(others, id, item.under ? 6 : undefined, item.under ? 7 : undefined);
      return { desk: out, selected: id };
    }
  }
  return { desk: out, selected: "" };
}

type Editing = { start: Desk; tab: TrayTab; selected: string; previewKey: string | null };

export default function MyDeskPage() {
  const { saved, loading, loadError, owned, save } = useMyDesk();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [notice, setNotice] = useState("");
  const [params, setParams] = useSearchParams();

  const open = (tab: TrayTab = "All") => {
    setEditing({ start: saved, tab, selected: "", previewKey: null });
    setNotice("");
  };

  // Home's "Decorate" button arrives here with ?decorate=1 and opens Decorate straight away.
  // Desk Finds adds &spot=... so "Place on my desk" opens on the tab that item belongs to.
  useEffect(() => {
    if (!loading && !loadError && params.get("decorate") === "1") {
      const tab = SPOT_TAB[params.get("spot") ?? ""] ?? "All";
      const pv = params.get("preview");
      if (pv && spotForFind(pv) !== null && !owned.has(`find:${pv}`)) {
        const shown = withPreview(saved, pv);
        setEditing({ start: shown.desk, tab, selected: shown.selected, previewKey: pv });
      } else {
        setEditing({ start: saved, tab, selected: "", previewKey: null });
      }
      setNotice("");
      setParams({}, { replace: true });
    }
  }, [loading, loadError, params, saved, owned, setParams]);

  const names = saved.companions.map(buddyName);
  const companionLine =
    names.length > 1
      ? `${names.join(" and ")} are keeping your seat.`
      : names.length === 1
        ? `${names[0]} is keeping your seat.`
        : "Your companion spot is waiting for your first buddy.";
  const sceneAlt = names.length ? `Your desk with ${names.join(" and ")}` : "Your desk";
  const previewName = editing?.previewKey
    ? (LOOK_SLOTS.map((s) => LOOK_ITEMS[s]).find((l) => l.key === editing.previewKey)?.name ??
      WARDROBE_ITEMS.find((w) => w.key === editing.previewKey)?.name ??
      SHOWPIECE_ITEMS.find((i) => i.key === editing.previewKey)?.name ??
      decorName(editing.previewKey)).toLowerCase()
    : undefined;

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

        {editing ? (
          <DeskBuilder
            saved={saved}
            initial={editing.start}
            initialTab={editing.tab}
            initialSelected={editing.selected}
            owned={owned}
            previewName={previewName}
            saveOff={loadError}
            onCancel={() => setEditing(null)}
            onSave={async (desk) => {
              const res = await save(desk);
              if (res.ok) {
                setEditing(null);
                setNotice("Saved. Your desk will look like this next time you visit.");
              }
              return res;
            }}
          />
        ) : (
          <div className="md-grid">
            <div className="md-left">
              <section className="card md-stage" aria-labelledby="md-stage-h">
                <h2 id="md-stage-h" className="sr-only">Your desk</h2>
                <div className="md-scene">
                  <DeskScene desk={saved} alt={sceneAlt} className="md-scene__img" />
                </div>
                <div className="md-stage__bar">
                  <div className="md-stage__text">
                    <strong>Desktop view</strong>
                    <span className="text-muted">{companionLine}</span>
                  </div>
                  <div className="md-actions">
                    <button type="button" className="btn btn-primary" onClick={() => open()} disabled={loadError}>
                      Decorate
                    </button>
                    <Link to="/my-desk/visitor-preview" className="btn btn-secondary">
                      See how visitors see it
                    </Link>
                  </div>
                </div>
                <p className="text-muted t-body-sm">Placeholder art and item names.</p>
              </section>
              <MyPinBoard />
            </div>

            <div className="md-side">
              <h2 className="md-around">Around your desk</h2>
              <DeskTimeCard />
              <DeskFindsCard />
              <BuddyCollectionCard />
              {/* "On your desk" is kept as text for screen readers only (design, 12 Dec 2026). */}
              <section className="sr-only" aria-labelledby="md-on-h">
                <h2 id="md-on-h">On your desk</h2>
                <ul id="md-ondesk-text">
                  <li>Desk surface: {ITEMS.surface.find((i) => i.id === saved.surface)?.name}</li>
                  {saved.placed.map((p) => (
                    <li key={p.id}>{deskItemName(p.id)}</li>
                  ))}
                </ul>
              </section>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

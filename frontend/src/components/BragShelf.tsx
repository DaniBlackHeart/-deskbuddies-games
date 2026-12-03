import { useState } from "react";
import BuddySprite from "./BuddySprite";
import { useBragShelf, type OwnedTrophy, type ShelfItem, type VisitorShelf } from "../lib/useBragShelf";

// The Brag Shelf. BragShelfEditor is the member's own (Profile); BragShelfView is what a visitor sees on
// someone's profile, from member-profile, which only sends visible items. Wording is generic: a card or buddy
// name and a tier, never anything the member wrote. Placeholder art: tier discs and the buddy sprites.

const TIER = { bronze: "Bronze", silver: "Silver", gold: "Gold" } as const;

function Trophy({ kind, id, name, tier }: { kind: string; id: string; name: string; tier: "bronze" | "silver" | "gold" | null }) {
  return (
    <span className="bs-trophy">
      <span className="bs-art" aria-hidden="true">
        {kind === "buddy" ? <BuddySprite id={id} found size={48} /> : <span className={"bs-disc bs-disc--" + (tier ?? "bronze")} />}
      </span>
      <b className="bs-name">{name}</b>
      <span className="bs-sub">{kind === "buddy" ? "Desk Buddy" : `Keepsake · ${TIER[tier ?? "bronze"]}`}</span>
    </span>
  );
}

export function BragShelfView({ shelf, ownerName }: { shelf: VisitorShelf | null | undefined; ownerName: string }) {
  const items = shelf?.items ?? [];
  return (
    <section className="card bs-wrap" aria-labelledby="bs-view-h">
      <h2 id="bs-view-h" className="md-h2">{ownerName}’s Brag Shelf</h2>
      {items.length === 0 ? (
        <p className="text-muted t-body-sm" style={{ margin: 0 }}>Nothing on the shelf yet.</p>
      ) : (
        <ul className="bs-shelf">
          {items.map((it) => (
            <li key={it.slot} className="bs-slot bs-slot--full"><Trophy kind={it.kind} id={it.key} name={it.name} tier={it.tier} /></li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function BragShelfEditor() {
  const { shelf, error, busy, reload, place, remove, setHidden } = useBragShelf();
  const [picked, setPicked] = useState<number | null>(null);
  const [note, setNote] = useState("");

  if (!shelf) {
    return (
      <section className="pf-card" aria-labelledby="pf-shelf">
        <h2 className="pf-h2" id="pf-shelf">The Brag Shelf</h2>
        {error ? (
          <>
            <p role="alert" style={{ margin: 0 }}>{error}</p>
            <div><button type="button" className="btn btn-secondary" onClick={() => void reload()}>Try again</button></div>
          </>
        ) : (
          <p className="text-muted" role="status" style={{ margin: 0 }}>Dusting the shelf…</p>
        )}
      </section>
    );
  }

  const bySlot = new Map<number, ShelfItem>(shelf.items.map((i) => [i.slot, i]));
  const onShelf = new Set(shelf.items.map((i) => i.kind + ":" + i.key));
  const slots = Array.from({ length: shelf.slots }, (_, i) => i + 1);
  const firstEmpty = slots.find((s) => !bySlot.has(s)) ?? null;

  async function put(t: OwnedTrophy) {
    const target = picked ?? firstEmpty;
    if (target === null) return setNote("Your shelf is full. Pick a spot to swap, or take something off first.");
    const ok = await place(t.kind, t.key, target);
    if (ok) { setPicked(null); setNote(`${t.name} is on your shelf.`); }
  }

  return (
    <section className="pf-card" aria-labelledby="pf-shelf">
      <h2 className="pf-h2" id="pf-shelf">The Brag Shelf</h2>
      <p style={{ margin: 0 }}>Show off things you have earned. <strong>Other members can see your shelf.</strong> Hide anything you would rather keep to yourself. It is never public on the internet, and putting things here earns or costs nothing.</p>

      <ul className="bs-shelf" aria-label={`Your shelf, ${shelf.slots} spots`}>
        {slots.map((s) => {
          const it = bySlot.get(s);
          if (!it) {
            const on = picked === s;
            return (
              <li key={s} className="bs-slot">
                <button type="button" className={"bs-empty" + (on ? " bs-empty--on" : "")} aria-pressed={on} disabled={busy} onClick={() => setPicked(on ? null : s)}>
                  {on ? `Spot ${s}: pick a trophy below` : `Spot ${s} is empty`}
                </button>
              </li>
            );
          }
          return (
            <li key={s} className={"bs-slot bs-slot--full" + (it.hidden ? " bs-slot--hidden" : "")}>
              <Trophy kind={it.kind} id={it.key} name={it.name} tier={it.tier} />
              <span className="bs-vis" role="status">{it.hidden ? "Hidden from visitors" : "Visitors can see this"}</span>
              <span className="bs-actions">
                <button type="button" className="bs-link" disabled={busy} aria-label={`${it.hidden ? "Show" : "Hide"} ${it.name} ${it.hidden ? "to" : "from"} visitors`} onClick={() => void setHidden(s, !it.hidden)}>{it.hidden ? "Show" : "Hide"}</button>
                <button type="button" className="bs-link" disabled={busy} aria-label={`Take ${it.name} off the shelf`} onClick={() => void remove(s)}>Take off</button>
              </span>
            </li>
          );
        })}
      </ul>
      <p className="text-muted pf-small" style={{ margin: 0 }}>{shelf.slots} spots are open. More open as you earn more.</p>

      <h3 className="bs-h3">What you have earned</h3>
      {shelf.owned.length === 0 ? (
        <p className="text-muted" style={{ margin: 0 }}>Nothing yet. Keepsakes and Desk Buddies you earn can go on your shelf.</p>
      ) : (
        <ul className="bs-owned">
          {shelf.owned.map((t) => {
            const placed = onShelf.has(t.kind + ":" + t.key);
            return (
              <li key={t.kind + t.key} className="bs-own">
                <Trophy kind={t.kind} id={t.key} name={t.name} tier={t.tier} />
                <button type="button" className="btn btn-secondary" disabled={busy || placed} aria-label={placed ? `${t.name} is on your shelf` : `Put ${t.name} on your shelf`} onClick={() => void put(t)}>
                  {placed ? "On the shelf" : "Put on shelf"}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {error && <p role="alert" style={{ margin: 0 }}>{error}</p>}
      <p className="text-muted pf-small" role="status" style={{ margin: 0, minHeight: "1.2em" }}>{note}</p>
    </section>
  );
}

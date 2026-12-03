import { useState } from "react";
import { Link } from "react-router-dom";
import AppHeader from "../components/AppHeader";
import { TrophyIcon } from "../components/BragShelf";
import { trophyKindLine } from "../lib/shelfIcons";
import { stepLine } from "../lib/keepsakeLines";
import { useBragShelf, type OwnedTrophy, type ShelfItem } from "../lib/useBragShelf";

// Edit shelf (design canvas: EditShelf). Choose which earned trophies to show. A display only: placing, hiding,
// moving or removing earns and costs nothing, and trophies stay earned. Everything is checked on the server
// (brag-shelf): what you own, how many spots you have, one item per spot. No dragging: Move earlier / Move later
// work by keyboard, on a phone and with a screen reader. The status line is a live region. The "how you earned it"
// line is shown to you only; whether visitors see it is still undecided.

const howLine = (t: OwnedTrophy) => (t.kind === "buddy" ? "Found a Desk Buddy." : t.kind === "trophy" ? `${t.line ?? "Granted by the team."}${t.label ? " " + t.label + "." : ""}` : stepLine({ key: t.key, name: t.name, threshold: t.threshold ?? 0 }));

export default function EditShelfPage() {
  const { shelf, error, busy, reload, place, remove, setHidden, swap } = useBragShelf();
  const [msg, setMsg] = useState("");

  const bySlot = new Map<number, ShelfItem>((shelf?.items ?? []).map((i) => [i.slot, i]));
  const slots = shelf ? Array.from({ length: shelf.slots }, (_, i) => i + 1) : [];
  const used = shelf?.items.length ?? 0;
  const full = !!shelf && used >= shelf.slots;
  const onShelf = new Set((shelf?.items ?? []).map((i) => i.kind + ":" + i.key));
  const pool = (shelf?.owned ?? []).filter((t) => !onShelf.has(t.kind + ":" + t.key));

  async function add(t: OwnedTrophy) {
    const at = slots.find((s) => !bySlot.has(s));
    if (at === undefined) return setMsg("The shelf is full. Remove a trophy to add another.");
    if (await place(t.kind, t.key, at)) setMsg(`${t.name} added to slot ${at}. Visitors can see it.`);
  }
  async function toggle(it: ShelfItem) {
    if (await setHidden(it.slot, !it.hidden)) setMsg(it.hidden ? `${it.name} is visible to visitors again.` : `${it.name} is hidden. Only you can see it.`);
  }
  async function move(it: ShelfItem, to: number) {
    if (await swap(it.slot, to)) setMsg(`${it.name} moved to slot ${to}.`);
  }
  async function drop(it: ShelfItem) {
    if (await remove(it.slot)) setMsg(`${it.name} removed. It is still yours, and still earned.`);
  }

  return (
    <div className="app-shell">
      <AppHeader />
      <main className="container db-page es-page" id="edit-shelf">
        <Link to="/profile" className="page-back"><span aria-hidden="true">‹</span> Back to your Profile</Link>
        <div>
          <div className="pf-eyebrow">THE BRAG SHELF</div>
          <h1 className="t-h1" style={{ margin: 0 }}>Edit shelf</h1>
          <p className="text-muted t-subtitle" style={{ margin: "4px 0 0" }}>Choose which earned trophies to show on your desk.</p>
        </div>

        <section className="es-vis" aria-labelledby="es-vis-h">
          <h2 id="es-vis-h" className="es-vis__h">Visitors can see this shelf</h2>
          <p style={{ margin: 0 }}>Nothing is hidden unless you hide it. A hidden trophy is shown to nobody but you. Placing, hiding or removing a trophy never changes your XP, deskbits or access, and trophies stay earned. It is shown to signed-in members only, never on the public internet.</p>
        </section>

        <p className="es-status" role="status">{error || msg}</p>

        {!shelf ? (
          error ? <div><button type="button" className="btn btn-secondary" onClick={() => void reload()}>Try again</button></div> : <p className="text-muted" role="status">Dusting the shelf…</p>
        ) : (
          <div className="es-cols">
            <section className="es-panel" aria-labelledby="es-on">
              <div className="row-between" style={{ flexWrap: "wrap", gap: 8 }}>
                <h2 id="es-on" className="es-h2">On your shelf</h2>
                <span className="es-count">{used} of {shelf.slots} slots used</span>
              </div>
              <p className="text-muted t-body-sm" style={{ margin: 0 }}>You start with a few and get another as you earn more trophies.</p>
              <ul className="es-slots">
                {slots.map((s) => {
                  const it = bySlot.get(s);
                  if (!it) {
                    return (
                      <li key={s} className="bs-card bs-card--empty es-slot">
                        <div className="es-slot__row"><span className="bs-num" aria-hidden="true">{s}</span><span className="text-muted t-body-sm">Empty slot. Add something from your trophies.</span></div>
                      </li>
                    );
                  }
                  const canUp = s > 1 && bySlot.has(s - 1);
                  const canDown = s < shelf.slots && bySlot.has(s + 1);
                  return (
                    <li key={s} className="bs-card bs-card--full es-slot">
                      <div className="es-slot__row">
                        <span className="bs-num" aria-hidden="true">{s}</span>
                        <TrophyIcon kind={it.kind} id={it.key} step={it.step} />
                        <span className="bs-text">
                          <b className="bs-name">{it.name}</b>
                          <span className="bs-sub">{it.kind === "trophy" ? it.line : trophyKindLine(it.kind, it.tier)}</span>
                          {it.label && <span className="bs-count">{it.label}</span>}
                        </span>
                        {it.hidden && <span className="es-hidtag">Hidden</span>}
                      </div>
                      <div className="es-ctl">
                        <button type="button" role="switch" aria-checked={!it.hidden} aria-label={`Show ${it.name} to visitors`} disabled={busy}
                          className={"es-btn" + (!it.hidden ? " es-btn--on" : "")} onClick={() => void toggle(it)}>
                          {it.hidden ? "Hidden: tap to show" : "Visible to visitors"}
                        </button>
                        <button type="button" aria-label={`Move ${it.name} earlier`} disabled={busy || !canUp} className="es-btn" onClick={() => void move(it, s - 1)}>Move earlier</button>
                        <button type="button" aria-label={`Move ${it.name} later`} disabled={busy || !canDown} className="es-btn" onClick={() => void move(it, s + 1)}>Move later</button>
                        <button type="button" aria-label={`Remove ${it.name} from the shelf`} disabled={busy} className="es-btn" onClick={() => void drop(it)}>Remove</button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>

            <section className="es-panel" aria-labelledby="es-pool">
              <h2 id="es-pool" className="es-h2">Your trophies</h2>
              <p className="text-muted t-body-sm" style={{ margin: 0 }}>Earned and not on the shelf. Each line says how you earned it.</p>
              {pool.length === 0 && (
                <p className="text-muted" style={{ margin: 0 }}>
                  {shelf.owned.length === 0 ? "Nothing yet. Keepsakes and Desk Buddies you earn can go here." : "Everything you have earned is on your shelf."}
                </p>
              )}
              <ul className="es-slots">
                {pool.map((t) => (
                  <li key={t.kind + t.key} className="bs-card bs-card--full es-pool">
                    <TrophyIcon kind={t.kind} id={t.key} step={t.step} />
                    <span className="bs-text">
                      <b className="bs-name">{t.name}</b>
                      <span className="bs-sub">{t.kind === "trophy" ? "Recognition" : trophyKindLine(t.kind, t.tier)}</span>
                      <span className="es-how">{howLine(t)}</span>
                    </span>
                    <button type="button" aria-label={`Add ${t.name} to the shelf`} aria-disabled={full || undefined} disabled={busy}
                      className={"es-btn" + (full ? "" : " es-btn--on")} onClick={() => void add(t)}>Add</button>
                  </li>
                ))}
              </ul>
              {full && pool.length > 0 && <p className="es-full">The shelf is full. Remove a trophy to add another.</p>}
            </section>
          </div>
        )}

        <div><Link to="/profile" className="btn btn-primary es-done">Done</Link></div>
        <p className="text-muted pf-small" style={{ margin: 0 }}>Changes save as you go.</p>
      </main>
    </div>
  );
}

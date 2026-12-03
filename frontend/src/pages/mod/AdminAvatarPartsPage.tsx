import { useState } from "react";
import { AVATAR_SLOTS, HAIR_COLORS, PARTS, SKIN, SLOT_LABEL, type AvatarSlot, type PartKind } from "../../lib/avatarCatalog";

// Avatar parts and where they come from (design: Debbie | Admin and back-end views, Avatar parts). Read-only for now.
// The avatar catalog is held in code (frontend/src/lib/avatarCatalog.ts, mirrored in supabase/functions/_shared/avatarCatalog.ts) and ships with
// a release; there is no database table or Admin function to change a part's name, source, price or status. So this page lists what exists and
// where each part comes from, and says plainly that nothing here can be edited yet. No fake edit form. Prices are placeholders.
// Nothing grants non-starter parts yet (member-avatar), so those show as "Not available yet", not "Active".

type Row = { id: string; slot: AvatarSlot; name: string; kind: PartKind; price?: number; hint?: string };

const SOURCE: Record<PartKind, { label: string; card: string; line: string }> = {
  free: { label: "Free base", card: "Free base", line: "Always available to every signed-in member." },
  shop: { label: "Desk Finds", card: "Desk Finds", line: "Bought with deskbits. One per member." },
  earned: { label: "Earned", card: "Earned", line: "Granted by a milestone. Never sold." },
  supp: { label: "Supporter", card: "Supporter", line: "On hold until the funding rules say what supporters get." },
};
const KINDS: PartKind[] = ["free", "shop", "earned", "supp"];

function buildRows(): Row[] {
  const rows: Row[] = [
    ...SKIN.map((s): Row => ({ id: s.id, slot: "skin", name: `${s.name} skin tone`, kind: "free" })),
    ...HAIR_COLORS.map((h): Row => ({ id: h.id, slot: "hairc", name: `${h.name} hair colour`, kind: "free" })),
  ];
  for (const slot of AVATAR_SLOTS) {
    if (slot === "skin" || slot === "hairc") continue;
    for (const p of PARTS[slot]) rows.push({ id: p.id, slot, name: p.name, kind: p.kind, price: p.price, hint: p.hint });
  }
  return rows;
}
const ROWS = buildRows();
const rowKey = (r: Row) => `${r.slot}:${r.id}`;

export default function AdminAvatarPartsPage() {
  const [filter, setFilter] = useState<PartKind | "all">("all");
  const [picked, setPicked] = useState<string | null>(null);
  const shown = ROWS.filter((r) => filter === "all" || r.kind === filter);
  const it = ROWS.find((r) => rowKey(r) === picked) ?? null;

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div>
        <p className="t-body-sm text-muted" style={{ margin: 0, fontWeight: 700, letterSpacing: "0.04em" }}>ADMIN · CONTENT AND CONFIG</p>
        <h1 style={{ margin: "2px 0 0" }}>Avatar parts and where they come from</h1>
        <p className="text-muted" style={{ margin: "4px 0 0", maxWidth: "62ch" }}>
          Every part a member can wear, and whether it is free, bought, earned or for supporters. Parts are catalog art only: no uploads, no free text.
        </p>
      </div>

      <div className="adm-tiers">
        {KINDS.map((k) => (
          <div key={k} className="card" style={{ padding: "12px 16px" }}>
            <div style={{ fontWeight: 700 }}>{SOURCE[k].card}</div>
            <div className="t-body-sm text-muted">{SOURCE[k].line}</div>
          </div>
        ))}
      </div>

      <div className="adm-df">
        <div className="stack" style={{ gap: 16, minWidth: 0 }}>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }} role="group" aria-label="Filter by source">
            {[{ key: "all" as const, label: "All" }, ...KINDS.map((k) => ({ key: k, label: SOURCE[k].label }))].map((c) => (
              <button key={c.key} type="button" className={`adm-chip${filter === c.key ? " adm-chip--on" : ""}`} aria-pressed={filter === c.key} onClick={() => setFilter(c.key)}>{c.label}</button>
            ))}
          </div>

          <section className="card stack" style={{ gap: 8 }} aria-labelledby="ap-h">
            <h2 id="ap-h" className="t-body" style={{ margin: 0, fontWeight: 700 }}>Avatar parts · {shown.length} of {ROWS.length} shown</h2>
            <div style={{ overflowX: "auto" }}>
              <table className="adm-table">
                <thead><tr><th scope="col">PART</th><th scope="col">SLOT</th><th scope="col">SOURCE</th><th scope="col">DESKBITS</th><th scope="col">STATUS</th></tr></thead>
                <tbody>
                  {shown.map((r) => (
                    <tr key={rowKey(r)} className={picked === rowKey(r) ? "adm-row--on" : undefined}>
                      <td><button type="button" className="adm-linkbtn" aria-pressed={picked === rowKey(r)} onClick={() => setPicked(rowKey(r))}>{r.name}</button></td>
                      <td>{SLOT_LABEL[r.slot]}</td>
                      <td><span className={r.kind === "free" ? "badge" : "badge badge-neutral"}>{SOURCE[r.kind].label}</span></td>
                      <td>{r.kind === "shop" && r.price !== undefined ? r.price : "—"}</td>
                      <td><span className={r.kind === "free" ? "badge" : "badge badge-neutral"}>{r.kind === "free" ? "Active" : r.kind === "supp" ? "On hold" : "Not available yet"}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="card stack" style={{ gap: 4, background: "var(--color-warning-soft)" }}>
            <h2 className="t-body" style={{ margin: 0, fontWeight: 700 }}>Names are placeholders</h2>
            <p className="t-body-sm" style={{ margin: 0 }}>
              Part names come from the Avatar draft. Counts and the avatar prices are placeholders: those prices have not been rescaled to the 24 Nov Desk Finds ladder yet.
              Nothing grants a bought, earned or supporter part today, so members can only wear Free base parts for now.
            </p>
          </section>
        </div>

        <div className="stack" style={{ gap: 16, minWidth: 0 }}>
          <section className="card stack" style={{ gap: 8 }} aria-labelledby="ap-detail">
            <div className="row-between" style={{ gap: 8 }}>
              <h2 id="ap-detail" className="t-h3" style={{ margin: 0 }}>{it ? it.name : "About this list"}</h2>
              <span className="badge badge-neutral">Read-only</span>
            </div>
            {it ? (
              <dl className="adm-facts">
                <div className="adm-fact"><dt>Slot</dt><dd>{SLOT_LABEL[it.slot]}</dd></div>
                <div className="adm-fact"><dt>Source</dt><dd>{SOURCE[it.kind].label}</dd></div>
                <div className="adm-fact"><dt>Price</dt><dd>{it.kind === "shop" && it.price !== undefined ? `${it.price} deskbits (placeholder)` : "Not for sale"}</dd></div>
                {it.hint && <div className="adm-fact"><dt>How it is got</dt><dd>{it.hint}</dd></div>}
              </dl>
            ) : (
              <p className="t-body-sm" style={{ margin: 0 }}>Pick a part to see where it comes from.</p>
            )}
            <p className="t-body-sm text-muted" style={{ margin: 0 }}>
              Nothing here can be changed yet. The avatar catalog ships with a release, so a part’s name, source, price and status are set in the code, not on this page. Moving it into the database, with a reason and a change history for each edit, is the next step if you want to edit parts here.
            </p>
          </section>

          <section className="card stack" style={{ gap: 8 }} aria-labelledby="ap-rule">
            <div className="row-between" style={{ gap: 8 }}>
              <h2 id="ap-rule" className="t-h3" style={{ margin: 0 }}>Identity rule (proposed)</h2>
              <span className="badge badge-neutral">Needs a yes</span>
            </div>
            <p className="t-body-sm" style={{ margin: 0 }}>
              Skin tones, hair textures, natural hair colours, head coverings, basic glasses and assistive items stay <b>Free base</b>. If an Admin tries to give one of these a price or another source, the page stops them and says why. Styled glasses, hats and backdrops can be sold.
            </p>
            <p className="t-body-sm text-muted" style={{ margin: 0 }}>Needs Rika’s yes. Until then the rule is a proposal and the page does not enforce it.</p>
          </section>
        </div>
      </div>
    </div>
  );
}

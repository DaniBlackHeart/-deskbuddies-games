import type { InBetweenCard } from "../types";
import { SUIT_ART, SUIT_INFO, rankLabel } from "./inBetweenCardArt";

// One In Between card, drawn from the design canvas (BuddyCard): cream face with the rank in two corners and the
// suit's pixel buddy in a tinted circle; a terracotta striped back with a "DB" disc; and an empty "3rd" slot.
// Placeholder art (see inBetweenCardArt.ts). Colours here are the card art's own palette, not theme colours, so the
// cards look the same in light and dark mode like a real card on a table.

export type CardState = "face" | "back" | "slot" | "win" | "lose";

export default function InBetweenCardView({
  card,
  state = "face",
  width = 110,
  note = "3rd",
}: {
  card?: InBetweenCard;
  state?: CardState;
  width?: number;
  /** Text inside an empty slot. */
  note?: string;
}) {
  const w = width;
  const h = Math.round(w * 1.4);
  const ring = state === "win" ? "#55764F" : state === "lose" ? "#B2503A" : "#4A3225";
  const box: React.CSSProperties = {
    width: w,
    height: h,
    borderRadius: Math.round(w * 0.13),
    borderWidth: state === "slot" ? 2 : Math.max(2, Math.round(w * 0.03)),
    borderStyle: "solid",
    borderColor: state === "slot" ? "#C9AE88" : ring,
    background: state === "slot" ? "#F6EAD3" : "#FFFAF0",
    boxShadow: state === "win" ? "0 0 0 4px #DDEBD6" : state === "lose" ? "0 0 0 4px #F8DDD2" : "0 2px 6px rgba(58,42,34,.25)",
    boxSizing: "border-box",
    position: "relative",
    overflow: "hidden",
    flex: "none",
  };

  if (state === "back") {
    const disc = Math.round(w * 0.7);
    return (
      <div role="img" aria-label="Card back" style={box}>
        <div style={{ position: "absolute", inset: 0, background: "repeating-linear-gradient(135deg,#B2503A 0 7px,#9F4C35 7px 14px)" }} />
        <div
          style={{
            position: "absolute", left: "50%", top: "50%", width: disc, height: disc, transform: "translate(-50%,-50%)", borderRadius: "50%",
            background: "#F4E4C4", display: "flex", alignItems: "center", justifyContent: "center",
            fontFamily: "var(--db-font-display)", fontSize: Math.round(w * 0.28), fontWeight: 700, color: "#9F4C35",
          }}
        >
          DB
        </div>
      </div>
    );
  }

  if (state === "slot" || !card) {
    return (
      <div role="img" aria-label="Face-down card" style={box}>
        <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", fontSize: Math.round(w * 0.18), fontWeight: 800, color: "#8A7260", textAlign: "center", padding: 4 }}>
          {note}
        </div>
      </div>
    );
  }

  const info = SUIT_INFO[card.suit];
  const art = SUIT_ART[card.suit];
  // Whole-number scaling keeps the pixel art crisp.
  const avail = Math.round(w * 0.62);
  const scale = Math.max(1, Math.floor(avail / Math.max(art.width, art.height) + 0.35));
  const label = `${rankLabel(card.rank)} of ${info.name}`;
  const corner: React.CSSProperties = { fontSize: Math.round(w * 0.22), fontWeight: 800, lineHeight: 1, color: info.ink };
  const margin = Math.round(w * 0.08);
  const circle = Math.round(w * 0.7);
  return (
    <div role="img" aria-label={label} style={box}>
      <span style={{ position: "absolute", left: margin, top: margin, ...corner }}>{rankLabel(card.rank)}</span>
      <span style={{ position: "absolute", right: margin, bottom: margin, ...corner }}>{rankLabel(card.rank)}</span>
      <div style={{ position: "absolute", left: "50%", top: "50%", width: circle, height: circle, transform: "translate(-50%,-50%)", borderRadius: "50%", background: info.tint, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <svg aria-hidden="true" viewBox={art.viewBox} style={{ width: art.width * scale, height: art.height * scale, shapeRendering: "crispEdges" }}>
          {art.layers.map((l, i) => (
            <path key={i} fill={l.fill} d={l.d} />
          ))}
        </svg>
      </div>
    </div>
  );
}

import { FINDS_ART, KEYBOARD_ART } from "../lib/findsArt";

export default function FindSprite({ itemKey, maxW = 180, maxH = 100 }: { itemKey: string; maxW?: number; maxH?: number }) {
  // The keyboard colourway is one Find in three colours, so the card shows all three, stacked and offset.
  if (itemKey === "keyboard_colourway") {
    const order = ["dusk", "rose", "sage"] as const; // drawn back to front: sage ends up on top
    return (
      <svg aria-hidden="true" width={128} height={92} viewBox="0 0 64 46" shapeRendering="crispEdges" style={{ display: "block", flex: "none" }}>
        {order.map((c, i) => (
          <g key={c} transform={`translate(0 ${(2 - i) * 11})`}>
            {KEYBOARD_ART[c].layers.map(([fill, d], j) => <path key={j} d={d} fill={fill} />)}
          </g>
        ))}
      </svg>
    );
  }
  const a = FINDS_ART[itemKey];
  if (!a) return null;
  const scale = Math.max(1, Math.min(Math.floor(maxW / a.w), Math.floor(maxH / a.h)));
  return (
    <svg
      aria-hidden="true"
      width={a.w * scale}
      height={a.h * scale}
      viewBox={`0 0 ${a.w} ${a.h}`}
      shapeRendering="crispEdges"
      style={{ display: "block", flex: "none" }}
    >
      {a.layers.map(([fill, d], i) => (
        <path key={i} d={d} fill={fill} />
      ))}
    </svg>
  );
}


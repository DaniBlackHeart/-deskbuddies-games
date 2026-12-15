import { GIFT_ART } from "../lib/giftArt";

export default function GiftSprite({ artKey, size = 32 }: { artKey: string; size?: number }) {
  const a = GIFT_ART[artKey];
  if (!a) return null;
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox={`0 0 ${a.w} ${a.h}`} shapeRendering="crispEdges" style={{ display: "block", flex: "none" }}>
      {a.layers.map(([fill, d], i) => (
        <path key={i} d={d} fill={fill} />
      ))}
    </svg>
  );
}

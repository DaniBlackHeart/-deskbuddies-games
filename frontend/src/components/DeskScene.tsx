import { COLS, ROWS, UNIT, deskItem, deskItemName, type Desk, type Placed } from "../lib/deskPlacement";
import { BOARD_ART } from "../lib/deskBoardArt";
import { FINDS_ART, KEYBOARD_ART, type FindsArt } from "../lib/findsArt";
import { wearLayers } from "../lib/wardrobeArt";
import { buddyName } from "../lib/deskCatalog";

// The desk seen from above, drawn from what the member placed on the 24 x 16 grid (canvas board 06b).
// The same drawing is used by My Desk, the builder, profiles and Desk Time. Placeholder art.

export const DESK_W = COLS * UNIT;
export const DESK_H = ROWS * UNIT;

// Each buddy sprite (public/desk/buddy-<id>.png, 32x32) was cut from the old 160x112 desk picture at this
// point, so the hand-fitted wardrobe art still lines up once it is shifted back by the same amount.
const SPRITE_FROM = { x: 115, y: 3 };

const PAD_FILLS: Record<string, Record<string, string>> = {
  terracotta: { "#8FA98A": "#C8694A", "#B7CBB0": "#DE8A68" },
  cream: { "#8FA98A": "#F6EBD9", "#B7CBB0": "#FFF8EC" },
};
const WARM_SHADE: Record<string, string> = { "#F2C766": "#C8694A", "#C8694A": "#9E4A30" };

function Layers({ art, map }: { art: FindsArt; map?: Record<string, string> }) {
  return <>{art.layers.map(([fill, d], i) => <path key={i} d={d} fill={map?.[fill] ?? fill} />)}</>;
}

type Style = Pick<Desk, "pad" | "looks" | "wardrobe">;

/** One item's picture, centred in its footprint, in art pixels with the footprint's top-left at 0,0. */
export function ItemArt({ id, desk, rot = 0, flip = false }: { id: string; desk: Style; rot?: number; flip?: boolean }) {
  const item = deskItem(id);
  if (!item) return null;
  const boxW = item.w * UNIT;
  const boxH = item.h * UNIT;
  const turn = [flip ? `translate(${boxW} 0) scale(-1 1)` : "", rot ? `rotate(${rot * 90} ${boxW / 2} ${boxH / 2})` : ""].join(" ").trim();

  if (item.cat === "Buddies") {
    const buddy = id.slice(6);
    return (
      <g transform={`translate(${(boxW - 32) / 2} ${(boxH - 32) / 2})`}>
        <image href={`/desk/buddy-${buddy}.png`} width="32" height="32" style={{ imageRendering: "pixelated" }} />
        <g transform={`translate(${-SPRITE_FROM.x} ${-SPRITE_FROM.y})`}>
          {wearLayers(buddy, desk.wardrobe[buddy]).map((layers, w) => (
            <g key={w}>{layers.map(([fill, d], i) => <path key={i} d={d} fill={fill} />)}</g>
          ))}
        </g>
      </g>
    );
  }

  let art: FindsArt | undefined = item.art ? BOARD_ART[item.art] ?? FINDS_ART[item.art] : undefined;
  let map: Record<string, string> | undefined;
  if (id.startsWith("keyboard:full") && KEYBOARD_ART[desk.looks.keyboard]) art = KEYBOARD_ART[desk.looks.keyboard];
  if (item.art === "mouse") map = PAD_FILLS[desk.pad];
  if (item.art === "lamp" && desk.looks.lamp_shade) map = WARM_SHADE;

  if (!art) {
    // No picture yet: a labelled block, so it can still be placed and seen.
    return (
      <g transform={turn || undefined}>
        <rect x="1" y="1" width={boxW - 2} height={boxH - 2} rx="3" fill={item.color} stroke="var(--spO,#4A3228)" strokeWidth="1" />
        <text x={boxW / 2} y={boxH / 2 + 2} textAnchor="middle" fontSize="5" fontWeight="700" fill="#3A2A22">
          {deskItemName(id).split(/[ ,]/).slice(0, 2).join(" ")}
        </text>
      </g>
    );
  }
  return (
    <g transform={turn || undefined}>
      <g transform={`translate(${Math.round((boxW - art.w) / 2)} ${Math.round((boxH - art.h) / 2)})`}>
        <Layers art={art} map={map} />
      </g>
    </g>
  );
}

/** Mats first, then everything else from the back of the desk to the front. */
const drawOrder = (placed: Placed[]) =>
  [...placed].sort((a, b) => Number(!!deskItem(b.id)?.under) - Number(!!deskItem(a.id)?.under) || a.y - b.y);

function describe(desk: Desk): string {
  const bits: string[] = [];
  const things = desk.placed.filter((p) => !p.id.startsWith("buddy:")).map((p) => deskItemName(p.id));
  if (things.length > 0) bits.push(`On the desk: ${things.join(", ")}`);
  for (const b of desk.companions) {
    const w = desk.wardrobe[b];
    const worn = [w?.scarf && "a tiny scarf", w?.hat && "a party hat", w?.glasses && "reading glasses", w?.pack && "a tiny backpack"].filter(Boolean);
    if (worn.length > 0) bits.push(`${buddyName(b)} is wearing ${worn.join(" and ")}`);
  }
  return bits.join(". ");
}

type Props = { desk: Desk; alt: string; className?: string };

export default function DeskScene({ desk, alt, className }: Props) {
  const more = describe(desk);
  return (
    <svg
      className={"desk-svg" + (className ? " " + className : "")}
      viewBox={`0 0 ${DESK_W} ${DESK_H}`}
      width={DESK_W * 3}
      height={DESK_H * 3}
      shapeRendering="crispEdges"
      role="img"
      aria-label={more ? `${alt}. ${more}.` : alt}
    >
      <rect width={DESK_W} height={DESK_H} className={"desk-wood desk-wood--" + desk.surface} />
      {desk.looks.edge_trim && FINDS_ART.desk_edge_trim && (
        <svg x="0" y={DESK_H - 7} width={DESK_W} height="7" viewBox={`0 22 ${DESK_W} 7`} overflow="hidden">
          {[0, 80, 160].map((dx) => (
            <g key={dx} transform={`translate(${dx} 0)`}>
              <Layers art={FINDS_ART.desk_edge_trim} />
            </g>
          ))}
        </svg>
      )}
      {drawOrder(desk.placed).map((p) => (
        <g key={p.id} transform={`translate(${p.x * UNIT} ${p.y * UNIT})`}>
          <ItemArt id={p.id} desk={desk} rot={p.rot} flip={p.flip} />
        </g>
      ))}
    </svg>
  );
}

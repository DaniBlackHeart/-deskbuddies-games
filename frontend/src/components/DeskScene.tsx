import { DECOR_POS, SHOW_POS, DECOR_SLOTS, LOOK_ITEMS, LOOK_SLOTS, decorName, type Decor, type Looks, type Wardrobe } from "../lib/deskCatalog";
import { FINDS_ART, KEYBOARD_ART } from "../lib/findsArt";
import { wearLayers } from "../lib/wardrobeArt";

// The desk picture: the pre-drawn scene PNG (160x112) with the member's Desk Finds items drawn on
// top in their decor spots, and what the seated buddy wears. The overlay is a decorative SVG, so the
// alt text names what is on the desk instead. Placeholder art; spots and fittings are proposals.

type Props = {
  src: string;
  alt: string;
  decor?: Decor;
  /** Style swatches applied to the desk (edge trim, lamp shade, keyboard colour, cozy mat). */
  looks?: Looks;
  /** The buddy shown in the picture (the first seated one) and what each buddy wears. */
  buddy?: string;
  wardrobe?: Wardrobe;
  className?: string;
};

export default function DeskScene({ src, alt, decor, looks, buddy, wardrobe, className }: Props) {
  const placed = decor ? DECOR_SLOTS.filter((d) => decor[d] && FINDS_ART[decor[d]]) : [];
  const on = (k: (typeof LOOK_SLOTS)[number]) => !!looks?.[k] && (k === "keyboard" ? !!KEYBOARD_ART[looks.keyboard] : !!FINDS_ART[LOOK_ITEMS[k].key]);
  const lookNames = LOOK_SLOTS.filter(on).map((k) => (k === "keyboard" ? `${looks!.keyboard} keyboard colourway` : LOOK_ITEMS[k].name.toLowerCase()));
  const worn = buddy ? wearLayers(buddy, wardrobe?.[buddy]) : [];
  const showKey = decor?.show && FINDS_ART[decor.show] ? decor.show : "";
  const names = [...placed.map((d) => decorName(decor![d])), ...(showKey ? [decorName(showKey)] : [])];
  const bits: string[] = [];
  if (lookNames.length > 0) bits.push(`Styled with: ${lookNames.join(", ")}`);
  if (names.length > 0) bits.push(`On the desk: ${names.join(", ")}`);
  if (worn.length > 0) {
    const w = wardrobe?.[buddy ?? ""];
    const things = [w?.scarf && "a tiny scarf", w?.hat && "a party hat", w?.glasses && "reading glasses", w?.pack && "a tiny backpack"].filter(Boolean);
    if (things.length > 0) bits.push(`The buddy is wearing ${things.join(" and ")}`);
  }
  const fullAlt = bits.length > 0 ? `${alt}. ${bits.join(". ")}.` : alt;
  return (
    <span className="ds-scene">
      <img src={src} alt={fullAlt} width={160} height={112} className={className} />
      {(placed.length > 0 || !!showKey || worn.length > 0 || lookNames.length > 0) && (
        <svg className="ds-scene__over" viewBox="0 0 160 112" shapeRendering="crispEdges" aria-hidden="true" focusable="false">
          {/* Looks go under the desk items. Placements from the item art notes: mat under the keyboard,
              keyboard colourway over the keyboard, edge trim on the front lip, shade on the lamp. */}
          {on("mat") && (
            <>
              <g transform="translate(38 54)">{FINDS_ART[LOOK_ITEMS.mat.key].layers.map(([fill, path], i) => <path key={i} d={path} fill={fill} />)}</g>
              {/* The mat covers the picture's keyboard, so put the keyboard back on top of it. */}
              {!on("keyboard") && (
                <>
                  <clipPath id="ds-kb-clip"><rect x="50" y="60" width="62" height="24" /></clipPath>
                  <image href={src} width="160" height="112" clipPath="url(#ds-kb-clip)" style={{ imageRendering: "pixelated" }} />
                </>
              )}
            </>
          )}
          {on("keyboard") && (
            <g transform="translate(48 59)">{KEYBOARD_ART[looks!.keyboard].layers.map(([fill, path], i) => <path key={i} d={path} fill={fill} />)}</g>
          )}
          {on("edge_trim") && (
            <svg x="7" y="98" width="143" height="7" viewBox="0 22 143 7" overflow="hidden">
              {[0, 80].map((dx) => (
                <g key={dx} transform={`translate(${dx} 0)`}>
                  {FINDS_ART[LOOK_ITEMS.edge_trim.key].layers.map(([fill, path], i) => <path key={i} d={path} fill={fill} />)}
                </g>
              ))}
            </svg>
          )}
          {on("lamp_shade") && (
            <g transform="translate(22 9)">{FINDS_ART[LOOK_ITEMS.lamp_shade.key].layers.map(([fill, path], i) => <path key={i} d={path} fill={fill} />)}</g>
          )}
          {placed.map((d) => {
            const art = FINDS_ART[decor![d]];
            const { x, y } = DECOR_POS[d];
            return (
              <g key={d} transform={`translate(${x} ${y})`}>
                {art.layers.map(([fill, path], i) => <path key={i} d={path} fill={fill} />)}
              </g>
            );
          })}
          {showKey && (
            <g transform={`translate(${SHOW_POS.x} ${SHOW_POS.y})`}>
              {FINDS_ART[showKey].layers.map(([fill, path], i) => <path key={i} d={path} fill={fill} />)}
            </g>
          )}
          {worn.map((layers, w) => (
            <g key={"w" + w}>{layers.map(([fill, path], i) => <path key={i} d={path} fill={fill} />)}</g>
          ))}
        </svg>
      )}
    </span>
  );
}

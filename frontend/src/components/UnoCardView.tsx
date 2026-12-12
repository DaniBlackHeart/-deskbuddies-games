import type { UnoCard } from "../types";
import BuddySprite from "./BuddySprite";

type UnoCardViewProps = {
  card: UnoCard;
  onClick?: () => void;
  disabled?: boolean;
  size?: "sm" | "md" | "lg";
  faceDown?: boolean;
  /** Hand cards that can't be played are drawn quieter (canvas "UNO play"). */
  dim?: boolean;
};

const VALUE_LABELS: Record<string, string> = {
  skip: "⊘",
  reverse: "⇄",
  draw2: "+2",
  wild: "W",
  wild4: "+4",
};

// Which Buddy sits on which special card (canvas "UNO special cards, drawn with Buddies"). A suggestion: swap an id here
// and nothing else changes. Ids are keys of BUDDY_ROWS in lib/buddyArt.ts.
const UNO_BUDDY: Record<string, string> = {
  skip: "cloudlet",
  reverse: "spoolie",
  draw2: "snackling",
  wild: "patch",
  wild4: "button",
};

/** A single UNO card face. Also used face-down for the draw pile and other players' hands.
 *  The symbol is repeated in two corners and the colors differ in lightness, so color never carries the meaning alone. */
export default function UnoCardView({ card, onClick, disabled, size = "md", faceDown, dim }: UnoCardViewProps) {
  if (faceDown) {
    return (
      <div className={`uno-card uno-card--back uno-card--${size}`} aria-hidden="true">
        <span className="uno-card__db">DB</span>
      </div>
    );
  }

  const label = VALUE_LABELS[card.value] ?? card.value;
  const buddy = UNO_BUDDY[card.value];
  const colorName = card.color === "wild" ? "Wild" : card.color;

  return (
    <button
      type="button"
      className={`uno-card uno-card--${card.color} uno-card--${size} ${onClick ? "uno-card--playable" : ""}${dim ? " uno-card--dim" : ""}`}
      onClick={onClick}
      disabled={!onClick || disabled}
      aria-label={`${colorName} ${label}`}
    >
      <span className="uno-card__corner uno-card__corner--tl" aria-hidden="true">{label}</span>
      <span className="uno-card__oval" aria-hidden="true">
        {buddy ? (
          <>
            <span className="uno-card__sprite"><BuddySprite id={buddy} found size={64} /></span>
            <span className="uno-card__value uno-card__value--small">{label}</span>
          </>
        ) : (
          <span className="uno-card__value">{label}</span>
        )}
      </span>
      <span className="uno-card__corner uno-card__corner--br" aria-hidden="true">{label}</span>
    </button>
  );
}

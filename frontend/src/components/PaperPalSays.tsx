import { Link } from "react-router-dom";
import BuddySprite from "./BuddySprite";
import { buddyName } from "../lib/deskCatalog";

// "Paper Pal says" (Debbie Home design): a short companion line under the greeting, with quick
// links to the Buddy Collection and My Desk. Flavour only: it never carries a reward or a nag.
// The line changes by the Manila day (not on every visit) and by what the member is doing.
// With no companion yet, the card is replaced by the plain "your first buddy is earned" line.

const POOL = {
  general: [
    "Water first, then whatever you were going to do. I'll hold your seat.",
    "Small things count today. Even a five-minute block.",
    "Your desk looks good. Just saying.",
    "Stretch break? Your shoulders have opinions.",
    "Is there a window nearby? Look out of it for ten seconds.",
    "No need to catch up on anything. Start where you are.",
    "Quiet days are good days too.",
    "One thing at a time. I'll be right here.",
    "A fresh Brain Break is waiting whenever you want one.",
    "Paper is patient. So am I.",
    "You don't have to earn a rest. Take one anyway.",
    "Pick one thing. The rest can wait its turn.",
  ],
  back: [
    "Your seat's still warm. Okay, lukewarm. Welcome back.",
    "Nothing here went anywhere. Take your time.",
    "Good to see you. No catching up needed.",
  ],
  focus: ["Shh. I'm guarding the desk. Keep going.", "You're doing the thing. I'll be quiet.", "Focus mode: I'm now a decorative object."],
  here: ["Checked in. That's the hardest part, honestly.", "You're here. That's already something.", "Seat claimed. Now do whatever feels right."],
};

export type CompanionMood = keyof typeof POOL;

function companionLine(mood: CompanionMood): string {
  const day = Math.floor((Date.now() + 8 * 3_600_000) / 86_400_000); // Manila day
  const list = POOL[mood];
  return list[day % list.length];
}

export default function PaperPalSays({ companion, mood }: { companion: string | undefined; mood: CompanionMood }) {
  if (!companion) {
    return (
      <p className="t-body-sm text-muted" style={{ margin: 0, maxWidth: 680 }}>
        Your companion spot is waiting. Your first buddy is earned, not handed out. To unlock it, come back on a second day, check in with “i'm here!”, then do a Focus Block or try the daily puzzle.
      </p>
    );
  }
  const name = buddyName(companion);
  return (
    <div className="db-pal">
      <div className="db-pal__say">
        <BuddySprite id={companion} found size={40} />
        <div>
          <span className="t-caption text-muted" style={{ display: "block" }}>
            {name} says
          </span>
          <span className="t-body-sm" style={{ display: "block", fontWeight: 600 }}>
            “{companionLine(mood)}”
          </span>
        </div>
      </div>
      <div className="db-pal__links">
        <Link to="/buddy-collection" className="btn btn-secondary">
          Buddy Collection
        </Link>
        <Link to="/my-desk" className="btn btn-secondary">
          My Desk
        </Link>
      </div>
    </div>
  );
}

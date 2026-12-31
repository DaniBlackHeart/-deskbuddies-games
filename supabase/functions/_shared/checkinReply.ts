// Plain-words replies for the Discord check-in button. Pure functions, easy to test.
// Every reply is private (ephemeral): only the person who pressed the button sees it.

export type ClaimOutcome =
  | { kind: "not_linked" }
  | { kind: "resting" }
  | { kind: "error" }
  | {
      kind: "checked_in";
      newly: boolean;
      streak: number;
      xp: number;
      deskbits: number;
    };

const day = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

export function checkinReplyText(o: ClaimOutcome): string {
  switch (o.kind) {
    case "not_linked":
      return "I can't find your DeskBuddies account yet. Log in to the site once with Discord, then press the button again.";
    case "resting":
      return "Check-in from Discord is resting right now. You can still check in on the site.";
    case "error":
      return "Something went wrong on my side. Please try the button again in a moment, or check in on the site.";
    case "checked_in": {
      if (!o.newly) return `You already checked in today. See you tomorrow! Your streak is ${day(o.streak)}.`;
      const reward = o.xp > 0 || o.deskbits > 0
        ? ` You earned ${[o.xp > 0 ? `${o.xp} XP` : "", o.deskbits > 0 ? `${o.deskbits} deskbits` : ""].filter(Boolean).join(" and ")}.`
        : "";
      return `You're checked in for today.${reward} Your streak is ${day(o.streak)}.`;
    }
  }
}

/** The message Debbie posts with the button. */
export function panelMessage(publicReplies = false) {
  return {
    embeds: [{
      title: "Pull up a chair",
      description: publicReplies
        ? "Press the button once a day to check in. I will post your check-in here."
        : "Press the button once a day to check in. Only you will see my reply.",
      color: 0xc8745a,
      footer: { text: "Debbie · Daily check-in" },
    }],
    components: [{
      type: 1,
      components: [{ type: 2, style: 3, label: "Check in for today", emoji: { name: "☀️" }, custom_id: "debbie_checkin" }],
    }],
  };
}

/** The one public line posted in the channel for a first check-in of the day. Name is plain text (see plainName), never a ping. */
export function publicCheckinText(name: string, o: { streak: number; xp: number; deskbits: number }): string {
  const rewards = [o.xp > 0 ? `+${o.xp} XP` : "", o.deskbits > 0 ? `+${o.deskbits} deskbits` : ""].filter(Boolean).join(", ");
  return `☀️ **${name}** checked in.${rewards ? ` ${rewards}.` : ""} Streak: ${day(o.streak)}.`;
}

// Plain-words text for the weekly recap post (Stage 3). Pure functions: no network, no database, easy to test.
// Rules: only member-visible facts; names are plain text (the sender also sets allowed_mentions to none, so nobody is pinged);
// no zeros for things that did not happen; no shame wording; a quiet week still gets a short, warm post.

export type RecapPayload = {
  week_start: string;
  week_end: string;
  focus: { blocks: number; people: number };
  checkins: { people: number };
  posts: { total: number; people: number };
  quests: { total: number; people: number; names: string[] };
  wins: { full_week_people: number; top_goals: { key: string; name: string; done: number }[] };
  next_goals: string[];
};

const MAX_NAMES = 10;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** A member name as safe plain text: no mentions, no markdown, no line breaks. */
export function plainName(name: string): string {
  return String(name)
    .replace(/[\r\n]+/g, " ")
    .replace(/@/g, "＠")
    .replace(/[\\*_~`|>#\[\]()]/g, (c) => `\\${c}`)
    .trim()
    .slice(0, 40);
}

function nameList(names: string[]): string {
  const shown = names.slice(0, MAX_NAMES).map(plainName).filter(Boolean);
  const more = names.length - shown.length;
  if (shown.length === 0) return "";
  const body = shown.length === 1 ? shown[0] : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
  return more > 0 ? `${shown.join(", ")} and ${more} more` : body;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function dayLabel(iso: string): string {
  const [, m, d] = iso.split("-").map(Number);
  return `${MONTHS[m - 1]} ${d}`;
}

export function isQuietWeek(p: RecapPayload): boolean {
  return p.focus.blocks === 0 && p.checkins.people === 0 && p.posts.total === 0 && p.quests.total === 0 && p.wins.full_week_people === 0;
}

export function recapEmbed(p: RecapPayload, dry: boolean) {
  const range = `${dayLabel(p.week_start)} to ${dayLabel(p.week_end)}`;
  const lines: string[] = [];

  if (isQuietWeek(p)) {
    lines.push("It was a quiet week, and that is okay. Rest counts too.");
  } else {
    lines.push("Here is what we did together last week.");
    if (p.focus.blocks > 0) {
      lines.push(`⏳ **${plural(p.focus.blocks, "Focus Block", "Focus Blocks")}** finished by ${plural(p.focus.people, "person", "people")}.`);
    }
    if (p.checkins.people > 0) lines.push(`☀️ **${plural(p.checkins.people, "person", "people")}** checked in.`);
    if (p.posts.total > 0) lines.push(`💬 **${plural(p.posts.total, "post", "posts")}** shared in the Common Room.`);
    if (p.quests.total > 0) {
      const who = nameList(p.quests.names);
      lines.push(`🧭 **${plural(p.quests.total, "side quest", "side quests")}** finished${who ? `: ${who}` : ""}.`);
    }
    if (p.wins.full_week_people > 0) {
      lines.push(`🌟 **${plural(p.wins.full_week_people, "person", "people")}** finished a full week of Weekly Wins.`);
    }
    const top = p.wins.top_goals.slice(0, 3);
    if (top.length > 0) {
      lines.push(`Most finished goals: ${top.map((g) => `${plainName(g.name)} (${g.done})`).join(", ")}.`);
    }
  }

  if (p.next_goals.length > 0) {
    lines.push("", "**This week's goals**", ...p.next_goals.slice(0, 8).map((g) => `• ${String(g).replace(/[\r\n]+/g, " ").slice(0, 120)}`));
  }

  return {
    title: dry ? `Last week in DeskBuddies (dry run)` : `Last week in DeskBuddies`,
    description: lines.join("\n").slice(0, 3500),
    color: 0xc8745a,
    footer: { text: dry ? `Debbie · Dry run, not posted to the community · ${range}` : `Debbie · Weekly recap · ${range}` },
  };
}

export function alertText(codes: string[]): string {
  const hasNotFound = codes.includes("http_404");
  const hasForbidden = codes.includes("http_403");
  const hint = hasNotFound
    ? "The channel id may be wrong."
    : hasForbidden
    ? "Check that Debbie can View Channel, Send Messages and Embed Links there."
    : "Check the channel settings and Debbie's permission.";
  return `Weekly recap could not be sent after 5 tries (${codes.join(", ")}). ${hint} The snapshot is saved and can be sent again.`;
}

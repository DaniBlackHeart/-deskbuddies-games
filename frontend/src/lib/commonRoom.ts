import type { PixelIconName } from "../components/PixelIcon";

// Common Room kinds, reactions and feed types. Follows the "Debbie Common Room" board and the
// Common Room decisions of 21 Nov 2026. The kind names and channel names below are PLACEHOLDERS
// (final labels are not chosen). Posts, reactions and access come from the server.

export type KindKey = "pets" | "made" | "eats" | "thought" | "meme" | "outside" | "win" | "other";
export type ReactionKey = "cheer" | "metoo" | "cozy" | "proud";

export type Kind = {
  key: KindKey;
  label: string;
  icon: PixelIconName;
  // Discord destination as Rika set it (3 Dec 2026). "Outside" and "Anything else" share general chat,
  // tagged with their kind. The server's channel_label is what members actually see.
  channel: string;
  // True when posting needs a level-gated channel. The real check is server-side
  // later; here it only lets the composer show a locked kind.
  gated: boolean;
};

export const KINDS: Kind[] = [
  { key: "pets", label: "Pets", icon: "kind-pets", channel: "#pet-buddies", gated: false },
  { key: "made", label: "Made it", icon: "kind-made", channel: "#made-it", gated: false },
  { key: "eats", label: "Eats", icon: "kind-eats", channel: "#foodies", gated: false },
  { key: "thought", label: "A thought", icon: "kind-thought", channel: "#life-wisdom", gated: false },
  { key: "meme", label: "Meme", icon: "kind-meme", channel: "#meme-corner", gated: true },
  { key: "outside", label: "Outside", icon: "kind-outside", channel: "#general-chat", gated: false },
  { key: "win", label: "Small win", icon: "kind-win", channel: "#small-wins", gated: false },
  { key: "other", label: "Anything else", icon: "kind-other", channel: "#general-chat", gated: false },
];

export const KIND_BY_KEY: Record<KindKey, Kind> = Object.fromEntries(KINDS.map((k) => [k.key, k])) as Record<KindKey, Kind>;

// Reaction set (Reaction Icons v1.3). Reactions earn nothing.
export const REACTIONS: { key: ReactionKey; label: string; icon: PixelIconName }[] = [
  { key: "cheer", label: "Cheer", icon: "react-cheer" },
  { key: "metoo", label: "Me too", icon: "react-metoo" },
  { key: "cozy", label: "Cozy", icon: "react-cozy" },
  { key: "proud", label: "Proud of you", icon: "react-proud" },
];

// What the common-room Edge Function sends (see supabase/functions/common-room/index.ts).
export type ServerKind = { key: KindKey; label: string; channel_label: string; allowed: boolean; discord_ready: boolean };
export type FeedPost = {
  id: string;
  kind: KindKey;
  text: string;
  created_at: string;
  author: { name: string; avatar_url: string | null };
  is_mine: boolean;
  counts: Record<ReactionKey, number>;
  mine: ReactionKey[];
  discord: { on_discord: boolean; channel_label: string | null; url: string | null };
  photo: { url: string; alt: string | null } | null;   // signed link, good for about 2 hours
};
export type Feed = {
  kinds: ServerKind[];
  posts: FeedPost[];
  next_before: string | null;
  posts_today: number;
  daily_limit: number | null;   // null = no limit
  feed_days: number;
  is_staff: boolean;
};

export const MAX_POST_LENGTH = 500;

// The static KINDS above give each kind its icon and a fallback label. The live labels, channel names and
// level access come from the server (one source of truth: the common_room_kinds table).

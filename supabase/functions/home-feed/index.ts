// home-feed
// Home's "Around Debbie" feed (Debbie Home design, board 01): little wins from fellow members.
//   { action: "list", kind?: "all"|"focus"|"games"|"wins", page?: number }
//        -> { total, page_size, rows: [{ key, kind, who, avatar_url, user_id, text, at, mine, counts, mine_reactions }] }
//   { action: "react", key, reaction: "cheer"|"metoo"|"cozy"|"proud", on: boolean } -> { status }
// Members only (requireMember). The lines are derived in the database (migration 0131) from
// finished Focus Blocks, games played and Keepsakes earned. The text built here is generic: a length
// of time, a game name, a Keepsake name. No goal, activity, amount or journal ever goes out.

import { jsonResponse, handleOptions, getAdminClient, requireMember } from "../_shared/utils.ts";

const PAGE_SIZE = 10;
const KINDS = ["all", "focus", "games", "wins"];
const REACTIONS = ["cheer", "metoo", "cozy", "proud"];

const GAME_NAMES: Record<string, string> = {
  trivia: "Trivia Night",
  feud: "Family Feud",
  uno: "UNO",
  impostor: "Impostor WHO?",
  wheel: "Wheel of Fortune",
  rebus: "Type What You See",
  in_between: "In Between",
  bomb_party: "Bomb Party",
};
const TIERS: Record<string, string> = { bronze: "bronze", silver: "silver", gold: "gold" };

function lengthText(min: number): string {
  if (min >= 60 && min % 60 === 0) return `${min / 60} hr`;
  if (min > 60) return `${Math.floor(min / 60)} hr ${min % 60} min`;
  return `${min} min`;
}

const BRAIN_BREAKS: Record<string, string> = {
  five_tiles: "Five Tiles",
  minute_quiz: "Minute Quiz",
  letter_shuffle: "Letter Shuffle",
  number_nook: "Number Nook",
  word_hunt: "Word Hunt",
};

function lineText(kind: string, d: Record<string, unknown>): string {
  if (kind === "focus") return `finished a ${lengthText(Number(d.minutes) || 0)} Focus Block.`;
  if (kind === "games" && d.bb === "all") return "finished all 5 Brain Breaks today.";
  if (kind === "games" && typeof d.bb === "string") {
    const name = BRAIN_BREAKS[d.bb] ?? "Brain Break";
    if (d.bb === "five_tiles" && d.solved === true) {
      const n = Number(d.tries) || 0;
      return n > 0 ? `solved today's Five Tiles in ${n} ${n === 1 ? "try" : "tries"}.` : "solved today's Five Tiles.";
    }
    return `finished the daily ${name}.`;
  }
  if (kind === "games") return `played a round of ${GAME_NAMES[String(d.game)] ?? "a game"}.`;
  const tier = TIERS[String(d.tier)] ?? "";
  return `earned the ${tier ? tier + " " : ""}${String(d.card ?? "a")} Keepsake.`;
}

Deno.serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  const auth = await requireMember(req);
  if ("error" in auth) return auth.error;
  const { user } = auth;

  try {
    const body = await req.json().catch(() => ({}));
    const admin = getAdminClient();

    if (body?.action === "list") {
      const kind = KINDS.includes(body.kind) ? (body.kind as string) : "all";
      const page = Number.isInteger(body.page) && body.page >= 0 && body.page < 50 ? (body.page as number) : 0;
      const { data, error } = await admin.rpc("home_feed_page", {
        p_viewer: user.id,
        p_kind: kind,
        p_limit: PAGE_SIZE,
        p_offset: page * PAGE_SIZE,
      });
      if (error) throw error;
      const rows = ((data?.rows ?? []) as Record<string, unknown>[]).map((r) => ({
        key: r.event_key as string,
        kind: r.kind as string,
        user_id: r.user_id as string,
        who: r.username as string,
        avatar_url: (r.avatar_url as string | null) ?? null,
        text: lineText(r.kind as string, (r.detail ?? {}) as Record<string, unknown>),
        at: r.happened_at as string,
        mine: !!r.mine,
        counts: (r.counts ?? {}) as Record<string, number>,
        mine_reactions: ((r.mine_reactions ?? []) as string[]).filter((x) => REACTIONS.includes(x)),
      }));
      return jsonResponse({ total: Number(data?.total ?? 0), page_size: PAGE_SIZE, rows });
    }

    if (body?.action === "react") {
      const key = typeof body.key === "string" ? body.key.slice(0, 120) : "";
      if (!key || !REACTIONS.includes(body.reaction) || typeof body.on !== "boolean") {
        return jsonResponse({ error: "bad request" }, 400);
      }
      const { data, error } = await admin.rpc("home_feed_react", {
        p_viewer: user.id,
        p_event_key: key,
        p_reaction: body.reaction,
        p_on: body.on,
      });
      if (error) throw error;
      return jsonResponse({ status: data as string });
    }

    return jsonResponse({ error: "unknown action" }, 400);
  } catch {
    console.error("home-feed failed");
    return jsonResponse({ error: "Something went wrong." }, 500);
  }
});

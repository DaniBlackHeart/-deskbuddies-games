// buddy-boards
// Buddy Boards (Debbie Buddy Boards design, 26-27 Nov 2026). First version: the Overall board only.
//   { action: "overall", period: "this" | "last" | "all" }   ("all" = Buddy XP since the start; Overall only, 0102)
//     -> { period, month_start, hidden, rows: [{ rank, name, avatar_url, value, is_you }], you: { rank, value } | null }
// Members only (requireMember). The ranking is done in the database (buddy_board_overall), from the
// reward ledger, in Philippine time. The answer carries ONLY member-visible fields: a name, a Discord
// avatar, a Buddy XP total, a rank and a "you" flag. No user ids, balances or history. Members who
// turned off "Show me on Buddy Boards" are left out and everyone below them moves up.
//   { action: "boards", tab: "games" | "brain" | "habits" | "community", period: "this" | "last" | "all" }   (all: no streaks board)
//     tab "brain" also takes period "days" (days solved this month, 0117), "week" (days solved last week) and
//     "days_last" (days solved last month) (0137). The page's Showing dropdown uses week, days_last and all; "this" is Today.
//     -> { boards: [{ board, month_start, hidden, rows: [{ rank, name, avatar_url, value, value2, is_you }], you, tag }] }
//   { action: "overview", period: "this" | "last" | "all" }
//     -> { month_start, hidden, places: [{ board, rank }], stats: { focus_blocks, check_ins, quests, stickies, events } }
//   Boards live in 0067 (buddy_board_one / buddy_boards_overview), same rules as Overall.
//   0095 adds: tab "games" (six game boards, season points), board games_played, and two read-only actions:
//   { action: "podium" } -> { month_start, hidden, boards: [{ board, rows: [{ rank, name, avatar_url, value, value2, is_you }] }] }
//     = last month's places 1 to 3 on every monthly board (computed live, ties share a place).
//   { action: "daily_podium" } -> { day, hidden, boards: [{ board, rows }] }: yesterday's places 1 to 3 on the five Brain Break boards (0136).
//   { action: "records" } -> the caller's own all-time bests (longest check-in streak, Focus Blocks, games played/won,
//     Brain Break bests). Only ever about the signed-in member.
//   { action: "daily_players", board: "five_tiles" | "minute_quiz" | "letter_shuffle" | "number_nook" | "word_hunt" }
//     -> { board, hidden, tag, played, solved, rows: [{ rank, name, avatar_url, value, value2, is_you }],
//          not_solved: [{ name, avatar_url, why, is_you }], you: { state: "not_played"|"in_progress"|"solved"|"not_solved", rank } }
//   The "Today's players" panel on each daily game's own page (0077, canvas "Daily games pages"). Everyone who finished today,
//   ranked solvers first, then "played, not solved (not ranked)". Visible before starting; it never carries an answer or a board.
//   Recognition only. Hidden members (Show me on Buddy Boards off) are left out of both lists and the counts.
//   Five Tiles also returns tiles: { open, items: [{ rank, name, marks }] } (0127): each ranked player's colour marks (c/p/a), no letters,
//   and only when the caller has finished today's game (open: false and no items before that).
// This function pays nothing. Placing rewards are not built (they still need Rika's yes).

import { jsonResponse, handleOptions, getAdminClient, requireMember } from "../_shared/utils.ts";

const TABS: Record<string, string[]> = {
  brain: ["five_tiles", "minute_quiz", "letter_shuffle", "number_nook", "word_hunt"],
  habits: ["focus_days", "streaks", "games_played", "quests"],
  community: ["stickies_left", "feed_days", "reacts_given", "events_joined", "stamps", "buddies"],
  games: ["game_uno", "game_feud", "game_trivia", "game_impostor", "game_wheel", "game_rebus", "game_in_between", "game_bomb_party"],
};

Deno.serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  const auth = await requireMember(req);
  if ("error" in auth) return auth.error;
  const { user } = auth;

  try {
    const body = await req.json().catch(() => ({}));
    if (body?.action === "daily_players") {
      if (!TABS.brain.includes(String(body.board))) return jsonResponse({ error: "bad board" }, 400);
      const admin = getAdminClient();
      const isTiles = String(body.board) === "five_tiles";
      const [players, extras, tiles] = await Promise.all([
        admin.rpc("buddy_board_daily_players", { p_user_id: user.id, p_board: String(body.board) }),
        admin.rpc("buddy_board_daily_extras", { p_user_id: user.id, p_board: String(body.board) }),
        isTiles ? admin.rpc("buddy_board_five_tiles_marks", { p_user_id: user.id }) : Promise.resolve({ data: null, error: null }),
      ]);
      if (players.error) throw players.error;
      if (extras.error) throw extras.error;
      if (tiles.error) throw tiles.error;
      // extras (0079): { yesterday_word, started_ms, elapsed_ms } for Five Tiles only, empty for the others.
      // tiles (0127, Five Tiles only): { open, items: [{ rank, name, marks: ["cpaac", ...] }] }. Colours only, and only once the caller has finished.
      return jsonResponse({ ...players.data, extras: extras.data ?? {}, ...(isTiles ? { tiles: tiles.data } : {}) });
    }
    if (body?.action === "podium" || body?.action === "records" || body?.action === "daily_podium") {
      const admin = getAdminClient();
      const fn = body.action === "podium" ? "buddy_board_podium" : body.action === "records" ? "buddy_board_records" : "buddy_board_daily_podium";
      const { data, error } = await admin.rpc(fn, { p_user_id: user.id });
      if (error) throw error;
      return jsonResponse(data);
    }
    // "all" = lifetime. Overall, the tab boards and "your places" have it (0102, 0103); the podium and daily
    // players panels never take a period. Daily streaks have no all-time view (current run only, by design).
    // "days" (0117) is the Brain Breaks tab's own "This month": days solved. Only the brain tab's boards take it.
    const period = body.period === "last" ? "last" : body.period === "this" ? "this" : body.period === "all" ? "all" : body.period === "days" ? "days" : body.period === "week" ? "week" : body.period === "days_last" ? "days_last" : null;
    if (!period) return jsonResponse({ error: "bad period" }, 400);
    if ((period === "days" || period === "week" || period === "days_last") && !(body?.action === "boards" && body.tab === "brain")) return jsonResponse({ error: "bad period" }, 400);
    const admin = getAdminClient();

    if (body?.action === "boards") {
      const tabList = TABS[String(body.tab)];
      if (!tabList) return jsonResponse({ error: "bad tab" }, 400);
      const list = period === "all" ? tabList.filter((b) => b !== "streaks") : tabList;
      const results = await Promise.all(
        list.map((b) => admin.rpc("buddy_board_one", { p_user_id: user.id, p_board: b, p_period: period })),
      );
      const failed = results.find((r) => r.error);
      if (failed?.error) throw failed.error;
      return jsonResponse({ boards: results.map((r) => r.data) });
    }
    if (body?.action === "overview") {
      const { data, error } = await admin.rpc("buddy_boards_overview", { p_user_id: user.id, p_period: period });
      if (error) throw error;
      return jsonResponse(data);
    }
    if (body?.action !== "overall") return jsonResponse({ error: "unknown action" }, 400);

    const { data, error } = await admin.rpc("buddy_board_overall", { p_user_id: user.id, p_period: period });
    if (error) throw error;
    return jsonResponse(data);
  } catch {
    console.error("buddy-boards failed");
    return jsonResponse({ error: "Something went wrong." }, 500);
  }
});

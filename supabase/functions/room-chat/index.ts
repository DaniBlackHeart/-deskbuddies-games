// room-chat
// Room chat for the party games' lobbies and play screens (Trivia Night, UNO, Family Feud and the other party games). One chat per game room,
// shared by players and spectators. Spectator messages carry a "watching" tag.
//
//   { game: "trivia" | "uno", session_id, body }  -> { ok: true } | { error }
//
// The server decides everything: the browser never says who it is, whether it is a player, or whether chat is open.
//   - Players (a seat that hasn't been abandoned) and spectators (any verified member) may speak while the room is open.
//   - Trivia: chat is LOCKED while a question timer runs (status "live"). It opens again for the reveal.
//     UNO and Family Feud keep their chat open for the whole game (Feud's steal huddle is a separate team-only chat).
//   - Nobody can speak once the game has ended and its 2-minute grace has passed.
//   - One message per 1.5 seconds per member, 200 characters, and the room keeps the last 50 messages.
// Messages are read by members straight from room_messages (row-level security) and pushed live by broadcast.
// They are deleted when the room clears (see finalizeRoom in trivia-play and uno-play, and room_messages_sweep in the database).

import { jsonResponse, handleOptions, getAdminClient, requireMember } from "../_shared/utils.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_LEN = 200;
const ROOM_CAP = 50;
const MIN_GAP_MS = 1_500;
const GRACE_MS = 2 * 60_000;

// What each game's room is made of. `lockedWhile` lists the session statuses in which talking would be unfair:
// Trivia and Type What You See while a timer runs, Impostor WHO? while clues and votes are going (chat could give the word away).
const GAMES: Record<string, { sessions: string; seats: string; lockedWhile: string[]; lockedPhases?: string[] }> = {
  trivia: { sessions: "trivia_sessions", seats: "session_participants", lockedWhile: ["live"] },
  uno: { sessions: "uno_sessions", seats: "uno_participants", lockedWhile: [] },
  feud: { sessions: "feud_sessions", seats: "feud_participants", lockedWhile: [] },
  impostor: { sessions: "impostor_sessions", seats: "impostor_participants", lockedWhile: ["clue_giving", "voting"] },
  wheel: { sessions: "wheel_sessions", seats: "wheel_participants", lockedWhile: [] },
  // Answers are typed, so chat stays closed while a puzzle or Sprint turn is being answered.
  rebus: { sessions: "rebus_sessions", seats: "rebus_participants", lockedWhile: ["live", "sprint_p1", "sprint_p2", "final_live"] },
  // In Between: chat is closed while players are choosing Deal or Fold, so nobody can talk about their cards. It opens at each reveal.
  in_between: { sessions: "in_between_sessions", seats: "in_between_participants", lockedWhile: [], lockedPhases: ["deciding", "calling"] },
  // Bomb Party: chat stays open all game (the words played are public anyway). Provisional: closing it while a bomb is in play is a one-line change, lockedPhases: ["turn"].
  bomb_party: { sessions: "bomb_party_sessions", seats: "bomb_party_participants", lockedWhile: [] },
};

Deno.serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  const auth = await requireMember(req);
  if ("error" in auth) return auth.error;
  const { user, profile } = auth;

  try {
    const body = await req.json().catch(() => ({}));
    const game = typeof body.game === "string" ? body.game : "";
    const sessionId = typeof body.session_id === "string" ? body.session_id : "";
    const text = typeof body.body === "string" ? body.body.replace(/\s+/g, " ").trim() : "";
    const cfg = Object.hasOwn(GAMES, game) ? GAMES[game] : undefined;
    if (!cfg || !UUID.test(sessionId)) return jsonResponse({ error: "bad request" }, 400);
    if (text.length < 1) return jsonResponse({ error: "Write something first." }, 400);
    if (text.length > MAX_LEN) return jsonResponse({ error: `Keep it to ${MAX_LEN} characters.` }, 400);

    const admin = getAdminClient();
    const { data: session } = await admin.from(cfg.sessions).select(cfg.lockedPhases ? "id, status, ended_at, server_run, phase" : "id, status, ended_at, server_run").eq("id", sessionId).maybeSingle();
    if (!session || !session.server_run) return jsonResponse({ error: "This room isn't open." }, 404);
    if (session.status === "ended" && (!session.ended_at || Date.now() - Date.parse(session.ended_at) > GRACE_MS)) {
      return jsonResponse({ error: "This room has closed." }, 409);
    }
    if (cfg.lockedPhases && session.status === "live" && cfg.lockedPhases.includes((session as { phase?: string }).phase ?? "")) {
      return jsonResponse({ error: "Chat is paused while everyone chooses Deal or Fold, so nobody gives their cards away. It opens again at the reveal.", locked: true }, 409);
    }
    if (cfg.lockedWhile.includes(session.status)) {
      return jsonResponse({ error: cfg.lockedWhile.includes("voting") ? "Chat is paused while the game is on, so nobody gives the word away. It opens when the game ends." : "Chat is paused while the timer runs. It opens again between rounds.", locked: true }, 409);
    }

    const { data: seat } = await admin
      .from(cfg.seats)
      .select("abandoned_at")
      .eq("session_id", sessionId)
      .eq("user_id", user.id)
      .maybeSingle();
    const asWatcher = !seat || !!seat.abandoned_at;

    // Slow down: one message every 1.5 seconds.
    const { data: last } = await admin
      .from("room_messages")
      .select("created_at")
      .eq("game", game)
      .eq("session_id", sessionId)
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (last && Date.now() - Date.parse(last.created_at) < MIN_GAP_MS) {
      return jsonResponse({ error: "Easy there. One message at a time." }, 429);
    }

    const { data: msg, error } = await admin
      .from("room_messages")
      .insert({ game, session_id: sessionId, user_id: user.id, body: text, as_watcher: asWatcher })
      .select("id, user_id, body, as_watcher, created_at")
      .single();
    if (error || !msg) return jsonResponse({ error: "Couldn't send that. Please try again." }, 500);

    // Keep the room to the latest 50 messages.
    const { data: old } = await admin
      .from("room_messages")
      .select("id")
      .eq("game", game)
      .eq("session_id", sessionId)
      .order("created_at", { ascending: false })
      .range(ROOM_CAP, ROOM_CAP + 50);
    if (old && old.length > 0) await admin.from("room_messages").delete().in("id", old.map((m: any) => m.id));

    const channel = admin.channel(`room-chat-${game}-${sessionId}`);
    await channel.send({
      type: "broadcast",
      event: "message",
      payload: { ...msg, username: profile.username },
    });
    admin.removeChannel(channel);
    return jsonResponse({ ok: true });
  } catch {
    console.error("room-chat failed");
    return jsonResponse({ error: "Something went wrong. Please try again." }, 500);
  }
});

// bomb-party-play
// Members call this for every player-side action in Bomb Party: starting a lobby, joining, tagging ready, the table
// pot, submitting a word, leaving, and the "advance" nudge that keeps the server-run clock moving. Nobody hosts.
//
// The rules (Debbie_Bomb_Party_Mechanics_Draft_v0; every number is provisional config in _shared/bombParty.ts, not
// approved policy):
//   - 2 to 8 players, seated in join order. A bomb with a 2 or 3 letter prompt is passed around the table. The holder
//     types a real word that contains the prompt as an unbroken run of letters, at least 3 letters, once per game.
//   - Every turn gets the same full timer (TURN_MS); passing the bomb restarts it. If it runs out on the holder
//     they lose a life, there is a 3-second pause, then a new bomb with a new prompt starts at the next living player.
//   - A wrong word costs nothing and the timer keeps running. Everyone starts with 2 lives (3 at most). Using every
//     letter on the checklist wins a life back. The last player with lives left wins.
//   - Blowing up on 3 of your own turns in a row without an accepted word counts as leaving.
//
// Secrecy and honesty: the browser only ever sends a word (or "advance"). The dictionary, the prompt table, the fuse
// length and every verdict live here, behind the service-role client. The word list has no policies, so a browser
// cannot read it. The fuse deadline is stored on the session row and shown to everyone, so nothing is hidden about
// time, and the server alone decides when a bomb explodes (1 second of network allowance after the deadline).
//
// Room kit: the table pot (set_pot, buy-ins held on Ready), play_again, and the hall-of-fame record, built the same
// way as UNO and In Between. The pot only ever pays deskbits, never XP.
//
// Concurrency: the pacer in every browser calls "advance"; every state change (a word passing the bomb, an
// explosion, the next bomb) is a compare-and-set on the session row keyed by turn_no / bomb_no, so the first caller
// does the work and a late or duplicate call changes nothing. A word that races the explosion either lands first
// (and the explosion's claim then fails) or loses (and is told "too late"), never both.

import {
  jsonResponse,
  handleOptions,
  getAdminClient,
  requireMember,
  claimSessionLock,
  releaseSessionLock,
  forceReleaseSessionLock,
  claimMemberSlot,
  releaseMemberSlot,
} from "../_shared/utils.ts";
import { payGameRewards } from "../_shared/gameRewards.ts";
import {
  POT_LADDER,
  POT_MIN_PLAYERS,
  TOP3_MIN_PLAYERS,
  holdStake,
  releaseStake,
  refundAll,
  forfeitStake,
  settleOrRefund,
  type PotPayout,
} from "../_shared/roomPot.ts";
import { checkRemove } from "../_shared/removePlayer.ts";
import {
  MIN_PLAYERS,
  MAX_PLAYERS,
  START_LIVES,
  COUNTDOWN_MS,
  BOOM_PAUSE_MS,
  DEADLINE_GRACE_MS,
  MAX_MISSED_BOMBS,
  SUBMIT_GAP_MS,
  DROP_GRACE_MS,
  LOBBY_IDLE_MS,
  GAME_IDLE_MS,
  REJECT_TEXT,
  TURN_MS,
  pickPrompt,
  checkWordShape,
  applyWord,
  nextHolder,
  computeRanks,
  type PromptRow,
} from "../_shared/bombParty.ts";

type Admin = ReturnType<typeof getAdminClient>;

const GAME = "bomb_party";
const iso = (ms: number) => new Date(ms).toISOString();
/** Session columns to refresh whenever somebody does something. */
const stamp = () => ({ last_activity_at: iso(Date.now()) });

async function broadcast(admin: Admin, sessionId: string, event: string, payload: unknown) {
  const channel = admin.channel(`bomb-party-session-${sessionId}`);
  try {
    await channel.send({ type: "broadcast", event, payload });
  } finally {
    admin.removeChannel(channel);
  }
}

type Seat = {
  id: string;
  user_id: string;
  seat_order: number;
  ready: boolean;
  lives: number;
  letters: string;
  out_bomb: number | null;
  abandoned_at: string | null;
  missed_turns: number;
  last_seen_at: string;
  joined_at: string;
};

/** Everyone seated, in seat order. Players who left keep their row (abandoned_at set); knocked-out players keep theirs too. */
async function getRoster(admin: Admin, sessionId: string): Promise<Seat[]> {
  const { data } = await admin
    .from("bomb_party_participants")
    .select("id, user_id, seat_order, ready, lives, letters, out_bomb, abandoned_at, missed_turns, last_seen_at, joined_at")
    .eq("session_id", sessionId)
    .order("seat_order", { ascending: true });
  return (data as Seat[]) ?? [];
}

/** Still playing for the win: has not left and has not been knocked out. */
const inGame = (p: Seat) => !p.abandoned_at && p.out_bomb === null;
const toSeatInfo = (roster: Seat[]) => roster.map((p) => ({ user_id: p.user_id, seat_order: p.seat_order, alive: inGame(p) }));

// The prompt table is small (about 1,600 rows) and never changes while the game runs, so it is kept for a few minutes.
let promptCache: { at: number; rows: PromptRow[] } | null = null;
async function loadPrompts(admin: Admin): Promise<PromptRow[]> {
  if (promptCache && Date.now() - promptCache.at < 10 * 60_000) return promptCache.rows;
  const rows: PromptRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await admin.from("bomb_party_prompts").select("prompt, words").order("prompt", { ascending: true }).range(from, from + 999);
    rows.push(...((data as PromptRow[]) ?? []));
    if (!data || data.length < 1000) break;
  }
  if (rows.length > 0) promptCache = { at: Date.now(), rows };
  return rows;
}

// ---------------------------------------------------------------------------
// Room kit: the table pot, the hall-of-fame record and Play again
// ---------------------------------------------------------------------------

/** Players needed before the countdown may start: the game's minimum, or more when a pot is on the table. */
function neededPlayers(session: any): number {
  const base = session.min_players ?? MIN_PLAYERS;
  if ((session.pot_buyin ?? 0) <= 0) return base;
  return Math.max(base, session.pot_payout === "top3" ? TOP3_MIN_PLAYERS : POT_MIN_PLAYERS);
}

/**
 * Pays out or refunds the table pot. Repeating it is harmless: a settled pot has nothing left to move.
 * Only a game that was won (end_reason "win") pays out. A walkover, a cancelled or idle game refunds everyone.
 * "Score" ranks the players who stayed by their final place: the winner first, then players still in, then the
 * most recently knocked out (ties share).
 */
async function finalizePot(admin: Admin, sessionId: string) {
  const { data: session } = await admin
    .from("bomb_party_sessions")
    .select("pot_buyin, pot_payout, end_reason, winner_id")
    .eq("id", sessionId)
    .maybeSingle();
  if (!session || (session.pot_buyin ?? 0) <= 0) return;
  let board: { user_id: string; score: number }[] | null = null;
  if (session.end_reason === "win" && session.winner_id) {
    const { data: stayed } = await admin
      .from("bomb_party_participants")
      .select("user_id, finish_rank")
      .eq("session_id", sessionId)
      .is("abandoned_at", null);
    board = (stayed ?? []).map((p: any) => ({
      user_id: p.user_id,
      score: p.user_id === session.winner_id ? 1000 : Math.max(1, 500 - (p.finish_rank ?? 99)),
    }));
  }
  await settleOrRefund(admin, sessionId, (session.pot_payout ?? "winner") as PotPayout, board);
}

/** Everything that follows a game's end: the hall-of-fame record, the pot, and the chat. */
async function finalizeRoom(admin: Admin, sessionId: string) {
  try {
    const { data: session } = await admin.from("bomb_party_sessions").select("end_reason, winner_id").eq("id", sessionId).maybeSingle();
    const completed = session?.end_reason === "win" && !!session?.winner_id;
    if (completed) {
      const { data: stayed } = await admin
        .from("bomb_party_participants")
        .select("user_id, finish_rank")
        .eq("session_id", sessionId)
        .is("abandoned_at", null);
      const rows = (stayed ?? []).filter((p: any) => p.finish_rank);
      if (rows.length >= 2) {
        await admin.from("game_results").upsert(
          rows.map((p: any) => ({
            session_id: sessionId,
            game: GAME,
            user_id: p.user_id,
            rank: p.finish_rank,
            is_winner: p.user_id === session!.winner_id,
            score: p.user_id === session!.winner_id ? 1 : 0,
            players: rows.length,
          })),
          { onConflict: "session_id,user_id", ignoreDuplicates: true }
        );
      }
    }
    await finalizePot(admin, sessionId);
    if (!completed) await admin.from("room_messages").delete().eq("game", GAME).eq("session_id", sessionId);
  } catch (err) {
    console.error("bomb-party finalizeRoom failed", err);
  }
}

/** Opens a fresh lobby for `userId`: takes the game's one lock and the starter's seat. */
async function createLobby(
  admin: Admin,
  userId: string,
  opts: { pot_buyin: number; pot_payout: PotPayout }
): Promise<{ session: any } | { response: Response }> {
  // A leftover idle session shouldn't block a new one.
  const { data: lock } = await admin.from("active_session_lock").select("session_id").eq("game", GAME).maybeSingle();
  if (lock) {
    const { data: old } = await admin.from("bomb_party_sessions").select("*").eq("id", lock.session_id).maybeSingle();
    if (old) await closeIfIdle(admin, old);
  }

  await admin.rpc("pot_refund_stale"); // buy-ins left behind by a game closed in SQL go back

  const sessionId = crypto.randomUUID();
  const lockError = await claimSessionLock(admin, { game: GAME, sessionId, hostId: userId });
  if (lockError) return { response: lockError };
  const slotError = await claimMemberSlot(admin, { userId, game: GAME, sessionId, role: "player" });
  if (slotError) {
    await releaseSessionLock(admin, sessionId);
    return { response: slotError };
  }
  // host_id only records who started it; it gives that person no controls beyond the pot, cancelling the lobby and
  // removing players.
  const { data: created, error } = await admin
    .from("bomb_party_sessions")
    .insert({
      id: sessionId,
      host_id: userId,
      status: "lobby",
      server_run: true,
      min_players: MIN_PLAYERS,
      last_activity_at: iso(Date.now()),
      pot_buyin: opts.pot_buyin,
      pot_payout: opts.pot_payout,
    })
    .select()
    .single();
  if (error || !created) {
    await releaseSessionLock(admin, sessionId);
    await releaseMemberSlot(admin, { userId, sessionId, slotKind: "active" });
    return { response: jsonResponse({ error: "Could not create the game" }, 500) };
  }
  await admin.from("bomb_party_participants").insert({ session_id: sessionId, user_id: userId, seat_order: 0 });
  return { session: created };
}

// ---------------------------------------------------------------------------
// Server-run game flow (no human host)
// ---------------------------------------------------------------------------

/** Ends a game that nobody won (cancelled, idle, everybody left, ended by a Mod), frees the lock and everyone's seat. */
async function endSession(admin: Admin, sessionId: string, reason: string): Promise<void> {
  const { data: ended } = await admin
    .from("bomb_party_sessions")
    .update({ status: "ended", ended_at: iso(Date.now()), spectator_id: null, end_reason: reason, phase: null, phase_deadline: null })
    .eq("id", sessionId)
    .neq("status", "ended")
    .select("id")
    .maybeSingle();
  await releaseSessionLock(admin, sessionId);
  if (!ended) return; // somebody else already ended it
  await payGameRewards(admin, GAME, sessionId); // pays only for a walkover; cancelled / idle / empty / mod pay nothing
  await finalizeRoom(admin, sessionId); // nobody won: every buy-in goes back and the chat is cleared
  await broadcast(admin, sessionId, "session_ended", { reason });
}

/** Closes the session if nobody has done anything for too long. Returns true if it closed. */
async function closeIfIdle(admin: Admin, session: any): Promise<boolean> {
  if (session.status === "ended") return false;
  const limit = session.status === "lobby" || session.status === "starting" ? LOBBY_IDLE_MS : GAME_IDLE_MS;
  const last = Date.parse(session.last_activity_at ?? session.created_at);
  if (Date.now() - last <= limit) return false;
  await endSession(admin, session.id, "idle");
  return true;
}

/** Players currently in the lobby / game (not left). */
async function seatedPlayers(admin: Admin, sessionId: string) {
  const { data } = await admin
    .from("bomb_party_participants")
    .select("user_id, ready, last_seen_at, joined_at")
    .eq("session_id", sessionId)
    .is("abandoned_at", null)
    .order("joined_at", { ascending: true });
  return data ?? [];
}

/** Puts a session back to an open lobby (someone un-readied, left, or dropped). */
async function cancelCountdown(admin: Admin, sessionId: string) {
  const { data } = await admin
    .from("bomb_party_sessions")
    .update({ status: "lobby", countdown_ends_at: null })
    .eq("id", sessionId)
    .eq("status", "starting")
    .select("id")
    .maybeSingle();
  if (data) await broadcast(admin, sessionId, "lobby_update", { started: false });
}

/** Starts the 3-second countdown if everyone is ready and enough players are in. */
async function maybeStartCountdown(admin: Admin, session: any) {
  const roster = await seatedPlayers(admin, session.id);
  const allReady = roster.length >= neededPlayers(session) && roster.every((p) => p.ready);
  if (!allReady) return;
  const endsAt = Date.now() + COUNTDOWN_MS;
  const { data } = await admin
    .from("bomb_party_sessions")
    .update({ status: "starting", countdown_ends_at: iso(endsAt), last_activity_at: iso(Date.now()) })
    .eq("id", session.id)
    .eq("status", "lobby")
    .select("id")
    .maybeSingle();
  if (data) await broadcast(admin, session.id, "countdown_started", { ends_at_ms: endsAt });
}

/** Countdown finished: seat everyone in join order, give out the lives and light the first bomb. Only the first caller to flip 'starting' -> 'live' does it. */
async function dealGame(admin: Admin, session: any) {
  const startedAt = Date.now();
  const { data: won } = await admin
    .from("bomb_party_sessions")
    .update({
      status: "live",
      started_at: iso(startedAt),
      countdown_ends_at: null,
      bomb_no: 0,
      turn_no: 0,
      phase: null,
      holder_id: null,
      prompt: null,
      phase_deadline: null,
      last_activity_at: iso(startedAt),
    })
    .eq("id", session.id)
    .eq("status", "starting")
    .select("id")
    .maybeSingle();
  if (!won) return;
  const sessionId = session.id as string;

  // Seats follow join order. Move to temporary seat numbers first so the (session, seat) uniqueness never clashes.
  const players = await seatedPlayers(admin, sessionId);
  for (let i = 0; i < players.length; i++) {
    await admin.from("bomb_party_participants").update({ seat_order: 100 + i }).eq("session_id", sessionId).eq("user_id", players[i].user_id);
  }
  for (let i = 0; i < players.length; i++) {
    await admin
      .from("bomb_party_participants")
      .update({
        seat_order: i,
        lives: START_LIVES,
        letters: "",
        out_bomb: null,
        finish_rank: null,
        finished_at: null,
        missed_turns: 0,
        last_word: null,
        last_prompt: null,
        last_submit_at: null,
        last_seen_at: iso(startedAt),
      })
      .eq("session_id", sessionId)
      .eq("user_id", players[i].user_id);
  }
  await broadcast(admin, sessionId, "lobby_update", { started: true });
  await startBomb(admin, sessionId, 0, null, null);
}

/**
 * Lights the next bomb: picks the holder (the next living player after `after`), a prompt and a fresh timer.
 * `expectedBomb` / `expectedPhase` say which moment this call is for: the compare-and-set means only the first caller
 * lights it, however many browsers nudge the server at once.
 */
async function startBomb(admin: Admin, sessionId: string, expectedBomb: number, expectedPhase: "boom" | null, after: string | null) {
  const roster = await getRoster(admin, sessionId);
  const living = roster.filter(inGame);
  if (living.length < 2) {
    if (living.length === 1) await finalizeWin(admin, sessionId, living[0].user_id, "walkover");
    else await endSession(admin, sessionId, "empty");
    return;
  }
  const holder = nextHolder(toSeatInfo(roster), after);
  if (!holder) return;
  const { data: s } = await admin.from("bomb_party_sessions").select("prompt, turn_no, state_version").eq("id", sessionId).single();
  const table = await loadPrompts(admin);
  if (table.length === 0) {
    console.error("bomb-party: the prompt table is empty (0130_bomb_party_words.sql not loaded?)");
    await endSession(admin, sessionId, "cancelled");
    return;
  }
  const prompt = pickPrompt(table, s?.prompt ?? null);

  let claim = admin
    .from("bomb_party_sessions")
    .update({
      phase: "turn",
      holder_id: holder,
      prompt,
      phase_deadline: iso(Date.now() + TURN_MS),
      bomb_no: expectedBomb + 1,
      turn_no: (s?.turn_no ?? 0) + 1,
      state_version: (s?.state_version ?? 0) + 1,
      ...stamp(),
    })
    .eq("id", sessionId)
    .eq("status", "live")
    .eq("bomb_no", expectedBomb)
    .eq("turn_no", s?.turn_no ?? 0);
  claim = expectedPhase === null ? claim.is("phase", null) : claim.eq("phase", expectedPhase);
  const { data: lit } = await claim.select("id").maybeSingle();
  if (!lit) return;
  await broadcast(admin, sessionId, "bomb_started", { bomb_no: expectedBomb + 1, holder_id: holder });
}

/** Records how the game ended: final places, the winner, rewards, the pot and the record. Safe to call twice. */
async function finalizeWin(admin: Admin, sessionId: string, winnerId: string, reason: "win" | "walkover") {
  const roster = await getRoster(admin, sessionId);
  const ranks = computeRanks(
    roster.map((p) => ({ user_id: p.user_id, out_bomb: p.out_bomb, abandoned: !!p.abandoned_at })),
    winnerId
  );
  await Promise.all(
    roster
      .filter((p) => ranks.has(p.user_id))
      .map((p) =>
        admin
          .from("bomb_party_participants")
          .update({ finish_rank: ranks.get(p.user_id), ...(p.user_id === winnerId ? { finished_at: iso(Date.now()) } : {}) })
          .eq("id", p.id)
      )
  );
  const { data: ended } = await admin
    .from("bomb_party_sessions")
    .update({ status: "ended", winner_id: winnerId, end_reason: reason, ended_at: iso(Date.now()), spectator_id: null, phase_deadline: null })
    .eq("id", sessionId)
    .neq("status", "ended")
    .select("id")
    .maybeSingle();
  await releaseSessionLock(admin, sessionId);
  if (!ended) return;
  // Rewards: participation for everyone who stayed (knocked-out players count); win bonus only for a win, not a walkover.
  await payGameRewards(admin, GAME, sessionId);
  await finalizeRoom(admin, sessionId); // hall-of-fame record and the pot (a walkover refunds everyone)
  await broadcast(admin, sessionId, "game_ended", { winner_user_id: winnerId, walkover: reason === "walkover" });
}

/**
 * Passes the bomb to the next living player, restarting the timer, with a new
 * prompt. `from` must still be the holder of turn `s.turn_no`; if the turn has moved on, nothing changes and it
 * returns false. Used for an accepted word and for a holder who left mid-turn.
 */
async function passBomb(admin: Admin, s: any, from: string): Promise<boolean> {
  const roster = await getRoster(admin, s.id);
  const next = nextHolder(toSeatInfo(roster), from);
  if (!next) return false;
  const table = await loadPrompts(admin);
  if (table.length === 0) return false;
  const { data: claimed } = await admin
    .from("bomb_party_sessions")
    .update({
      holder_id: next,
      prompt: pickPrompt(table, s.prompt ?? null),
      phase_deadline: iso(Date.now() + TURN_MS),
      turn_no: (s.turn_no ?? 0) + 1,
      state_version: (s.state_version ?? 0) + 1,
      ...stamp(),
    })
    .eq("id", s.id)
    .eq("status", "live")
    .eq("phase", "turn")
    .eq("turn_no", s.turn_no)
    .eq("holder_id", from)
    .select("id")
    .maybeSingle();
  if (!claimed) return false;
  await broadcast(admin, s.id, "bomb_passed", { holder_id: next, turn_no: (s.turn_no ?? 0) + 1 });
  return true;
}

/**
 * The fuse ran out (plus the 1-second network allowance): the holder loses a life. Everything is worked out in memory
 * first, then one compare-and-set on the session claims it, so a word that arrived in time (which changes turn_no)
 * and two nudges at once can never both win.
 */
async function explodeBomb(admin: Admin, s: any) {
  if (s.status !== "live" || s.phase !== "turn" || !s.phase_deadline || !s.holder_id) return;
  if (Date.now() < Date.parse(s.phase_deadline) + DEADLINE_GRACE_MS) return;
  const sessionId = s.id as string;
  const roster = await getRoster(admin, sessionId);
  const holder = roster.find((p) => p.user_id === s.holder_id);
  if (!holder || !inGame(holder)) {
    await passBomb(admin, s, s.holder_id); // the holder is gone: the bomb moves on (they already lost their lives)
    return;
  }
  const livesLeft = Math.max(0, holder.lives - 1);
  const missed = (holder.missed_turns ?? 0) + 1;
  const knockedOut = livesLeft === 0;
  const leaves = !knockedOut && missed >= MAX_MISSED_BOMBS; // blew up on 3 of their own turns in a row
  const stillIn = roster.filter((p) => inGame(p) && !(p.user_id === holder.user_id && (knockedOut || leaves)));
  const ending = stillIn.length <= 1;
  const winner = ending && stillIn.length === 1 ? stillIn[0].user_id : null;

  const { data: claimed } = await admin
    .from("bomb_party_sessions")
    .update({
      phase: "boom",
      phase_deadline: ending ? null : iso(Date.now() + BOOM_PAUSE_MS),
      turn_no: (s.turn_no ?? 0) + 1,
      state_version: (s.state_version ?? 0) + 1,
      // Written with the claim so a game-ending explosion can always be finished later, even if this call stops part-way.
      ...(ending && knockedOut && winner ? { winner_id: winner } : {}),
      ...stamp(),
    })
    .eq("id", sessionId)
    .eq("status", "live")
    .eq("phase", "turn")
    .eq("turn_no", s.turn_no)
    .eq("holder_id", s.holder_id)
    .select("id")
    .maybeSingle();
  if (!claimed) return; // a word got there first, or someone else already exploded it

  await admin
    .from("bomb_party_participants")
    .update({
      lives: livesLeft,
      missed_turns: missed,
      ...(knockedOut ? { out_bomb: s.bomb_no } : {}),
      ...(leaves ? { abandoned_at: iso(Date.now()), ready: false, lives: 0 } : {}),
    })
    .eq("id", holder.id);
  await admin
    .from("bomb_party_turns")
    .upsert(
      { session_id: sessionId, turn_no: s.turn_no, bomb_no: s.bomb_no, user_id: holder.user_id, prompt: s.prompt, word: null, result: "boom" },
      { onConflict: "session_id,turn_no", ignoreDuplicates: true }
    );
  if (leaves) {
    await releaseMemberSlot(admin, { userId: holder.user_id, sessionId, slotKind: "active" });
    await forfeitStake(admin, sessionId, holder.user_id);
  }
  await broadcast(admin, sessionId, "bomb_exploded", { bomb_no: s.bomb_no, user_id: holder.user_id, lives: livesLeft, out: knockedOut });
  if (ending && winner) await finalizeWin(admin, sessionId, winner, knockedOut ? "win" : "walkover");
  else if (ending) await endSession(admin, sessionId, "empty");
}

/**
 * A player leaves for good (pressed Leave, dropped for 2 minutes): their lives are gone, they earn nothing and cannot
 * rejoin. If one player is left in, that player wins by walkover (no win bonus). If they held the bomb it passes on.
 */
async function abandonPlayer(admin: Admin, sessionId: string, userId: string, why: "left" | "dropped" | "removed") {
  // Mark first so only the first caller carries on.
  const { data: marked } = await admin
    .from("bomb_party_participants")
    .update({ abandoned_at: iso(Date.now()), ready: false, lives: 0 })
    .eq("session_id", sessionId)
    .eq("user_id", userId)
    .is("abandoned_at", null)
    .select("user_id")
    .maybeSingle();
  if (!marked) return;
  await releaseMemberSlot(admin, { userId, sessionId, slotKind: "active" });
  // Leaving or dropping leaves the buy-in in the pot. A player the starter removed gets theirs back.
  if (why === "removed") await releaseStake(admin, sessionId, userId);
  else await forfeitStake(admin, sessionId, userId);

  const { data: s } = await admin.from("bomb_party_sessions").select("*").eq("id", sessionId).single();
  if (!s || s.status === "ended") return;
  const roster = await getRoster(admin, sessionId);
  const alive = roster.filter(inGame);

  await admin.from("bomb_party_sessions").update({ state_version: (s.state_version ?? 0) + 1, ...stamp() }).eq("id", sessionId).eq("status", "live");
  await broadcast(admin, sessionId, "player_left", { user_id: userId, why });

  if (alive.length === 0) {
    await endSession(admin, sessionId, "empty");
    return;
  }
  if (alive.length === 1) {
    // Everyone else left or was knocked out. A win by abandon is a walkover: no win bonus.
    await finalizeWin(admin, sessionId, alive[0].user_id, "walkover");
    return;
  }
  // They were holding the bomb: it passes on with a fresh timer.
  if (s.status === "live" && s.phase === "turn" && s.holder_id === userId) await passBomb(admin, s, userId);
}

/** Marks players who went quiet for 2+ minutes as having left. Knocked-out players are not in the game any more, so they are left alone. */
async function sweepDropped(admin: Admin, session: any) {
  const cutoff = iso(Date.now() - DROP_GRACE_MS);
  if (session.status === "lobby" || session.status === "starting") {
    // Before the game starts a dropped player just loses their seat.
    const { data: gone } = await admin
      .from("bomb_party_participants")
      .delete()
      .eq("session_id", session.id)
      .lt("last_seen_at", cutoff)
      .select("user_id");
    for (const g of gone ?? []) {
      await releaseMemberSlot(admin, { userId: g.user_id, sessionId: session.id, slotKind: "active" });
      await releaseStake(admin, session.id, g.user_id);
    }
    if ((gone ?? []).length > 0 && session.status === "starting") await cancelCountdown(admin, session.id);
    return;
  }
  if (session.status !== "live") return;
  const { data: dropped } = await admin
    .from("bomb_party_participants")
    .select("user_id")
    .eq("session_id", session.id)
    .is("abandoned_at", null)
    .is("out_bomb", null)
    .lt("last_seen_at", cutoff);
  for (const d of dropped ?? []) {
    await abandonPlayer(admin, session.id, d.user_id, "dropped");
  }
}

Deno.serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  const auth = await requireMember(req);
  if ("error" in auth) return auth.error;
  const { user } = auth;

  const admin = getAdminClient();

  try {
    const body = await req.json();
    const { action, session_id } = body;

    switch (action) {
      // ---------------------------------------------------------------
      // Starting and the lobby. Nobody hosts: any member starts a game, players
      // tag themselves ready, and a 3-second countdown deals the first round.
      // ---------------------------------------------------------------
      case "start_game": {
        const made = await createLobby(admin, user.id, { pot_buyin: 0, pot_payout: "winner" }); // the table agrees a pot in the lobby
        if ("response" in made) return made.response;
        return jsonResponse({ session: made.session });
      }

      case "join_game": {
        const { data: session } = await admin.from("bomb_party_sessions").select("*").eq("id", session_id).maybeSingle();
        if (!session) return jsonResponse({ error: "Game not found" }, 404);
        if (session.status === "ended") return jsonResponse({ error: "This game has ended" }, 409);

        const { data: existing } = await admin.from("bomb_party_participants").select("abandoned_at").eq("session_id", session_id).eq("user_id", user.id).maybeSingle();
        if (existing?.abandoned_at) {
          return jsonResponse({ error: "You left this game, so you can't rejoin it. You can join or start another once it ends." }, 409);
        }
        if (existing) {
          await admin.from("bomb_party_participants").update({ last_seen_at: iso(Date.now()) }).eq("session_id", session_id).eq("user_id", user.id);
          return jsonResponse({ ok: true }); // already joined (e.g. refresh)
        }
        if (session.status === "starting") return jsonResponse({ error: "Everyone is ready and the game is about to start. You can watch it instead." }, 409);
        if (session.status !== "lobby") return jsonResponse({ error: "This game has already started. You can watch it instead." }, 409);

        const { data: seats } = await admin.from("bomb_party_participants").select("seat_order").eq("session_id", session_id);
        if ((seats ?? []).length >= MAX_PLAYERS) return jsonResponse({ error: `This game is full (${MAX_PLAYERS} players max)` }, 409);

        const slotError = await claimMemberSlot(admin, { userId: user.id, game: GAME, sessionId: session_id, role: "player" });
        if (slotError) return slotError;
        const nextSeat = (seats ?? []).reduce((m, r) => Math.max(m, r.seat_order), -1) + 1;
        const { error } = await admin.from("bomb_party_participants").insert({ session_id, user_id: user.id, seat_order: nextSeat });
        if (error) {
          await releaseMemberSlot(admin, { userId: user.id, sessionId: session_id, slotKind: "active" });
          return jsonResponse({ error: "Could not join. Please try again." }, 500);
        }
        await admin.from("bomb_party_sessions").update(stamp()).eq("id", session_id);
        return jsonResponse({ ok: true });
      }

      case "leave_lobby": {
        const { data: session } = await admin.from("bomb_party_sessions").select("status").eq("id", session_id).maybeSingle();
        if (!session) return jsonResponse({ error: "Game not found" }, 404);
        if (!["lobby", "starting"].includes(session.status)) return jsonResponse({ error: "The game has started. Use Leave game instead." }, 409);
        await releaseStake(admin, session_id, user.id);
        await admin.from("bomb_party_participants").delete().eq("session_id", session_id).eq("user_id", user.id);
        await releaseMemberSlot(admin, { userId: user.id, sessionId: session_id, slotKind: "active" });
        const left = await seatedPlayers(admin, session_id);
        if (left.length === 0) await endSession(admin, session_id, "cancelled");
        else if (session.status === "starting") await cancelCountdown(admin, session_id);
        return jsonResponse({ ok: true });
      }

      case "set_ready": {
        const { data: session } = await admin.from("bomb_party_sessions").select("*").eq("id", session_id).maybeSingle();
        if (!session) return jsonResponse({ error: "Game not found" }, 404);
        const { data: me } = await admin.from("bomb_party_participants").select("abandoned_at").eq("session_id", session_id).eq("user_id", user.id).maybeSingle();
        if (!me || me.abandoned_at) return jsonResponse({ error: "You're not in this game" }, 403);
        if (!["lobby", "starting"].includes(session.status)) return jsonResponse({ error: "The game has already started" }, 409);
        const ready = body.ready === true;
        if (ready && (session.pot_buyin ?? 0) > 0) {
          // Ready means "I accept the buy-in": it is held from the wallet until the game ends.
          const held = await holdStake(admin, GAME, session_id, user.id, session.pot_buyin);
          if (held === "insufficient") {
            return jsonResponse({ error: "You don't have enough deskbits for this buy-in. Ask the table to pick a smaller pot." }, 409);
          }
          if (held !== "held" && held !== "already_held") {
            return jsonResponse({ error: "Couldn't take the buy-in. Please try again." }, 409);
          }
          // The pot may have been changed while we were taking it: if so, give it straight back.
          const { data: fresh } = await admin.from("bomb_party_sessions").select("pot_buyin").eq("id", session_id).single();
          if (fresh && fresh.pot_buyin !== session.pot_buyin) {
            await releaseStake(admin, session_id, user.id);
            return jsonResponse({ error: "The table pot just changed. Check it and press Ready again." }, 409);
          }
        }
        if (!ready) await releaseStake(admin, session_id, user.id);
        await admin.from("bomb_party_participants").update({ ready, last_seen_at: iso(Date.now()) }).eq("session_id", session_id).eq("user_id", user.id);
        await admin.from("bomb_party_sessions").update(stamp()).eq("id", session_id);
        if (!ready && session.status === "starting") await cancelCountdown(admin, session_id);
        if (ready && session.status === "lobby") await maybeStartCountdown(admin, session);
        return jsonResponse({ ok: true });
      }

      // The table pot. Only the member who started the game (or a MOD) sets it, and only in the lobby.
      // Changing it gives every buy-in back and un-readies everyone, so nobody is ever held to a pot they didn't accept.
      case "set_pot": {
        const { data: session } = await admin.from("bomb_party_sessions").select("status, host_id, pot_buyin, pot_payout").eq("id", session_id).maybeSingle();
        if (!session) return jsonResponse({ error: "Game not found" }, 404);
        if (!["lobby", "starting"].includes(session.status)) {
          return jsonResponse({ error: "The pot can only be changed before the game starts" }, 409);
        }
        if (session.host_id !== user.id && !auth.profile.is_mod) {
          return jsonResponse({ error: "Only the member who started this game can change the pot" }, 403);
        }
        const buyin = Number(body.buyin);
        const payout: PotPayout = body.payout === "top3" ? "top3" : "winner";
        if (!(POT_LADDER as readonly number[]).includes(buyin)) return jsonResponse({ error: "That buy-in isn't one of the options" }, 400);
        if (buyin === (session.pot_buyin ?? 0) && payout === session.pot_payout) return jsonResponse({ ok: true });
        await admin
          .from("bomb_party_sessions")
          .update({ pot_buyin: buyin, pot_payout: payout, status: "lobby", countdown_ends_at: null, last_activity_at: iso(Date.now()) })
          .eq("id", session_id)
          .in("status", ["lobby", "starting"]);
        await refundAll(admin, session_id);
        await admin.from("bomb_party_participants").update({ ready: false }).eq("session_id", session_id).is("abandoned_at", null);
        await broadcast(admin, session_id, "lobby_update", { started: false });
        return jsonResponse({ ok: true });
      }

      // After a game: open the next lobby with the same table, or join the one a friend already opened.
      case "play_again": {
        const { data: session } = await admin.from("bomb_party_sessions").select("*").eq("id", session_id).maybeSingle();
        if (!session) return jsonResponse({ error: "Game not found" }, 404);
        if (session.status !== "ended") return jsonResponse({ error: "This game is still going" }, 409);
        const { data: me } = await admin.from("bomb_party_participants").select("abandoned_at").eq("session_id", session_id).eq("user_id", user.id).maybeSingle();
        if (!me || me.abandoned_at) return jsonResponse({ error: "Only players who stayed to the end can play again" }, 403);

        const joinNext = async (nextId: string) => {
          const { data: next } = await admin.from("bomb_party_sessions").select("id, status").eq("id", nextId).maybeSingle();
          if (!next || next.status !== "lobby") return jsonResponse({ error: "The next game has already started or closed. Head back to the lobby." }, 409);
          const { data: seats } = await admin.from("bomb_party_participants").select("user_id, seat_order").eq("session_id", nextId);
          if (!(seats ?? []).some((r) => r.user_id === user.id)) {
            if ((seats ?? []).length >= MAX_PLAYERS) return jsonResponse({ error: "The next game is full" }, 409);
            const slotError = await claimMemberSlot(admin, { userId: user.id, game: GAME, sessionId: nextId, role: "player" });
            if (slotError) return slotError;
            const nextSeat = (seats ?? []).reduce((m, r) => Math.max(m, r.seat_order), -1) + 1;
            const { error } = await admin.from("bomb_party_participants").insert({ session_id: nextId, user_id: user.id, seat_order: nextSeat });
            if (error) {
              await releaseMemberSlot(admin, { userId: user.id, sessionId: nextId, slotKind: "active" });
              return jsonResponse({ error: "Could not join the next game" }, 500);
            }
            await admin.from("bomb_party_sessions").update(stamp()).eq("id", nextId);
          }
          return jsonResponse({ ok: true, session_id: nextId });
        };

        if (session.next_session_id) return await joinNext(session.next_session_id);

        const made = await createLobby(admin, user.id, {
          pot_buyin: session.pot_buyin ?? 0,
          pot_payout: (session.pot_payout ?? "winner") as PotPayout,
        });
        if ("response" in made) {
          // Someone else may have just opened it: give their write a moment to land, then join theirs.
          for (let i = 0; i < 4; i++) {
            await new Promise((r) => setTimeout(r, 400));
            const { data: again } = await admin.from("bomb_party_sessions").select("next_session_id").eq("id", session_id).single();
            if (again?.next_session_id) return await joinNext(again.next_session_id);
          }
          return made.response;
        }
        const { data: claimed } = await admin
          .from("bomb_party_sessions")
          .update({ next_session_id: made.session.id })
          .eq("id", session_id)
          .is("next_session_id", null)
          .select("id")
          .maybeSingle();
        if (!claimed) {
          // Lost a race (shouldn't happen: the game lock lets only one lobby exist). Back out and join the winner.
          await endSession(admin, made.session.id, "cancelled");
          const { data: again } = await admin.from("bomb_party_sessions").select("next_session_id").eq("id", session_id).single();
          if (again?.next_session_id) return await joinNext(again.next_session_id);
          return jsonResponse({ error: "Couldn't open the next game. Please try again." }, 409);
        }
        return jsonResponse({ ok: true, session_id: made.session.id });
      }

      case "cancel_game": {
        const { data: session } = await admin.from("bomb_party_sessions").select("status, host_id").eq("id", session_id).maybeSingle();
        if (!session) return jsonResponse({ error: "Game not found" }, 404);
        if (!["lobby", "starting"].includes(session.status)) {
          return jsonResponse({ error: "A game that has started can't be cancelled. Players can leave it instead." }, 409);
        }
        if (session.host_id !== user.id && !auth.profile.is_mod) {
          return jsonResponse({ error: "Only the member who started this game can cancel it" }, 403);
        }
        await endSession(admin, session_id, "cancelled");
        return jsonResponse({ ok: true });
      }

      // A MOD can end any game that is stuck. Nobody wins, everyone's buy-in goes back, nobody is paid.
      case "mod_end_game": {
        if (!auth.profile.is_mod) return jsonResponse({ error: "Only a MOD can do that" }, 403);
        const { data: session } = await admin.from("bomb_party_sessions").select("status").eq("id", session_id).maybeSingle();
        if (!session) return jsonResponse({ error: "Game not found" }, 404);
        if (session.status === "ended") return jsonResponse({ ok: true });
        await endSession(admin, session_id, "mod");
        return jsonResponse({ ok: true });
      }

      case "force_release_lock": {
        const { released, error: forceError } = await forceReleaseSessionLock(admin, {
          game: GAME,
          // A member who started the game is not its host, so only a MOD may clear a live game's lock.
          callerId: auth.profile.is_mod ? user.id : "",
          callerIsMod: !!auth.profile.is_mod,
        });
        if (forceError) return forceError;
        return jsonResponse({ ok: true, released });
      }

      // The starter (or a MOD) removes a player, for example someone who has to step away. From the lobby they can
      // join again. Mid-game their lives are gone, the bomb moves on if they held it, and they can't rejoin.
      case "remove_player": {
        const target = body.target_user_id;
        const check = await checkRemove(admin, { sessions: "bomb_party_sessions", participants: "bomb_party_participants" }, {
          sessionId: session_id, actorId: user.id, isMod: !!auth.profile.is_mod, targetId: target,
        });
        if (!check.ok) return jsonResponse({ error: check.error }, check.code);

        if (check.status === "lobby" || check.status === "starting") {
          await releaseStake(admin, session_id, target);
          await admin.from("bomb_party_participants").delete().eq("session_id", session_id).eq("user_id", target);
          await releaseMemberSlot(admin, { userId: target, sessionId: session_id, slotKind: "active" });
          await admin.from("bomb_party_sessions").update(stamp()).eq("id", session_id);
          await broadcast(admin, session_id, "player_removed", { user_id: target });
          const left = await seatedPlayers(admin, session_id);
          if (left.length === 0) await endSession(admin, session_id, "cancelled");
          else if (check.status === "starting") await cancelCountdown(admin, session_id);
          // The removed player may have been the only one not ready.
          const { data: fresh } = await admin.from("bomb_party_sessions").select("*").eq("id", session_id).maybeSingle();
          if (fresh?.status === "lobby") await maybeStartCountdown(admin, fresh);
          return jsonResponse({ ok: true });
        }
        // A knocked-out player isn't holding anyone up, and removing them would wrongly refund a buy-in they lost.
        const { data: seat } = await admin.from("bomb_party_participants").select("out_bomb").eq("session_id", session_id).eq("user_id", target).maybeSingle();
        if (seat?.out_bomb != null) return jsonResponse({ error: "That player is already out" }, 409);
        await abandonPlayer(admin, session_id, target, "removed");
        return jsonResponse({ ok: true });
      }

      // Leaving a game that is under way. Still in: no rewards, no rejoining. Already knocked out: they took part, so
      // this just frees their seat so they can join another game.
      case "abandon": {
        const { data: session } = await admin.from("bomb_party_sessions").select("status").eq("id", session_id).maybeSingle();
        if (!session || session.status === "ended") return jsonResponse({ ok: true });
        if (["lobby", "starting"].includes(session.status)) {
          await releaseStake(admin, session_id, user.id);
          await admin.from("bomb_party_participants").delete().eq("session_id", session_id).eq("user_id", user.id);
          await releaseMemberSlot(admin, { userId: user.id, sessionId: session_id, slotKind: "active" });
          const left = await seatedPlayers(admin, session_id);
          if (left.length === 0) await endSession(admin, session_id, "cancelled");
          else if (session.status === "starting") await cancelCountdown(admin, session_id);
          return jsonResponse({ ok: true });
        }
        const { data: me } = await admin.from("bomb_party_participants").select("out_bomb, abandoned_at").eq("session_id", session_id).eq("user_id", user.id).maybeSingle();
        if (me && !me.abandoned_at && me.out_bomb !== null) {
          await releaseMemberSlot(admin, { userId: user.id, sessionId: session_id, slotKind: "active" });
          return jsonResponse({ ok: true });
        }
        await abandonPlayer(admin, session_id, user.id, "left");
        return jsonResponse({ ok: true });
      }
      // A word for the bomb. The browser sends only the letters it typed and the turn it saw. The server checks the
      // shape, the prompt, "already used" and the dictionary, and a wrong word changes nothing (the fuse keeps burning).
      case "submit_word": {
        const { data: s } = await admin.from("bomb_party_sessions").select("*").eq("id", session_id).maybeSingle();
        if (!s) return jsonResponse({ error: "Game not found" }, 404);
        const stale = (reason: string) => jsonResponse({ ok: true, accepted: false, stale: true, reason });
        if (s.status !== "live" || s.phase !== "turn") return stale("The bomb isn't in play right now");
        if (s.holder_id !== user.id) return stale("It's not your bomb");
        if (typeof body.turn_no === "number" && body.turn_no !== s.turn_no) return stale("That bomb has moved on");
        if (s.phase_deadline && Date.now() > Date.parse(s.phase_deadline) + DEADLINE_GRACE_MS) return stale("Too late, the fuse ran out");

        // One word every half second per player. The rate-limit stamp is the claim, so two taps at once let only one through.
        const now = Date.now();
        const { data: me } = await admin
          .from("bomb_party_participants")
          .update({ last_submit_at: iso(now), last_seen_at: iso(now) })
          .eq("session_id", session_id)
          .eq("user_id", user.id)
          .is("abandoned_at", null)
          .is("out_bomb", null)
          .or(`last_submit_at.is.null,last_submit_at.lt.${iso(now - SUBMIT_GAP_MS)}`)
          .select("lives, letters")
          .maybeSingle();
        if (!me) return jsonResponse({ ok: true, accepted: false, reason: "Slow down a little" });

        const { data: usedRows } = await admin.from("bomb_party_turns").select("word").eq("session_id", session_id).not("word", "is", null);
        const used = new Set<string>((usedRows ?? []).map((r: any) => r.word));
        const shape = checkWordShape(body.word, s.prompt ?? "", used);
        if (!shape.ok) return jsonResponse({ ok: true, accepted: false, reason: REJECT_TEXT[shape.reason] });
        const { data: inList } = await admin.from("bomb_party_words").select("word").eq("word", shape.word).maybeSingle();
        if (!inList) return jsonResponse({ ok: true, accepted: false, reason: REJECT_TEXT.not_a_word });

        // Commit point: only a call that still finds this exact turn can pass the bomb on.
        const passed = await passBomb(admin, s, user.id);
        if (!passed) return stale("Too late, the bomb moved on");
        await admin
          .from("bomb_party_turns")
          .upsert(
            { session_id, turn_no: s.turn_no, bomb_no: s.bomb_no, user_id: user.id, prompt: s.prompt, word: shape.word, result: "word" },
            { onConflict: "session_id,turn_no", ignoreDuplicates: true }
          );
        const applied = applyWord(me.letters ?? "", me.lives ?? START_LIVES, shape.word);
        await admin
          .from("bomb_party_participants")
          .update({ letters: applied.letters, lives: applied.lives, last_word: shape.word, last_prompt: s.prompt, missed_turns: 0 })
          .eq("session_id", session_id)
          .eq("user_id", user.id);
        await broadcast(admin, session_id, "word_played", { user_id: user.id, completed: applied.completed });
        return jsonResponse({ ok: true, accepted: true, completed: applied.completed, lives: applied.lives });
      }

      // Heartbeat + pacer: safe to call as often as you like. It only acts when something is actually due, and
      // only one caller's change takes effect.
      case "advance": {
        let { data: s } = await admin.from("bomb_party_sessions").select("*").eq("id", session_id).maybeSingle();
        if (!s) return jsonResponse({ error: "Game not found" }, 404);
        await admin.from("bomb_party_participants").update({ last_seen_at: iso(Date.now()) }).eq("session_id", session_id).eq("user_id", user.id).is("abandoned_at", null);
        if (s.status === "ended") {
          // A pot that wasn't settled when the game ended (a failure at that moment) is settled now.
          if ((s.pot_buyin ?? 0) > 0) await finalizePot(admin, session_id);
          return jsonResponse({ status: "ended", server_now_ms: Date.now() });
        }
        if (await closeIfIdle(admin, s)) return jsonResponse({ status: "ended", server_now_ms: Date.now() });

        await sweepDropped(admin, s);
        ({ data: s } = await admin.from("bomb_party_sessions").select("*").eq("id", session_id).single());
        if (!s || s.status === "ended") return jsonResponse({ status: "ended", server_now_ms: Date.now() });

        if ((await seatedPlayers(admin, session_id)).length === 0) {
          await endSession(admin, session_id, "empty");
          return jsonResponse({ status: "ended", server_now_ms: Date.now() });
        }

        const now = Date.now();
        if (s.status === "starting" && s.countdown_ends_at && now >= Date.parse(s.countdown_ends_at)) {
          const roster = await seatedPlayers(admin, session_id);
          if (roster.length >= neededPlayers(s) && roster.every((p) => p.ready)) await dealGame(admin, s);
          else await cancelCountdown(admin, session_id);
        } else if (s.status === "live") {
          if (!s.phase) {
            // A start that never finished (the server stopped part-way): don't leave players stuck.
            if (s.started_at && now - Date.parse(s.started_at) > 15_000) await endSession(admin, session_id, "cancelled");
          } else if (s.phase === "turn") {
            await explodeBomb(admin, s);
          } else if (s.phase === "boom") {
            if (!s.phase_deadline) {
              // The explosion that ended the game was claimed but the ending did not finish: finish it.
              if (s.winner_id) await finalizeWin(admin, session_id, s.winner_id, "win");
              else {
                const alive = (await getRoster(admin, session_id)).filter(inGame);
                if (alive.length === 1) await finalizeWin(admin, session_id, alive[0].user_id, "walkover");
                else if (alive.length === 0) await endSession(admin, session_id, "empty");
              }
            } else if (now >= Date.parse(s.phase_deadline)) {
              await startBomb(admin, session_id, s.bomb_no, "boom", s.holder_id);
            }
          }
        }
        const { data: after } = await admin.from("bomb_party_sessions").select("status").eq("id", session_id).single();
        return jsonResponse({ status: after?.status ?? "ended", server_now_ms: Date.now() });
      }

      default:
        return jsonResponse({ error: `Unknown action: ${action}` }, 400);
    }
  } catch (err) {
    console.error("bomb-party-play crashed", err);
    return jsonResponse({ error: "Unexpected server error" }, 500);
  }
});

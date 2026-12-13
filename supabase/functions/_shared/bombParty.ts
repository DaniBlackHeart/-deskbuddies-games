// Bomb Party: the rules as pure functions (no database, no network), so they can be tested on their own.
// Used by bomb-party-play. All values here are provisional configuration (Debbie_Bomb_Party_Mechanics_Draft_v0),
// not approved production policy.
//
// A bomb is passed around the table. The holder types a real word that contains the two or three letters shown
// (an unbroken run, in order). The fuse is shared by the whole bomb: it keeps burning as the bomb is passed on.
// When it runs out the holder loses a life. Last player with lives left wins.

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 8;
export const START_LIVES = 2;
export const MAX_LIVES = 3;
export const FUSE_MIN_MS = 10_000;        // a bomb's fuse is a random time in this range
export const FUSE_MAX_MS = 20_000;
export const TURN_FLOOR_MS = 4_000;       // a bomb handed over with less than this left is topped up to it
export const DEADLINE_GRACE_MS = 1_000;   // network allowance: a word that arrives this soon after the fuse still counts
export const BOOM_PAUSE_MS = 3_000;       // pause after an explosion before the next bomb
export const COUNTDOWN_MS = 3_000;
export const MAX_MISSED_BOMBS = 3;        // explosions in a row on your own turns, with no accepted word = counts as leaving
export const SUBMIT_GAP_MS = 500;         // at most one submitted word per player per this long
export const DROP_GRACE_MS = 2 * 60_000;
export const LOBBY_IDLE_MS = 10 * 60_000;
export const GAME_IDLE_MS = 5 * 60_000;
export const LONG_PROMPT_ONE_IN = 4;      // about one prompt in four has three letters instead of two
export const MIN_WORD_LENGTH = 3;
export const MAX_WORD_LENGTH = 15;

/** The checklist: every letter except the hardest three. Using all of them wins a life back. */
export const CHECKLIST = "abcdefghijklmnoprstuvwy".split("");

/** A fair random integer in [0, n), using the platform's secure generator (this game can hold a pot). */
export function secureInt(n: number): number {
  if (n <= 1) return 0;
  const limit = Math.floor(0x100000000 / n) * n; // reject the biased tail
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) return buf[0] % n;
  }
}

/** A fresh bomb's fuse, in milliseconds. */
export function randomFuseMs(): number {
  return FUSE_MIN_MS + secureInt(FUSE_MAX_MS - FUSE_MIN_MS + 1);
}

/** The fuse the next holder gets: what is left, but never less than the floor. */
export function carryFuseMs(remainingMs: number): number {
  return Math.max(Math.round(remainingMs), TURN_FLOOR_MS);
}

/** Whether the next prompt has three letters (true) or two (false). */
export function rollLongPrompt(): boolean {
  return secureInt(LONG_PROMPT_ONE_IN) === 0;
}

export type PromptRow = { prompt: string; words: number };

/** Picks a prompt: 2 or 3 letters (see LONG_PROMPT_ONE_IN), never the one just shown. Needs both lengths in `table`. */
export function pickPrompt(table: PromptRow[], previous: string | null, long: boolean = rollLongPrompt()): string {
  const want = long ? 3 : 2;
  let pool = table.filter((r) => r.prompt.length === want && r.prompt !== previous);
  if (pool.length === 0) pool = table.filter((r) => r.prompt !== previous);
  if (pool.length === 0) pool = table;
  return pool[secureInt(pool.length)].prompt;
}

export type WordCheck = { ok: true; word: string } | { ok: false; reason: "not_a_word" | "no_prompt" | "used" };

/** Messages shown to the player for a rejected word. */
export const REJECT_TEXT: Record<"not_a_word" | "no_prompt" | "used", string> = {
  not_a_word: "Not in the word list",
  no_prompt: "Doesn't contain the prompt",
  used: "Already used",
};

/**
 * Checks everything about a word that needs no dictionary: shape, the prompt as an unbroken run, and whether it
 * was already played. The dictionary lookup happens afterwards (the word list never leaves the database).
 * A word that is too short, too long or not plain a-z is reported as "not in the word list".
 */
export function checkWordShape(raw: unknown, prompt: string, used: Set<string>): WordCheck {
  const word = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (!new RegExp(`^[a-z]{${MIN_WORD_LENGTH},${MAX_WORD_LENGTH}}$`).test(word)) return { ok: false, reason: "not_a_word" };
  if (!word.includes(prompt.toLowerCase())) return { ok: false, reason: "no_prompt" };
  if (used.has(word)) return { ok: false, reason: "used" };
  return { ok: true, word };
}

/**
 * Applies an accepted word to a player's checklist. `letters` is the string of checklist letters already done.
 * Completing the checklist gives one life (up to MAX_LIVES) and starts it over; at the maximum it only starts over.
 */
export function applyWord(letters: string, lives: number, word: string): { letters: string; lives: number; completed: boolean } {
  const done = new Set(letters.split(""));
  for (const ch of word) if (CHECKLIST.includes(ch)) done.add(ch);
  if (CHECKLIST.every((c) => done.has(c))) {
    return { letters: "", lives: Math.min(MAX_LIVES, lives + 1), completed: true };
  }
  return { letters: CHECKLIST.filter((c) => done.has(c)).join(""), lives, completed: false };
}

export type SeatInfo = { user_id: string; seat_order: number; alive: boolean };

/** The next living player after `fromUserId`, going round in seat order. If nobody else is alive, null. */
export function nextHolder(seats: SeatInfo[], fromUserId: string | null): string | null {
  const ordered = [...seats].sort((a, b) => a.seat_order - b.seat_order);
  if (ordered.length === 0) return null;
  const from = ordered.findIndex((s) => s.user_id === fromUserId);
  const start = from === -1 ? -1 : from;
  for (let step = 1; step <= ordered.length; step++) {
    const s = ordered[(start + step) % ordered.length];
    if (s.alive && s.user_id !== fromUserId) return s.user_id;
  }
  return null;
}

export type RankInput = { user_id: string; out_bomb: number | null; abandoned: boolean };

/**
 * Final places for the players who stayed: the winner first, then anyone still in, then the most recently knocked out
 * (the later you went out, the better). Players knocked out on the same bomb would share a place. Leavers get none.
 */
export function computeRanks(players: RankInput[], winnerId: string | null): Map<string, number> {
  const ranks = new Map<string, number>();
  const staying = players.filter((p) => !p.abandoned);
  const groupKey = (p: RankInput) => (p.user_id === winnerId ? 1e9 : p.out_bomb === null ? 1e8 : p.out_bomb);
  for (const p of staying) ranks.set(p.user_id, staying.filter((q) => groupKey(q) > groupKey(p)).length + 1);
  return ranks;
}

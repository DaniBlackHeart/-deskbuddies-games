// In Between: the rules as pure functions (no database, no network), so they can be tested on their own.
// Used by in-between-play. All values here are provisional configuration (Debbie_In_Between_Mechanics_Draft_v0, v2),
// not approved production policy.
//
// Cards: 52-card deck, ace is always high (14), suits never matter for the rules. The four suits are drawn as the
// four Buddies on the table (Tabby Tab, Keycap Kitty, Pencil Pup, Bookmark Critter), so the suit is a name.

export type Suit = "tabby" | "key" | "pencil" | "book";
export type Card = { rank: number; suit: Suit };

export const SUITS: Suit[] = ["tabby", "key", "pencil", "book"];
export const MIN_PLAYERS = 3;
export const MAX_PLAYERS = 8;
export const DECISION_MS = 30_000;
export const DECISION_GRACE_MS = 1_000;   // latency allowance before a decision counts as missed
export const CALL_MS = 20_000;            // step two: call the raise or fold
export const REVEAL_MS = 5_000;           // pause after each round
export const COUNTDOWN_MS = 3_000;
export const MAX_MISSED_ROUNDS = 3;       // rounds in a row that ran out of time = counts as leaving
export const STALL_ROUNDS = 2;            // rounds in a row with no winner before Fold is switched off
export const DROP_GRACE_MS = 2 * 60_000;
export const LOBBY_IDLE_MS = 10 * 60_000;
export const GAME_IDLE_MS = 5 * 60_000;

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

export function buildDeck(): Card[] {
  const deck: Card[] = [];
  for (const suit of SUITS) for (let rank = 2; rank <= 14; rank++) deck.push({ rank, suit });
  return deck;
}

export function shuffleDeck(cards: Card[]): Card[] {
  const arr = [...cards];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = secureInt(i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export const sameCard = (a: Card, b: Card) => a.rank === b.rank && a.suit === b.suit;

/** A pair no card can fall strictly between: equal or back-to-back ranks. Redealt automatically. */
export function isDeadPair(a: Card, b: Card): boolean {
  return Math.abs(a.rank - b.rank) <= 1;
}

/** How many ranks sit strictly between the two posts (the optional "ranks between" hint). */
export function ranksBetween(a: Card, b: Card): number {
  return Math.max(0, Math.abs(a.rank - b.rank) - 1);
}

/** The result of a dealt third card. Equal to a post counts as outside. */
export function judgeThird(posts: [Card, Card], third: Card): "win" | "lose" {
  const lo = Math.min(posts[0].rank, posts[1].rank);
  const hi = Math.max(posts[0].rank, posts[1].rank);
  return third.rank > lo && third.rank < hi ? "win" : "lose";
}

/**
 * Draws one card. If the pile runs dry (many redeals in a big game), a fresh shuffled deck is started that leaves out
 * the cards currently in play, so no card is ever on the table twice.
 */
export function drawCard(pile: Card[], inPlay: Card[]): Card {
  if (pile.length === 0) {
    const fresh = shuffleDeck(buildDeck().filter((c) => !inPlay.some((p) => sameCard(p, c))));
    pile.push(...fresh);
  }
  return pile.pop()!;
}

/** Deals one player's two posts, low card first. Dead pairs are redealt (the cards are set aside, not reused this round). */
export function dealPosts(pile: Card[], inPlay: Card[]): { posts: [Card, Card]; redeals: number } {
  let redeals = 0;
  for (;;) {
    const a = drawCard(pile, inPlay);
    inPlay.push(a);
    const b = drawCard(pile, inPlay);
    inPlay.push(b);
    if (!isDeadPair(a, b)) {
      const posts: [Card, Card] = a.rank <= b.rank ? [a, b] : [b, a];
      return { posts, redeals };
    }
    redeals++;
  }
}

/** The raise amounts, biggest first. A table's cap starts at its buy-in and moves one step down this list each round. */
export const BET_LADDER = [500, 250, 100, 50] as const;

/** The most a player can put in this round (1 = first round). 0 = raising is off. */
export function betCap(buyin: number, round: number): number {
  return BET_LADDER.filter((x) => x <= buyin)[round - 1] ?? 0;
}

export type RoundEntry = { user_id: string; choice: "deal" | "fold"; outcome?: "win" | "lose" };

export type RoundResolution = {
  winners: string[];          // dealt and landed between
  knockedOut: string[];       // leave the game this round
  gameWinner: string | null;  // set when the game ends
  quietRounds: number;        // rounds in a row without a winner, after this one
  replay: boolean;            // everyone dealt and lost: nobody is out, the round is played again
};

/**
 * What happens after a round. Entries are the players who were in the round (not abandoned, not already out).
 *   - Exactly one winner: the game ends and that player wins. Dealers who lost are out.
 *   - Two or more winners: dealers who lost are out; winners and folders play another round.
 *   - No winner: dealers who lost are out and folders stay. If nobody folded, nobody is out and the round replays.
 *   - Whenever only one player is left in, that player wins.
 */
export function resolveRound(entries: RoundEntry[], quietBefore: number): RoundResolution {
  const winners = entries.filter((e) => e.choice === "deal" && e.outcome === "win").map((e) => e.user_id);
  const lostDealers = entries.filter((e) => e.choice === "deal" && e.outcome === "lose").map((e) => e.user_id);
  const folders = entries.filter((e) => e.choice === "fold").map((e) => e.user_id);

  let knockedOut = lostDealers;
  let replay = false;
  if (winners.length === 0 && folders.length === 0) {
    knockedOut = [];
    replay = true;
  }
  const quietRounds = winners.length > 0 ? 0 : quietBefore + 1;

  let gameWinner: string | null = null;
  if (winners.length === 1) {
    gameWinner = winners[0];
  } else {
    const survivors = entries.filter((e) => !knockedOut.includes(e.user_id));
    if (survivors.length === 1) gameWinner = survivors[0].user_id;
  }
  return { winners, knockedOut, gameWinner, quietRounds, replay };
}

/** Fold is switched off after STALL_ROUNDS quiet rounds in a row, so everyone cannot fold forever. */
export const foldIsOff = (quietRounds: number) => quietRounds >= STALL_ROUNDS;

export type RankInput = { user_id: string; out_round: number | null; abandoned: boolean };

/**
 * Final places: the winner is 1st, players still in when the game ended share the next place, then players
 * knocked out later rank above players knocked out earlier. Players knocked out in the same round tie.
 * A tie takes the best place of its group; the next place skips the tied players. Players who left get no place.
 */
export function computeRanks(players: RankInput[], winnerId: string | null): Map<string, number> {
  const ranks = new Map<string, number>();
  const staying = players.filter((p) => !p.abandoned);
  const groupKey = (p: RankInput) => (p.user_id === winnerId ? 1e9 : p.out_round === null ? 1e8 : p.out_round);
  const sorted = [...staying].sort((a, b) => groupKey(b) - groupKey(a));
  for (const p of sorted) {
    const ahead = sorted.filter((q) => groupKey(q) > groupKey(p)).length;
    ranks.set(p.user_id, ahead + 1);
  }
  return ranks;
}

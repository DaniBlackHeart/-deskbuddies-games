import assert from "node:assert/strict";
import * as ib from "./inBetween.ts";
const C = (rank: number, suit: ib.Suit = "tabby"): ib.Card => ({ rank, suit });
let n = 0; const t = (name: string, fn: () => void) => { fn(); n++; console.log("ok -", name); };

t("deck has 52 unique cards", () => {
  const d = ib.buildDeck(); assert.equal(d.length, 52);
  assert.equal(new Set(d.map((c) => c.rank + c.suit)).size, 52);
  assert.equal(ib.shuffleDeck(d).length, 52);
});
t("dead pairs: equal or back-to-back", () => {
  assert.ok(ib.isDeadPair(C(5), C(5, "key"))); assert.ok(ib.isDeadPair(C(5), C(6)));
  assert.ok(!ib.isDeadPair(C(5), C(7))); assert.ok(!ib.isDeadPair(C(2), C(14)));
  assert.ok(ib.isDeadPair(C(13), C(14)));
});
t("ranks between", () => { assert.equal(ib.ranksBetween(C(2), C(14)), 11); assert.equal(ib.ranksBetween(C(4), C(12)), 7); assert.equal(ib.ranksBetween(C(5), C(7)), 1); });
t("judge: between wins, equal and outside lose, ace high", () => {
  const posts: [ib.Card, ib.Card] = [C(4), C(9)];
  assert.equal(ib.judgeThird(posts, C(6)), "win");
  assert.equal(ib.judgeThird(posts, C(4, "key")), "lose");
  assert.equal(ib.judgeThird(posts, C(9, "key")), "lose");
  assert.equal(ib.judgeThird(posts, C(3)), "lose");
  assert.equal(ib.judgeThird([C(5), C(13)], C(14)), "lose"); // ace third vs king post: outside
  assert.equal(ib.judgeThird([C(2), C(14)], C(13)), "win");
});
t("dealPosts never returns a dead pair and posts are low-first, no duplicates over a full table", () => {
  for (let g = 0; g < 2000; g++) {
    const pile = ib.shuffleDeck(ib.buildDeck()); const inPlay: ib.Card[] = []; const seen = new Set<string>();
    for (let p = 0; p < 8; p++) {
      const { posts } = ib.dealPosts(pile, inPlay);
      assert.ok(!ib.isDeadPair(posts[0], posts[1])); assert.ok(posts[0].rank < posts[1].rank);
      for (const c of posts) { const k = c.rank + c.suit; assert.ok(!seen.has(k), "dup " + k); seen.add(k); }
    }
  }
});
t("drawCard refills without putting a card in play twice", () => {
  const inPlay: ib.Card[] = ib.buildDeck().slice(0, 50); const pile: ib.Card[] = [];
  const c = ib.drawCard(pile, inPlay); assert.ok(!inPlay.some((p) => ib.sameCard(p, c)));
  assert.equal(pile.length, 1);
});
const E = (id: string, choice: "deal" | "fold", outcome?: "win" | "lose"): ib.RoundEntry => ({ user_id: id, choice, outcome });
t("one winner ends the game; lost dealers out, folders left in", () => {
  const r = ib.resolveRound([E("a", "deal", "win"), E("b", "deal", "lose"), E("c", "fold")], 0);
  assert.equal(r.gameWinner, "a"); assert.deepEqual(r.knockedOut, ["b"]); assert.equal(r.quietRounds, 0);
});
t("two winners: game continues, losers out", () => {
  const r = ib.resolveRound([E("a", "deal", "win"), E("b", "deal", "win"), E("c", "deal", "lose"), E("d", "fold")], 1);
  assert.equal(r.gameWinner, null); assert.deepEqual(r.knockedOut, ["c"]); assert.equal(r.quietRounds, 0);
});
t("no winner with folders: lost dealers out, folders stay, quiet counter up", () => {
  const r = ib.resolveRound([E("a", "deal", "lose"), E("b", "fold"), E("c", "fold"), E("d", "deal", "lose")], 0);
  assert.deepEqual(r.knockedOut.sort(), ["a", "d"]); assert.equal(r.gameWinner, null); assert.equal(r.quietRounds, 1); assert.equal(r.replay, false);
});
t("no winner and everybody dealt and lost: nobody out, round replays", () => {
  const r = ib.resolveRound([E("a", "deal", "lose"), E("b", "deal", "lose"), E("c", "deal", "lose")], 1);
  assert.deepEqual(r.knockedOut, []); assert.equal(r.replay, true); assert.equal(r.quietRounds, 2); assert.equal(r.gameWinner, null);
});
t("last survivor wins when others are knocked out", () => {
  const r = ib.resolveRound([E("a", "deal", "lose"), E("b", "deal", "lose"), E("c", "fold")], 0);
  assert.equal(r.gameWinner, "c"); assert.deepEqual(r.knockedOut.sort(), ["a", "b"]);
});
t("two players left: one wins one loses -> single winner", () => {
  const r = ib.resolveRound([E("a", "deal", "win"), E("b", "deal", "lose")], 0);
  assert.equal(r.gameWinner, "a");
});
t("two players left both fold: no winner, nobody out, quiet+1", () => {
  const r = ib.resolveRound([E("a", "fold"), E("b", "fold")], 0);
  assert.equal(r.gameWinner, null); assert.deepEqual(r.knockedOut, []); assert.equal(r.quietRounds, 1);
});
t("fold off after two quiet rounds", () => { assert.ok(!ib.foldIsOff(1)); assert.ok(ib.foldIsOff(2)); assert.ok(ib.foldIsOff(5)); });
t("ranks: winner 1, survivors tie, later knockouts above earlier, leavers none", () => {
  const rk = ib.computeRanks([
    { user_id: "w", out_round: null, abandoned: false }, { user_id: "s", out_round: null, abandoned: false },
    { user_id: "o3", out_round: 3, abandoned: false }, { user_id: "o1a", out_round: 1, abandoned: false },
    { user_id: "o1b", out_round: 1, abandoned: false }, { user_id: "x", out_round: null, abandoned: true },
  ], "w");
  assert.equal(rk.get("w"), 1); assert.equal(rk.get("s"), 2); assert.equal(rk.get("o3"), 3);
  assert.equal(rk.get("o1a"), 4); assert.equal(rk.get("o1b"), 4); assert.equal(rk.has("x"), false);
});
// Simulation: games always end and never get stuck (the rules as the server runs them)
t("simulated games end; length is short; fold-off breaks stalls", () => {
  let totalRounds = 0, maxRounds = 0; const G = 3000;
  for (let g = 0; g < G; g++) {
    const players = Array.from({ length: 3 + (g % 6) }, (_, i) => "p" + i); let alive = [...players]; let quiet = 0; let rounds = 0; let winner: string | null = null;
    while (!winner) {
      rounds++; assert.ok(rounds < 500, "stuck");
      const pile = ib.shuffleDeck(ib.buildDeck()); const inPlay: ib.Card[] = [];
      const entries: ib.RoundEntry[] = alive.map((id) => {
        const { posts } = ib.dealPosts(pile, inPlay);
        const between = ib.ranksBetween(posts[0], posts[1]);
        const dealIt = ib.foldIsOff(quiet) || between >= 5; // a plausible strategy
        if (!dealIt) return { user_id: id, choice: "fold" as const };
        const third = ib.drawCard(pile, inPlay); inPlay.push(third);
        return { user_id: id, choice: "deal" as const, outcome: ib.judgeThird(posts, third) };
      });
      const r = ib.resolveRound(entries, quiet); quiet = r.quietRounds;
      alive = alive.filter((id) => !r.knockedOut.includes(id)); winner = r.gameWinner;
      assert.ok(alive.length >= 1);
    }
    totalRounds += rounds; maxRounds = Math.max(maxRounds, rounds);
  }
  console.log(`   avg rounds ${(totalRounds / G).toFixed(2)}, max ${maxRounds}`);
});
t("bet cap starts at the buy-in and steps down each round, then off", () => {
  const caps = (buyin: number) => [1, 2, 3, 4, 5, 6].map((r) => ib.betCap(buyin, r));
  assert.deepEqual(caps(500), [500, 250, 100, 50, 0, 0]);
  assert.deepEqual(caps(250), [250, 100, 50, 0, 0, 0]);
  assert.deepEqual(caps(100), [100, 50, 0, 0, 0, 0]);
  assert.deepEqual(caps(50), [50, 0, 0, 0, 0, 0]);
  assert.deepEqual(caps(0), [0, 0, 0, 0, 0, 0]);
});
console.log(n + " tests passed");

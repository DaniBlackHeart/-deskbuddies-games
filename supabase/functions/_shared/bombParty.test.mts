import assert from "node:assert/strict";
import * as bp from "./bombParty.ts";
let n = 0; const t = (name: string, fn: () => void) => { fn(); n++; console.log("ok -", name); };

t("fuse is within range and carried fuse has a floor", () => {
  for (let i = 0; i < 2000; i++) { const f = bp.randomFuseMs(); assert.ok(f >= 10000 && f <= 20000); }
  assert.equal(bp.carryFuseMs(1500), 4000); assert.equal(bp.carryFuseMs(-50), 4000); assert.equal(bp.carryFuseMs(9000), 9000);
});
t("word shape: prompt must be an unbroken run, in order", () => {
  const used = new Set<string>(["ringing"]);
  assert.deepEqual(bp.checkWordShape("Singing", "ing", used), { ok: true, word: "singing" });
  assert.deepEqual(bp.checkWordShape("  RINGING ", "ing", used), { ok: false, reason: "used" });
  assert.deepEqual(bp.checkWordShape("tiger", "ing", used), { ok: false, reason: "no_prompt" });
  assert.deepEqual(bp.checkWordShape("inxg", "ing", used), { ok: false, reason: "no_prompt" }); // letters apart do not count
  assert.deepEqual(bp.checkWordShape("it", "it", used), { ok: false, reason: "not_a_word" });   // too short
  assert.deepEqual(bp.checkWordShape("don't", "on", used), { ok: false, reason: "not_a_word" });
  assert.deepEqual(bp.checkWordShape("été", "t", used), { ok: false, reason: "not_a_word" });
  assert.deepEqual(bp.checkWordShape(42, "on", used), { ok: false, reason: "not_a_word" });
  assert.deepEqual(bp.checkWordShape("a".repeat(16), "aa", used), { ok: false, reason: "not_a_word" });
});
t("checklist: tick letters, win a life on completion, reset", () => {
  assert.equal(bp.CHECKLIST.length, 23); assert.ok(!bp.CHECKLIST.includes("q") && !bp.CHECKLIST.includes("x") && !bp.CHECKLIST.includes("z"));
  let r = bp.applyWord("", 2, "bake"); assert.equal(r.letters, "abek"); assert.equal(r.lives, 2); assert.ok(!r.completed);
  r = bp.applyWord(r.letters, 2, "quiz"); assert.equal(r.letters, "abeiku"); // q and z are not on the checklist
  const almost = bp.CHECKLIST.filter((c) => c !== "w").join("");
  r = bp.applyWord(almost, 2, "own"); assert.ok(r.completed); assert.equal(r.lives, 3); assert.equal(r.letters, "");
  r = bp.applyWord(almost, 3, "own"); assert.ok(r.completed); assert.equal(r.lives, 3); // at the max: only resets
});
t("next holder goes round in seat order, skipping the dead", () => {
  const seats = [0, 1, 2, 3].map((i) => ({ user_id: "u" + i, seat_order: i, alive: true }));
  assert.equal(bp.nextHolder(seats, "u0"), "u1"); assert.equal(bp.nextHolder(seats, "u3"), "u0");
  seats[1].alive = false; assert.equal(bp.nextHolder(seats, "u0"), "u2");
  seats[2].alive = false; seats[3].alive = false; assert.equal(bp.nextHolder(seats, "u0"), null);
  assert.equal(bp.nextHolder(seats, "u1"), "u0"); // a dead player's turn passes on to the next living one
  assert.equal(bp.nextHolder(seats, null), "u0");
});
t("prompt picker: right length, never repeats", () => {
  const table = [..."abcdefgh"].map((c) => ({ prompt: c + "a", words: 100 })).concat([..."abcd"].map((c) => ({ prompt: c + "bc", words: 100 })));
  let prev: string | null = null; let longs = 0;
  for (let i = 0; i < 4000; i++) { const p = bp.pickPrompt(table, prev); assert.notEqual(p, prev); if (p.length === 3) longs++; prev = p; }
  assert.ok(longs > 700 && longs < 1300, "about one in four: " + longs);
  assert.equal(bp.pickPrompt(table, null, true).length, 3); assert.equal(bp.pickPrompt(table, null, false).length, 2);
});
t("ranks: winner first, later knock-out is better, leavers get none", () => {
  const r = bp.computeRanks([
    { user_id: "a", out_bomb: 9, abandoned: false }, { user_id: "b", out_bomb: null, abandoned: false },
    { user_id: "c", out_bomb: 4, abandoned: false }, { user_id: "d", out_bomb: null, abandoned: true },
    { user_id: "e", out_bomb: 4, abandoned: false },
  ], "b");
  assert.equal(r.get("b"), 1); assert.equal(r.get("a"), 2); assert.equal(r.get("c"), 3); assert.equal(r.get("e"), 3); assert.ok(!r.has("d"));
});
console.log(n + " tests passed");

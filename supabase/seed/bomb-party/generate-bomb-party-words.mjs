// Generates the Bomb Party dictionary and prompt list. Run in a folder where
// `npm i wordlist-english an-array-of-english-words naughty-words` was done.
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const dir = "node_modules/wordlist-english/";
const BANDS = [10, 20, 35, 40, 50, 55, 60]; // common to fairly uncommon; 70+ brings in rare and odd words
const MAX_BAND = Number(process.env.MAX_BAND ?? 60);
const read = (f) => JSON.parse(fs.readFileSync(dir + f, "utf8"));
const ok = (w) => /^[a-z]{3,15}$/.test(w);
const words = new Set();
for (const b of BANDS.filter((x) => x <= MAX_BAND)) {
  for (const d of ["english", "american", "british", "canadian", "australian"]) {
    for (const w of read(`${d}-words-${b}.json`)) if (ok(w)) words.add(w);
  }
}
const naughty = new Set(require("naughty-words").en.map((x) => x.toLowerCase().trim()));
const manual = new Set(fs.existsSync("blocklist.txt") ? fs.readFileSync("blocklist.txt", "utf8").split(/\s+/).filter(Boolean) : []);
const flagged = [];
for (const w of [...words]) if (naughty.has(w) || manual.has(w)) { words.delete(w); flagged.push(w); }
const list = [...words].sort();
// Prompts: 2- and 3-letter runs with how many words contain them.
const counts = new Map();
for (const w of list) {
  const seen = new Set();
  for (const n of [2, 3]) for (let i = 0; i + n <= w.length; i++) seen.add(w.slice(i, i + n));
  for (const s of seen) counts.set(s, (counts.get(s) ?? 0) + 1);
}
const MIN = Number(process.env.MIN_WORDS ?? 100);
const prompts = [...counts].filter(([, c]) => c >= MIN).sort((a, b) => a[0].localeCompare(b[0]));
fs.mkdirSync("out", { recursive: true });
fs.writeFileSync("out/words.txt", list.join("\n") + "\n");
fs.writeFileSync("out/flagged.txt", flagged.sort().join("\n") + "\n");
fs.writeFileSync("out/prompts.txt", prompts.map(([p, c]) => `${p} ${c}`).join("\n") + "\n");
console.log({ words: list.length, flagged: flagged.length, prompts2: prompts.filter((p) => p[0].length === 2).length, prompts3: prompts.filter((p) => p[0].length === 3).length, bytes: list.join(" ").length });

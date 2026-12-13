# Bomb Party word list and prompts

`words.txt` is the Bomb Party dictionary and `prompts.txt` the prompt table ("prompt count"). `migrations/0130_bomb_party_words.sql` loads them
into `bomb_party_words` and `bomb_party_prompts` (no policies: only the Edge Functions can read them; the browser never gets the list).

- Source: SCOWL (notice: ../daily-puzzle/NOTICE-SCOWL.txt) via the `wordlist-english` package, bands 10 to 60, all four English spellings.
  Lowercase list, so proper nouns are not in it. Words are 3 to 15 letters, a-z only.
- `flagged-removed.txt`: words left out because the `naughty-words` list (CC BY 4.0, used offline only) or `blocklist.txt` flagged them.
  They are rejected in play as "Not in the word list". Add more to `blocklist.txt` and regenerate.
- Prompts: every 2 or 3 letter run found in at least 100 words (`MIN_WORDS`, change it and regenerate to tune).
- Regenerate: in a scratch folder run `npm i wordlist-english an-array-of-english-words naughty-words`, copy
  `generate-bomb-party-words.mjs` and `blocklist.txt` there, run `node generate-bomb-party-words.mjs`, then rebuild the SQL.
- Pull a single word that is already loaded: `delete from public.bomb_party_words where word = '...';`

Provisional: the source, band cut-off, prompt threshold and blocklist have not been reviewed by Rika.

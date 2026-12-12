# Word Hunt (daily word search) puzzles

`words.txt` is the word list (cozy desk-life words, a few Filipino ones). Edit it, then rebuild puzzles with Node only:

    node supabase/seed/daily-word-search/generate-word-search-puzzles.mjs 365 2026 > puzzles.tsv   # count, seed

Each grid is 10 x 10 with 8 words (4 to 8 letters). Easy words run right or down only; Medium has 2 or 3 words running
backwards (left, up or a backward diagonal); Hard has 4 to 6 backwards and at least 4 diagonal. Add a level as the 4th argument
(`easy`, `medium` or `hard`). See `0126_word_hunt_reversed_words.sql` for the backwards sets. Every word occurs
exactly once in the grid (any direction), and the filler letters are checked against a short list of unkind words.
`0059_daily_word_search_puzzles.sql` loads 365 (about a year). To add more later, generate with a different seed and
turn the rows into another insert; a repeated grid is refused by the unique column.

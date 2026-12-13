type BombPartyRulesModalProps = {
  onClose: () => void;
};

/**
 * Read-only "how to play" for Bomb Party, opened from the Rules button on the play screen. Written against what the
 * server actually does (supabase/functions/bomb-party-play and _shared/bombParty.ts). The numbers are provisional
 * settings, so they are stated plainly here and not as fixed rules.
 */
export default function BombPartyRulesModal({ onClose }: BombPartyRulesModalProps) {
  return (
    <div
      style={{ position: "fixed", inset: 0, background: "rgba(61, 50, 41, 0.4)", display: "flex", alignItems: "center", justifyContent: "center", padding: "20px", zIndex: 50 }}
      onClick={onClose}
    >
      <div
        className="card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="bp-rules-title"
        style={{ maxWidth: "560px", width: "100%", maxHeight: "85vh", overflowY: "auto" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="row-between">
          <h2 id="bp-rules-title" style={{ margin: 0 }}>Bomb Party rules</h2>
          <button className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close" style={{ padding: "4px 8px" }}>
            ✕
          </button>
        </div>
        <p className="text-muted">A word game for 2 to 8 players. Pass the bomb on before the fuse runs out. The last player with lives left wins.</p>

        <div className="stack">
          <section>
            <h3>On your turn</h3>
            <p style={{ margin: 0 }}>
              The bomb shows two or three letters. Type a <strong>real word that contains those letters</strong> side by side, in that order,
              anywhere in the word (for example, "ING" is in "singing"), then press Enter. The word must be at least 3 letters long and use only the letters
              A to Z. Proper nouns aren't in the word list.
            </p>
          </section>

          <section>
            <h3>Once per game</h3>
            <p style={{ margin: 0 }}>A word can only be used once in a game, by anyone. Every word played is listed for the table.</p>
          </section>

          <section>
            <h3>The fuse</h3>
            <p style={{ margin: 0 }}>
              Each bomb has one fuse, between about 10 and 20 seconds, and it keeps burning as the bomb is passed on. If the bomb reaches you with very little fuse left, it is topped up
              to a few seconds so you always get a fair try. A wrong word costs nothing, but the fuse keeps burning, so try again.
            </p>
          </section>

          <section>
            <h3>Lives</h3>
            <p style={{ margin: 0 }}>
              Everyone starts with <strong>2 lives</strong> (3 is the most). If the fuse runs out on you, you lose a life. At zero lives you are out and can keep watching.
              After a short pause a new bomb starts with the next player.
            </p>
          </section>

          <section>
            <h3>Your checklist</h3>
            <p style={{ margin: 0 }}>
              Each word ticks off its letters on your checklist (A to Z, except Q, X and Z). Tick them all to win a life back, up to 3, then the checklist starts over.
            </p>
          </section>

          <section>
            <h3>Leaving</h3>
            <p style={{ margin: 0 }}>
              Leaving a game you are still in earns nothing and you can't rejoin. If the fuse runs out on you three turns in a row without an accepted word, the game counts that as leaving.
              If only one player is left because everyone else left, they win but get no win bonus. Everyone who stays until the end earns the finishing reward, even if they were knocked out.
            </p>
          </section>
        </div>

        <p className="text-muted t-body-sm" style={{ marginBottom: 0 }}>
          The timings, lives and word list are early settings and may change.
        </p>
      </div>
    </div>
  );
}

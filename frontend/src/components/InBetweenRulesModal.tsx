type InBetweenRulesModalProps = {
  onClose: () => void;
};

/**
 * Read-only "how to play" for In Between, opened from the Rules button on the play screen. Written against what the
 * server actually does (supabase/functions/in-between-play and _shared/inBetween.ts). The timings are provisional
 * settings, so they are stated plainly here and not as fixed rules.
 */
export default function InBetweenRulesModal({ onClose }: InBetweenRulesModalProps) {
  return (
    <div
      style={{ position: "fixed", inset: 0, background: "rgba(61, 50, 41, 0.4)", display: "flex", alignItems: "center", justifyContent: "center", padding: "20px", zIndex: 50 }}
      onClick={onClose}
    >
      <div
        className="card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ib-rules-title"
        style={{ maxWidth: "560px", width: "100%", maxHeight: "85vh", overflowY: "auto" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="row-between">
          <h2 id="ib-rules-title" style={{ margin: 0 }}>How to play In Between</h2>
          <button className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close" style={{ padding: "4px 8px" }}>
            ✕
          </button>
        </div>
        <p className="text-muted">A quick card game for 3 to 8 players. Each round you decide: deal, fold or raise.</p>

        <div className="stack">
          <section>
            <h3>Goal</h3>
            <p style={{ margin: 0 }}>Be the only player who lands the third card between your other two. The first round with exactly one such player ends the game.</p>
          </section>

          <section>
            <h3>Each round</h3>
            <p style={{ margin: 0 }}>
              Everyone still in gets two cards that only they can see. Aces are high and suits don't matter. If your two cards are the same rank
              or back to back (like 7 and 8), nothing could land between them, so the game quietly redeals you a new pair.
            </p>
          </section>

          <section>
            <h3>Deal or Fold</h3>
            <p style={{ margin: 0 }}>
              Everyone chooses at the same time, and your choice is locked once you make it. You have <strong>30 seconds</strong>.
            </p>
            <div className="stack" style={{ gap: "8px", marginTop: "8px" }}>
              <div className="row" style={{ gap: "10px" }}>
                <span className="badge badge-neutral" style={{ minWidth: "52px", justifyContent: "center" }}>Deal</span>
                <span>The game draws a third card. <strong>Strictly between</strong> your two cards wins the round. The same rank as either card, or outside them, loses and knocks you out.</span>
              </div>
              <div className="row" style={{ gap: "10px" }}>
                <span className="badge badge-neutral" style={{ minWidth: "52px", justifyContent: "center" }}>Fold</span>
                <span>A safe pass. You stay in, but you can't win this round. Nobody ever sees a folded hand.</span>
              </div>
            </div>
          </section>

          <section>
            <h3>Call and raise</h3>
            <p style={{ margin: 0 }}>
              Only at tables with a buy-in. Instead of Deal you can <strong>Raise</strong>, which also deals you in. If anyone raises, everyone else who
              dealt has <strong>20 seconds</strong> to call the highest raise or fold. Folding is always allowed here, and running out of time folds you.
              Deskbits you put in stay in the pot, even if you fold to a bigger raise or lose.
            </p>
            <p style={{ margin: "8px 0 0" }}>
              The most you can put in during a round starts at the table's buy-in and drops each round without a game winner:
              500, then 250, 100, 50, and then raising is off.
            </p>
          </section>

          <section>
            <h3>After the reveal</h3>
            <ul style={{ margin: 0, paddingLeft: "20px" }}>
              <li><strong>One player lands between:</strong> they win the game.</li>
              <li><strong>Two or more land between:</strong> everyone who lost is out and the rest play another round.</li>
              <li><strong>Nobody lands between:</strong> whoever dealt and lost is out. Players who folded stay in. If everyone dealt, nobody is out and the round replays.</li>
              <li>If only one player is left, they win.</li>
            </ul>
          </section>

          <section>
            <h3>No stalling</h3>
            <p style={{ margin: 0 }}>After 2 rounds in a row with no winner, Fold is switched off. Everyone has to deal until a round has a winner.</p>
          </section>

          <section>
            <h3>The timer and leaving</h3>
            <p style={{ margin: 0 }}>
              If time runs out, you are folded for that round (or dealt, when Fold is off). Run out of time <strong>3 rounds in a row</strong> and you
              are counted as having left. Leaving, or losing your connection for more than 2 minutes, means no rewards and no rejoining. If everyone else
              leaves, the last player wins, but a walkover earns no win bonus.
            </p>
            <p style={{ margin: "8px 0 0" }}>
              The member who started the game (or a MOD) can remove someone who has to step away. From the lobby they can join again. During a game it works like leaving, except that everything they put in the pot is returned. A raise already on the table still stands.
            </p>
          </section>

          <section>
            <h3>Rewards and the table pot</h3>
            <p style={{ margin: 0 }}>
              Everyone who stays until the end earns the usual finishing reward, even if they were knocked out early. The winner earns the win bonus.
              If the table agreed a buy-in, it is held when you press Ready and paid out when the game ends. Deskbits only, never XP.
            </p>
          </section>

          <section>
            <h3>Chat</h3>
            <p style={{ margin: 0 }}>Room chat is closed while everyone is deciding so nobody gives their cards away. It opens at each reveal.</p>
          </section>
        </div>

        <div className="row" style={{ marginTop: "20px", justifyContent: "flex-end" }}>
          <button className="btn btn-primary" onClick={onClose}>
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}

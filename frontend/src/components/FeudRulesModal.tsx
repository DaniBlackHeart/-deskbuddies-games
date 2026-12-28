type FeudRulesModalProps = {
  onClose: () => void;
};

/**
 * Read-only "how to play" reference for Family Feud, opened from a button
 * on the play screen. Written against THIS build's actual ruleset (see
 * supabase/functions/feud-play/index.ts and feud-host/index.ts) rather than
 * the TV show's rules from memory — this build has a real rebuttal step the
 * show doesn't, no point multiplier on later rounds, and a steal only needs
 * ANY remaining answer rather than specifically the top one, all of which
 * catch people off guard if they're expecting the broadcast version.
 */
export default function FeudRulesModal({ onClose }: FeudRulesModalProps) {
  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(61, 50, 41, 0.4)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "20px",
        zIndex: 50,
      }}
      onClick={onClose}
    >
      <div
        className="card"
        style={{ maxWidth: "560px", width: "100%", maxHeight: "85vh", overflowY: "auto" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="row-between">
          <h2 style={{ margin: 0 }}>How to play Family Feud</h2>
          <button className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close" style={{ padding: "4px 8px" }}>
            ✕
          </button>
        </div>
        <p className="text-muted">There's no host. The server runs every step and keeps the clock, so everyone gets the same time.</p>

        <div className="stack">
          <section>
            <h3>Goal</h3>
            <p style={{ margin: 0 }}>
              Two teams, one survey board per round. Whichever team has more points after the last question wins the main
              game and plays Fast Money. A tie goes to a tiebreaker question, played like any other round.
            </p>
          </section>

          <section>
            <h3>Face-off</h3>
            <p style={{ margin: 0 }}>
              One player from each team's line faces off each round, pair by pair. When the question shows, you have{" "}
              <strong>7 seconds to buzz in</strong>, then <strong>10 seconds to answer</strong>. Land the <strong>#1 answer</strong> and
              you win control outright. If the buzzer misses, the other player gets 10 seconds. If both miss, or nobody
              buzzes, the next pair gets a fresh 7 seconds to buzz and 10 to answer.
            </p>
          </section>

          <section>
            <h3>The rebuttal (this table's twist)</h3>
            <p style={{ margin: 0 }}>
              Land a correct answer that <em>isn't</em> the #1 one, and the other face-off player gets 10 seconds for one shot
              to beat it. Beat it and they take control instead. Miss, or run out of time, and the original answer holds.
            </p>
          </section>

          <section>
            <h3>Play or pass</h3>
            <p style={{ margin: 0 }}>
              Whoever wins the face-off chooses to play the board or pass it to the other team. There's no timer on this choice.
            </p>
          </section>

          <section>
            <h3>Playing the board</h3>
            <p style={{ margin: 0 }}>
              The team in control answers one at a time, <strong>10 seconds each</strong>, passing down the line after every
              answer. A wrong guess or a timeout is a <strong>strike</strong>. Three strikes hands the board to a steal.
            </p>
          </section>

          <section>
            <h3>Stealing</h3>
            <p style={{ margin: 0 }}>
              The other team huddles (a live chat only they can see) and then <strong>their captain, the first player in line,
              gives the final answer within 10 seconds</strong>. Any answer still left on the board steals the pot. Guess wrong
              or run out of time and the controlling team keeps it.
            </p>
          </section>

          <section>
            <h3>After each round</h3>
            <p style={{ margin: 0 }}>
              Points are awarded as soon as the round is decided. The rest of the board is then shown one answer every 5
              seconds, from the lowest-scoring answer to the highest. The full board stays up for 10 seconds, then there are
              5 seconds before the next question.
            </p>
          </section>

          <section>
            <h3>Scoring</h3>
            <p style={{ margin: 0 }}>
              Points come straight from the survey. <strong>No round is doubled or tripled</strong>, including the tiebreaker.
            </p>
          </section>

          <section>
            <h3>Fast Money</h3>
            <p style={{ margin: 0 }}>
              The team with more points has 30 seconds to choose its two players (if they don't choose, the first two in line
              play). After 5 seconds, <strong>Player 1 gets 30 seconds</strong> to answer as many of the questions as they can.
              Their answers are then shown one every 5 seconds with the points each earned. Then <strong>Player 2 gets 40
              seconds</strong>, and their answers are shown the same way. Player 2 has already seen Player 1's answers, so
              repeating one of them is rejected and you'll need to try something else.
              <strong> 200 combined points wins the grand prize.</strong>
            </p>
          </section>

          <section>
            <h3>Leaving and rewards</h3>
            <p style={{ margin: 0 }}>
              Leaving mid-game means no rewards and you can't rejoin. If a whole team leaves, the other team wins by walkover and
              earns participation only.
            </p>
            <p style={{ margin: "8px 0 0" }}>
              The member who started the game (or a MOD) can remove someone who has to step away. From the lobby they can join again. During a game their buy-in is returned and they can't rejoin. Whenever someone is gone, their turn passes to the next teammate with a fresh timer and no strike.
            </p>
          </section>

          <section>
            <h3>Answer matching</h3>
            <p style={{ margin: 0 }}>
              Answers are matched case-insensitively and ignore extra spacing, accents and punctuation, but it still needs a
              real match (plus any alternate phrasings registered for that answer).
            </p>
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

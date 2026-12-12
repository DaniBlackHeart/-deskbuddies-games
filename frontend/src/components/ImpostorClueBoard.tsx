import { Face } from "./GameRail";
import type { ImpostorClue, ImpostorParticipant } from "../types";

type ImpostorClueBoardProps = {
  clues: ImpostorClue[];
  roster: ImpostorParticipant[];
  currentTurnUserId: string | null;
};

/**
 * The public clue list every player sees on the table: one row per clue
 * (avatar, name, clue), plus a "Writing a clue…" row for whoever is up.
 * Clues accumulate across BOTH round-sets (rounds 1-4) rather than
 * resetting between them, so everything said earlier stays visible for
 * comparison. Round labels only appear once there is more than one round.
 */
export default function ImpostorClueBoard({ clues, roster, currentTurnUserId }: ImpostorClueBoardProps) {
  const find = (userId: string) => roster.find((p) => p.user_id === userId);
  const nameOf = (userId: string) => find(userId)?.profiles?.username ?? "Someone";

  const rounds = Array.from(new Set(clues.map((c) => c.round_number))).sort((a, b) => a - b);
  const showLabels = rounds.length > 1 || (rounds.length === 1 && currentTurnUserId !== null && rounds[0] > 1);

  if (rounds.length === 0 && !currentTurnUserId) {
    return <p className="hint" style={{ margin: 0 }}>Clues will appear here as each player takes their turn.</p>;
  }

  return (
    <div className="ip-clues">
      {rounds.map((round) => (
        <div key={round} className="ip-clues__round">
          {showLabels && <p className="ip-clues__label">Round {round}</p>}
          {clues
            .filter((c) => c.round_number === round)
            .map((c) => (
              <div key={`${round}-${c.user_id}`} className="ip-clue">
                <Face name={nameOf(c.user_id)} avatar={find(c.user_id)?.profiles?.avatar_url ?? null} />
                <strong className="ip-clue__name">{nameOf(c.user_id)}</strong>
                {c.timed_out ? <span className="text-muted">Didn't answer in time</span> : <span className="ip-clue__text">{c.clue_text}</span>}
              </div>
            ))}
        </div>
      ))}
      {currentTurnUserId && (
        <div className="ip-clue ip-clue--pending">
          <Face name={nameOf(currentTurnUserId)} avatar={find(currentTurnUserId)?.profiles?.avatar_url ?? null} />
          <strong className="ip-clue__name">{nameOf(currentTurnUserId)}</strong>
          <span className="text-muted">Writing a clue…</span>
        </div>
      )}
    </div>
  );
}

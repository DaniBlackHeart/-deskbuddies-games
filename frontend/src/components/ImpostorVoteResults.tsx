import { Face } from "./GameRail";
import type { ImpostorParticipant, ImpostorVoteTally } from "../types";

type ImpostorVoteResultsProps = {
  headline: string;
  roster: ImpostorParticipant[];
  tally: ImpostorVoteTally[];
  totalVotes: number;
  accusedUserId: string | null;
  /** Set only once the game is over: who the Impostor really was. */
  impostorUserId?: string | null;
};

/**
 * The vote reveal: every player's share of the accusation vote, most
 * suspected first (canvas "Round votes" list). Counts come from what the
 * server already computed; anyone nobody voted for shows 0 rather than
 * being left out. The Impostor is only labelled once the server has revealed
 * them (the game is over), never before.
 */
export default function ImpostorVoteResults({ headline, roster, tally, totalVotes, accusedUserId, impostorUserId }: ImpostorVoteResultsProps) {
  const countFor = (userId: string) => tally.find((t) => t.user_id === userId)?.count ?? 0;
  const sorted = [...roster].sort((a, b) => countFor(b.user_id) - countFor(a.user_id));

  return (
    <section className="ul-card" aria-label="Vote results">
      <h2 className="t-h2" style={{ margin: 0 }}>{headline}</h2>
      <ol className="ug-rows">
        {sorted.map((p) => {
          const count = countFor(p.user_id);
          const pct = totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0;
          const isAccused = p.user_id === accusedUserId;
          const isImpostor = !!impostorUserId && p.user_id === impostorUserId;
          return (
            <li key={p.user_id} className={"ug-row" + (isAccused ? " ug-row--win" : "")}>
              <Face name={p.profiles?.username ?? "?"} avatar={p.profiles?.avatar_url ?? null} size={32} />
              <span className="ug-row__name">{p.profiles?.username}</span>
              <span className="text-muted">
                {isImpostor ? "Impostor, " : ""}got {count} vote{count === 1 ? "" : "s"} ({pct}%)
              </span>
              {isAccused && <span className="ur-pill ur-pill--win">Accused</span>}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

// Family Feud, server-run: the one place that says "when is the next server step due?".
//
// feud-play's `advance` acts on it and get-feud-state hands the same number to the browsers, so a player's
// pacer knows when to say "something may be due". All values are server time in ms (or null when nothing is
// on a timer, for example while a team is deciding Play or Pass, which has no timer).

const ms = (v: string | null | undefined) => (v ? Date.parse(v) : null);

// Answer windows get a little grace so an answer sent in the last instant always wins over the "time's up" step.
export const ANSWER_GRACE_MS = 1_500;

export function feudDueMs(session: any, round: any | null): number | null {
  switch (session.status) {
    case "starting":
      return ms(session.countdown_ends_at);
    case "live":
    case "tiebreaker": {
      if (!round) return null;
      switch (round.status) {
        case "faceoff":
          if (round.face_off_buzz_user_id || round.face_off_singleton_user_id) {
            const d = ms(round.face_off_deadline);
            return d === null ? null : d + ANSWER_GRACE_MS;
          }
          return ms(round.buzz_deadline) === null ? null : (ms(round.buzz_deadline) as number) + ANSWER_GRACE_MS;
        case "faceoff_decision":
          return null; // Play or Pass has no timer
        case "board":
        case "steal": {
          const d = ms(round.current_turn_deadline);
          return d === null ? null : d + ANSWER_GRACE_MS;
        }
        case "reveal":
          return ms(round.reveal_next_at);
        case "complete":
          return ms(round.next_round_at);
        default:
          return null;
      }
    }
    case "fastmoney_pick":
    case "fastmoney_setup":
    case "fastmoney_p1_reveal":
    case "fastmoney_p2_reveal":
      return ms(session.phase_ends_at);
    case "fastmoney_p1": {
      const d = ms(session.fastmoney_p1_deadline);
      return d === null ? null : d + ANSWER_GRACE_MS;
    }
    case "fastmoney_p2": {
      const d = ms(session.fastmoney_p2_deadline);
      return d === null ? null : d + ANSWER_GRACE_MS;
    }
    default:
      return null;
  }
}

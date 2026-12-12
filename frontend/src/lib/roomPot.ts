// The table pot's options, mirrored from supabase/functions/_shared/roomPot.ts (the server is the one that enforces them).
// Provisional values from Debbie_Game_Payouts_and_Pot_Proposal_2026-12-12.md; not approved policy.

export const POT_LADDER = [0, 50, 100, 250, 500] as const;
export const POT_MIN_PLAYERS = 3;
export const TOP3_MIN_PLAYERS = 4;
export type PotPayoutMode = "winner" | "top3";

/** Players needed before the game can start, given the game's own minimum and the pot. */
export function playersNeeded(base: number, buyin: number, payout: PotPayoutMode): number {
  if (buyin <= 0) return base;
  return Math.max(base, payout === "top3" ? TOP3_MIN_PLAYERS : POT_MIN_PLAYERS);
}

export function formatDeskbits(n: number): string {
  return n.toLocaleString("en-US");
}

// Table pot for the party games (deskbits only, never XP).
//
// Rules (provisional, from Debbie_Game_Payouts_and_Pot_Proposal_2026-12-12.md; nothing here is approved policy):
//   - Buy-in ladder below. Default is Free (0), so the pot is opt-in.
//   - A pot needs POT_MIN_PLAYERS or more players to start. "Top 3 split" needs TOP3_MIN_PLAYERS or more.
//   - Pressing Ready takes the buy-in from the wallet. Un-ready, leaving the lobby, a changed pot or a
//     cancelled game gives it back.
//   - Zero-sum, no fee: the winners receive exactly what the players put in.
//   - Left mid-game: the stake stays in the pot (forfeited). Walkover, nobody scored, cancelled or idle: everyone is refunded.
//   - Ties share the combined shares of the places they fill, rounded down. Any remainder goes to first place.
//
// The money moves in SQL (pot_hold / pot_release / pot_settle in migration 0119). This file only decides
// who gets how much, from data the server read itself.

import { getAdminClient } from "./utils.ts";

type Admin = ReturnType<typeof getAdminClient>;

export const POT_LADDER = [0, 50, 100, 250, 500] as const;
export const POT_MIN_PLAYERS = 3;
export const TOP3_MIN_PLAYERS = 4;
export const TOP3_SHARES = [60, 30, 10] as const;
export type PotPayout = "winner" | "top3";

export type PotHoldResult = "held" | "already_held" | "insufficient" | "closed" | "not_member" | "error";

export async function holdStake(admin: Admin, game: string, sessionId: string, userId: string, amount: number): Promise<PotHoldResult> {
  const { data, error } = await admin.rpc("pot_hold", { p_game: game, p_session: sessionId, p_user: userId, p_amount: amount });
  if (error) {
    console.error("pot_hold failed", error.message);
    return "error";
  }
  return (data?.status ?? "error") as PotHoldResult;
}

export async function releaseStake(admin: Admin, sessionId: string, userId: string) {
  const { error } = await admin.rpc("pot_release", { p_session: sessionId, p_user: userId });
  if (error) console.error("pot_release failed", error.message);
}

export async function refundAll(admin: Admin, sessionId: string) {
  const { error } = await admin.rpc("pot_refund_all", { p_session: sessionId });
  if (error) console.error("pot_refund_all failed", error.message);
}

export async function forfeitStake(admin: Admin, sessionId: string, userId: string) {
  const { error } = await admin.rpc("pot_forfeit", { p_session: sessionId, p_user: userId });
  if (error) console.error("pot_forfeit failed", error.message);
}

/** Who gets what. `board` is the final standings of the players who stayed (any order). Pure: no database. */
export function computePayouts(
  potTotal: number,
  mode: PotPayout,
  board: { user_id: string; score: number }[]
): { user_id: string; amount: number }[] {
  if (potTotal <= 0 || board.length === 0) return [];
  const sorted = [...board].sort((a, b) => b.score - a.score || a.user_id.localeCompare(b.user_id));

  // Groups of tied players, best score first.
  const groups: { user_id: string; score: number }[][] = [];
  for (const p of sorted) {
    const last = groups[groups.length - 1];
    if (last && last[0].score === p.score) last.push(p);
    else groups.push([p]);
  }

  const useTop3 = mode === "top3" && board.length >= TOP3_MIN_PLAYERS;
  const shares = useTop3 ? [...TOP3_SHARES] : [100];

  const amounts = new Map<string, number>();
  let place = 0; // places used so far
  for (const g of groups) {
    if (place >= shares.length) break;
    let pct = 0;
    for (let i = 0; i < g.length; i++) pct += shares[place + i] ?? 0;
    place += g.length;
    const groupAmount = Math.floor((potTotal * pct) / 100);
    const each = Math.floor(groupAmount / g.length);
    for (const p of g) amounts.set(p.user_id, each);
  }

  // Remainder (from rounding down) goes to first place, so the payouts always add up to the pot exactly.
  const paid = [...amounts.values()].reduce((a, b) => a + b, 0);
  const first = groups[0][0].user_id;
  amounts.set(first, (amounts.get(first) ?? 0) + (potTotal - paid));

  return [...amounts.entries()].filter(([, amount]) => amount > 0).map(([user_id, amount]) => ({ user_id, amount }));
}

export type PotSummary = {
  buyin: number;
  payout: PotPayout;
  total: number;                     // what is in the pot now (held and forfeited stakes)
  paid_out: { user_id: string; amount: number }[]; // filled once settled
  settled: boolean;
  refunded: boolean;
};

/** Reads the pot's state for a session. Public to everyone in the room (the buy-in is shown at the table). */
export async function readPot(admin: Admin, sessionId: string, buyin: number, payout: PotPayout): Promise<PotSummary> {
  const { data } = await admin.from("game_pot_stakes").select("user_id, amount, status, payout").eq("session_id", sessionId);
  const rows = data ?? [];
  const open = rows.filter((r: any) => r.status === "held" || r.status === "forfeited");
  const paidRows = rows.filter((r: any) => r.status === "paid" || r.status === "lost");
  const settled = paidRows.length > 0;
  const total = settled
    ? paidRows.reduce((a: number, r: any) => a + r.amount, 0)
    : open.reduce((a: number, r: any) => a + r.amount, 0);
  return {
    buyin,
    payout,
    total,
    paid_out: paidRows.filter((r: any) => r.payout > 0).map((r: any) => ({ user_id: r.user_id, amount: r.payout })),
    settled,
    refunded: !settled && open.length === 0 && rows.some((r: any) => r.status === "refunded"),
  };
}

/**
 * Called once a game has ended. `board` is the standings of the players who stayed to the end, or null when the
 * game did not end in a real result (cancelled, idle, walkover, nobody scored): then everybody is refunded.
 * Safe to call more than once: a settled or refunded pot has nothing left to move.
 */
export async function settleOrRefund(
  admin: Admin,
  sessionId: string,
  mode: PotPayout,
  board: { user_id: string; score: number }[] | null
) {
  const { data: open } = await admin
    .from("game_pot_stakes")
    .select("user_id, amount, status")
    .eq("session_id", sessionId)
    .in("status", ["held", "forfeited"]);
  if (!open || open.length === 0) return;

  const real = board !== null && board.length >= 2 && board.some((p) => p.score > 0);
  if (!real) {
    await refundAll(admin, sessionId);
    return;
  }

  // Only players who still hold a stake (stayed to the end) can win it.
  const holders = new Set(open.filter((s: any) => s.status === "held").map((s: any) => s.user_id));
  const eligible = board!.filter((p) => holders.has(p.user_id));
  if (eligible.length < 2) {
    await refundAll(admin, sessionId);
    return;
  }
  const total = open.reduce((a: number, s: any) => a + s.amount, 0);
  const payouts = computePayouts(total, mode, eligible);
  const { error } = await admin.rpc("pot_settle", { p_session: sessionId, p_payouts: payouts });
  if (error) console.error("pot_settle failed", error.message);
}

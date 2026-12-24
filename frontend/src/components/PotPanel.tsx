import { POT_LADDER, POT_MIN_PLAYERS, TOP3_MIN_PLAYERS, formatDeskbits, type PotPayoutMode } from "../lib/roomPot";
import type { RoomPot } from "../types";

// The "Table pot" panel of the room rail (canvas "Room rail"). Deskbits only; it never pays XP. Amounts and the
// payout options are provisional configuration, set on the server. Spectator predictions are not built yet, so they
// are not drawn here.

export default function PotPanel({
  phase,
  buyin,
  payout,
  heldTotal,
  readyCount,
  canEdit,
  busy,
  onChange,
  pot,
  names,
  myId,
  myStake,
  team = false,
  sideLabel = "team",
}: {
  phase: "lobby" | "play" | "over";
  buyin: number;
  payout: PotPayoutMode;
  heldTotal?: number;
  readyCount?: number;
  canEdit?: boolean;
  busy?: boolean;
  onChange?: (buyin: number, payout: PotPayoutMode) => void;
  pot?: RoomPot | null;
  names?: Record<string, string>;
  myId?: string;
  myStake?: { amount: number; status: string; payout: number } | null;
  /** Team games (Family Feud): the winning team splits the pot equally, so there is no payout choice. */
  team?: boolean;
  /** What to call the winning group in the text: "team" (Feud) or "side" (Impostor WHO?). */
  sideLabel?: "team" | "side";
}) {
  const idx = Math.max(0, (POT_LADDER as readonly number[]).indexOf(buyin));
  const title = phase === "lobby" ? "Table pot" : phase === "over" ? "Payouts" : "Table pot";

  return (
    <section className="ur-panel" aria-labelledby="ur-pot-h">
      <div className="ur-panel__head">
        <h2 className="ur-panel__title" id="ur-pot-h">{title}</h2>
      </div>

      {phase === "lobby" && (
        <>
          <p className="text-muted t-body-sm" style={{ margin: 0 }}>
            Everyone agrees on a buy-in before the game starts. Pressing Ready means you accept it, and it is held from your wallet until the game ends.
          </p>
          {canEdit ? (
            <>
              <div className="ur-pot__step">
                <button type="button" className="btn btn-secondary btn-sm" aria-label="Lower buy-in" disabled={busy || idx === 0} onClick={() => onChange?.(POT_LADDER[idx - 1], payout)}>−</button>
                <span className="ur-pot__amt" aria-live="polite">{buyin === 0 ? "Free" : `${formatDeskbits(buyin)} deskbits`}</span>
                <button type="button" className="btn btn-secondary btn-sm" aria-label="Raise buy-in" disabled={busy || idx === POT_LADDER.length - 1} onClick={() => onChange?.(POT_LADDER[idx + 1], payout)}>+</button>
              </div>
              {buyin > 0 && !team && (
                <div role="group" aria-label="Payout" className="ur-pot__seg">
                  <button type="button" className={"btn btn-sm " + (payout === "winner" ? "btn-primary" : "btn-secondary")} aria-pressed={payout === "winner"} disabled={busy} onClick={() => onChange?.(buyin, "winner")}>Winner takes all</button>
                  <button type="button" className={"btn btn-sm " + (payout === "top3" ? "btn-primary" : "btn-secondary")} aria-pressed={payout === "top3"} disabled={busy} onClick={() => onChange?.(buyin, "top3")}>Top 3 split</button>
                </div>
              )}
            </>
          ) : (
            <p style={{ margin: 0, fontWeight: 800 }}>
              {buyin === 0 ? "Free: no buy-in" : `${formatDeskbits(buyin)} deskbits · ${team ? `Winning ${sideLabel} splits it` : payout === "top3" ? "Top 3 split" : "Winner takes all"}`}
            </p>
          )}
          {buyin > 0 && (
            <>
              <p className="text-muted t-body-sm" style={{ margin: 0 }}>
                {team
                  ? `The winning ${sideLabel} splits the whole pot equally. Needs ${POT_MIN_PLAYERS} or more players.`
                  : payout === "top3"
                    ? `Example split: 60% / 30% / 10%. Needs ${TOP3_MIN_PLAYERS} or more players.`
                    : `The winner takes the whole pot. Needs ${POT_MIN_PLAYERS} or more players.`}
              </p>
              <p style={{ margin: 0, fontWeight: 700 }}>
                {formatDeskbits(heldTotal ?? 0)} held so far · {readyCount ?? 0} ready
              </p>
            </>
          )}
          {canEdit && <p className="text-muted t-body-sm" style={{ margin: 0 }}>Changing the pot gives every buy-in back and resets Ready for everyone. Only the member who started the game can change it.</p>}
          {!canEdit && <p className="text-muted t-body-sm" style={{ margin: 0 }}>The member who started the game sets the pot.</p>}
        </>
      )}

      {phase === "play" && (
        buyin > 0 ? (
          <>
            <p style={{ margin: 0, fontWeight: 800 }}>{formatDeskbits(pot?.total ?? heldTotal ?? 0)} deskbits · locked</p>
            <p className="text-muted t-body-sm" style={{ margin: 0 }}>
              {team ? `The winning ${sideLabel} splits it equally.` : payout === "top3" ? "Top 3 split (60 / 30 / 10)." : "Winner takes all."} Leaving early forfeits your buy-in into the pot.
            </p>
          </>
        ) : (
          <p className="text-muted t-body-sm" style={{ margin: 0 }}>No pot at this table.</p>
        )
      )}

      {phase === "over" && (
        buyin <= 0 ? (
          <p className="text-muted t-body-sm" style={{ margin: 0 }}>No pot at this table.</p>
        ) : pot?.settled ? (
          <>
            {pot.paid_out.map((p) => (
              <p key={p.user_id} style={{ margin: 0, display: "flex", justifyContent: "space-between", gap: 8 }}>
                <span style={{ fontWeight: 700 }}>{names?.[p.user_id] ?? "Player"}{p.user_id === myId ? " (you)" : ""}</span>
                <span>+{formatDeskbits(p.amount)}</span>
              </p>
            ))}
            {myStake && myStake.status !== "refunded" && (
              <p className="text-muted t-body-sm" style={{ margin: 0 }}>
                Your result: {myStake.payout - myStake.amount >= 0 ? "+" : "−"}{formatDeskbits(Math.abs(myStake.payout - myStake.amount))} deskbits after the {formatDeskbits(myStake.amount)} you put in.
              </p>
            )}
          </>
        ) : pot?.refunded || myStake?.status === "refunded" ? (
          <p style={{ margin: 0 }}>The pot was refunded. Everyone got their buy-in back.</p>
        ) : (
          <p className="text-muted t-body-sm" style={{ margin: 0 }}>Settling the pot…</p>
        )
      )}
    </section>
  );
}

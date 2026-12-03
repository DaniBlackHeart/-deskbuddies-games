import { useCallback, useEffect, useRef, useState } from "react";
import { invokeFunction } from "./supabaseClient";

// "I sent my support" (migration 0108). The member's own list holds amount, date, board choice and status only:
// the reference, screenshot and note go to the team and never come back here.
export type ClaimStatus = "waiting" | "confirmed" | "unmatched";
export type Claim = { id: string; amount: number; at: string; board: "named" | "unnamed"; status: ClaimStatus };
export type ClaimInput = { amount: number; reference: string; board: "named" | "unnamed"; note: string; proofBase64: string };

export function useSupportClaims() {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Claim[]>([]);
  const [loaded, setLoaded] = useState(false);
  const alive = useRef(true);

  const reload = useCallback(async () => {
    const { data } = await invokeFunction<{ open: boolean; rows: Claim[] }>("support-claim", { action: "mine" });
    if (!alive.current) return;
    if (data) { setOpen(!!data.open); setRows(data.rows ?? []); }
    setLoaded(true);
  }, []);

  useEffect(() => {
    alive.current = true;
    void reload();
    return () => { alive.current = false; };
  }, [reload]);

  /** Returns null on success, or a plain message. The request id makes a double tap count once. */
  const submit = useCallback(async (input: ClaimInput, requestId: string): Promise<string | null> => {
    const { data, error } = await invokeFunction<{ rows: Claim[] }>("support-claim", {
      action: "submit", amount: input.amount, reference: input.reference, board: input.board, note: input.note,
      request_id: requestId, proof_b64: input.proofBase64,
    });
    if (error) return error;
    if (alive.current && data) setRows(data.rows ?? []);
    return null;
  }, []);

  return { open, rows, loaded, reload, submit };
}

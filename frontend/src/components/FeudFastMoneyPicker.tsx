import { useState } from "react";
import type { FeudParticipant } from "../types";

// The Fast Money team's 30 seconds to choose its two players. Any teammate can lock the choice in; the
// first valid choice wins, and if time runs out the server picks the first two in line.
export default function FeudFastMoneyPicker({
  roster,
  selfId,
  onPick,
}: {
  roster: FeudParticipant[];
  selfId: string | undefined;
  onPick: (player1Id: string, player2Id: string) => Promise<string | null>;
}) {
  const [first, setFirst] = useState<string>(roster[0]?.user_id ?? "");
  const [second, setSecond] = useState<string>(roster[1]?.user_id ?? roster[0]?.user_id ?? "");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const same = first === second && roster.length > 1;
  const options = roster.map((p) => (
    <option key={p.user_id} value={p.user_id}>
      {p.profiles?.username}
      {p.user_id === selfId ? " (you)" : ""}
    </option>
  ));
  return (
    <div className="stack" style={{ textAlign: "left", maxWidth: 360, margin: "12px auto 0" }}>
      <label className="t-body-sm">
        Player 1 (30 seconds)
        <select value={first} onChange={(e) => setFirst(e.target.value)} style={{ width: "100%", padding: 8 }}>
          {options}
        </select>
      </label>
      <label className="t-body-sm">
        Player 2 (40 seconds)
        <select value={second} onChange={(e) => setSecond(e.target.value)} style={{ width: "100%", padding: 8 }}>
          {options}
        </select>
      </label>
      {same && <p className="error-text" style={{ margin: 0 }}>Pick two different players.</p>}
      {err && <p className="error-text" style={{ margin: 0 }}>{err}</p>}
      <button
        className="btn btn-primary"
        disabled={busy || same || !first || !second}
        onClick={async () => {
          setBusy(true);
          setErr(null);
          const message = await onPick(first, second);
          setBusy(false);
          if (message) setErr(message);
        }}
      >
        {busy ? "Saving…" : "Lock in players"}
      </button>
      <p className="hint" style={{ margin: 0 }}>If time runs out, the first two on your team play.</p>
    </div>
  );
}

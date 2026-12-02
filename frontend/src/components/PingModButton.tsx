import { useState } from "react";
import { invokeFunction } from "../lib/supabaseClient";
import type { LiveGameRow } from "../lib/useLiveGames";

// "This game looks stuck": sends a short note to the staff inbox (A Note for Debbie, kind
// "something broke") naming the game, so a Mod can look at it and clear it from the MOD
// dashboard if needed. It uses the same daily limit as any other note, and sends nothing
// from the member's own data beyond their name (the inbox shows who sent it).

export default function PingModButton({ gameTitle, row }: { gameTitle: string; row: LiveGameRow }) {
  const [state, setState] = useState<"idle" | "sending" | "sent" | "limit" | "error">("idle");

  async function ping() {
    setState("sending");
    const body =
      `Stuck game: ${gameTitle} looks stuck. It is "${row.status}" with ${row.player_count} ` +
      `${row.player_count === 1 ? "player" : "players"}, started ${new Date(row.created_at).toLocaleTimeString()}. ` +
      `(Game reference ${row.session_id.slice(0, 8)}.)`;
    const { data, error } = await invokeFunction("note-for-debbie", {
      action: "send",
      kind: "broke",
      page: "Reality Break",
      body,
      reply_ok: true,
    });
    if (error) {
      setState("error");
      return;
    }
    setState(data?.status === "limit" ? "limit" : "sent");
  }

  if (state === "sent") return <span className="hint">Thanks! A Mod will take a look.</span>;
  if (state === "limit") return <span className="hint">You've sent a few notes today already. Try again tomorrow, or message a Mod on Discord.</span>;
  return (
    <span>
      <button type="button" className="btn btn-ghost btn-sm" disabled={state === "sending"} onClick={ping}>
        {state === "sending" ? "Sending…" : "Game stuck? Ping a Mod"}
      </button>
      {state === "error" && (
        <span className="hint" role="alert" style={{ marginLeft: "8px" }}>
          Couldn't send that. Please try again.
        </span>
      )}
    </span>
  );
}

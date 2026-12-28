// Who may remove a player from a party-game table: the member who started the game, or a MOD. Once play has begun
// the starter must still be seated (in the lobby they may not be, e.g. before picking a team).
// Shared by the party games. Each game does the removal itself, so its turn order and cards stay correct.

export type RemoveCheck =
  | { ok: true; status: string }
  | { ok: false; code: number; error: string };

export async function checkRemove(
  admin: any,
  tables: { sessions: string; participants: string },
  opts: { sessionId: string; actorId: string; isMod: boolean; targetId: unknown },
): Promise<RemoveCheck> {
  const { sessionId, actorId, isMod, targetId } = opts;
  if (typeof targetId !== "string" || !targetId) return { ok: false, code: 400, error: "Choose a player to remove" };
  if (targetId === actorId) return { ok: false, code: 400, error: "To leave, use Leave game instead" };

  const { data: session } = await admin.from(tables.sessions).select("status, host_id").eq("id", sessionId).maybeSingle();
  if (!session) return { ok: false, code: 404, error: "Game not found" };
  if (session.status === "ended") return { ok: false, code: 409, error: "This game has ended" };

  const { data: seats } = await admin.from(tables.participants).select("user_id, abandoned_at").eq("session_id", sessionId);
  const seated = (id: string) => (seats ?? []).some((s: any) => s.user_id === id && !s.abandoned_at);
  const inLobby = session.status === "lobby" || session.status === "starting";
  if (!isMod && !(session.host_id === actorId && (inLobby || seated(actorId)))) {
    return { ok: false, code: 403, error: "Only the member who started this game can remove players" };
  }
  if (!seated(targetId)) return { ok: false, code: 409, error: "That player isn't in this game any more" };
  return { ok: true, status: session.status };
}

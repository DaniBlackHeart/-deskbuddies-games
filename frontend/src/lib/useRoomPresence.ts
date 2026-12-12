import { useEffect, useMemo, useState } from "react";
import { supabase } from "./supabaseClient";

// Who is in the room right now, for the "Watching" list. Everyone who has the room open announces themselves on a
// presence channel, as a player or a watcher. It is display only: nothing is decided from it. The server decides who may
// play, speak or win.

export type PresenceUser = { id: string; name: string; avatar: string | null; role: "player" | "watcher" };

export function useRoomPresence(game: string, sessionId: string | undefined, self: PresenceUser | null): PresenceUser[] {
  const [users, setUsers] = useState<PresenceUser[]>([]);
  const selfKey = self ? `${self.id}|${self.role}|${self.name}|${self.avatar ?? ""}` : "";

  useEffect(() => {
    if (!sessionId || !self) return;
    const channel = supabase.channel(`room-presence-${game}-${sessionId}`, { config: { presence: { key: self.id } } });
    channel
      .on("presence", { event: "sync" }, () => {
        const state = channel.presenceState() as Record<string, PresenceUser[]>;
        const list: PresenceUser[] = [];
        for (const key of Object.keys(state)) {
          const entry = state[key]?.[0];
          if (entry && entry.id) list.push({ id: entry.id, name: entry.name, avatar: entry.avatar ?? null, role: entry.role === "watcher" ? "watcher" : "player" });
        }
        setUsers(list);
      })
      .subscribe(async (status: string) => {
        if (status === "SUBSCRIBED") await channel.track({ id: self.id, name: self.name, avatar: self.avatar, role: self.role });
      });
    return () => {
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game, sessionId, selfKey]);

  return useMemo(() => users, [users]);
}

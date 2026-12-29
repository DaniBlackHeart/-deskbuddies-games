import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabaseClient";
import { useAuth } from "../contexts/AuthContext";
import { useNewsUnseenCount } from "./useWhatsNew";

// The member's own notifications. Reading goes through row-level security (own rows only);
// marking read goes through the notifications Edge Function. The unread count always comes
// from the server, never from the list on screen.

export type NotifKind = "sticky" | "earned" | "reminder" | "social" | "news";
// What a notification opens as a pop-up. Written by the server only; null means it is a plain list item.
export type NotifReveal = "stamp" | "buddy" | "level_up" | "trophy";
export interface Notif {
  id: string;
  kind: NotifKind;
  reveal: NotifReveal | null;
  meta: Record<string, unknown>;
  title: string;
  body: string | null;
  href: string | null;
  created_at: string;
  read_at: string | null;
}

// Anything that changes the member's notifications (a new one arrives, one is marked read) calls
// this, so the bell badge, the list and the pop-up layer all refresh from the server.
const CHANGED = "debbie:notifications-changed";
export function announceNotificationsChanged() {
  window.dispatchEvent(new Event(CHANGED));
}

// Runs `onChange` when the member's own notifications change: live from Realtime (row-level security
// means only their own rows arrive), and from announceNotificationsChanged() in this tab.
export function onNotificationsChanged(userId: string | undefined, onChange: () => void): () => void {
  window.addEventListener(CHANGED, onChange);
  let channel: ReturnType<typeof supabase.channel> | null = null;
  if (userId) {
    channel = supabase
      .channel(`notifications-${userId}-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "notifications", filter: `user_id=eq.${userId}` }, onChange)
      .subscribe();
  }
  return () => {
    window.removeEventListener(CHANGED, onChange);
    if (channel) void supabase.removeChannel(channel);
  };
}

// Marks notifications read through the Edge Function (the browser cannot write them).
export async function markNotificationsRead(ids: string[]): Promise<void> {
  try {
    await Promise.all(ids.map((id) => supabase.functions.invoke("notifications", { body: { action: "mark_read", id } })));
  } catch {
    /* the next load shows the real state */
  }
  announceNotificationsChanged();
}

export function useUnreadCount(): number {
  const [n, setN] = useState(0);
  const news = useNewsUnseenCount(); // live What's new posts not opened yet, counted in this browser only
  const { profile } = useAuth();
  const userId = profile?.id;
  useEffect(() => {
    let live = true;
    const load = async () => {
      try {
        const { count, error } = await supabase.from("notifications").select("id", { count: "exact", head: true }).is("read_at", null);
        if (error) throw error;
        if (live) setN(count ?? 0);
      } catch {
        if (live) setN(0); // unknown: show no badge
      }
    };
    void load();
    const off = onNotificationsChanged(userId, () => void load());
    return () => { live = false; off(); };
  }, [userId]);
  return n + news;
}

export function useNotifications() {
  const [items, setItems] = useState<Notif[] | null>(null);
  const [failed, setFailed] = useState(false);

  const { profile } = useAuth();
  const userId = profile?.id;

  const load = useCallback(async (silent = false) => {
    setFailed(false);
    if (!silent) setItems(null);
    try {
      const { data, error } = await supabase
        .from("notifications")
        .select("id,kind,reveal,meta,title,body,href,created_at,read_at")
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) throw error;
      setItems((data ?? []) as Notif[]);
    } catch {
      if (!silent) setFailed(true);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  // New ones arrive live, without the list flashing back to loading.
  useEffect(() => onNotificationsChanged(userId, () => void load(true)), [userId, load]);

  const markRead = useCallback(async (id: string) => {
    setItems((cur) => cur && cur.map((n) => (n.id === id && !n.read_at ? { ...n, read_at: new Date().toISOString() } : n)));
    try {
      await supabase.functions.invoke("notifications", { body: { action: "mark_read", id } });
      announceNotificationsChanged();
    } catch {
      /* the next load shows the real state */
    }
  }, []);

  const markAll = useCallback(async () => {
    try {
      const { data, error } = await supabase.functions.invoke("notifications", { body: { action: "mark_all_read" } });
      if (error || (data as { status?: string })?.status !== "ok") throw error ?? new Error("failed");
      const now = new Date().toISOString();
      setItems((cur) => cur && cur.map((n) => (n.read_at ? n : { ...n, read_at: now })));
      announceNotificationsChanged();
      return true;
    } catch {
      return false;
    }
  }, []);

  return { items, failed, reload: () => load(), markRead, markAll };
}

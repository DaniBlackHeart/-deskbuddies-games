import { useEffect, useRef, useState } from "react";
import { supabase, invokeFunction } from "../lib/supabaseClient";

// Room chat panel for the party games' rail (canvas "Room rail"). Players and spectators share one chat; messages from
// spectators carry a "watching" tag. The server decides who may speak and when (see supabase/functions/room-chat):
// this panel only shows its answer. Chat is paused while a question timer runs and clears after the game.

type Msg = { id: string; user_id: string; username: string; body: string; as_watcher: boolean; created_at: string };

export default function RoomChat({
  game,
  sessionId,
  locked,
  lockNote,
  clearNote,
  canSend = true,
}: {
  game: "trivia" | "uno" | "feud" | "impostor" | "wheel" | "rebus" | "in_between" | "bomb_party";
  sessionId: string;
  locked: boolean;
  /** What to say while the chat is locked (defaults to the timer wording used by Trivia). */
  lockNote?: string;
  clearNote: string;
  canSend?: boolean;
}) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    setMsgs([]);
    (async () => {
      const { data } = await supabase
        .from("room_messages")
        .select("id, user_id, body, as_watcher, created_at, profiles(username)")
        .eq("game", game)
        .eq("session_id", sessionId)
        .order("created_at", { ascending: false })
        .limit(50);
      if (cancelled || !data) return;
      const rows = (data as unknown as (Omit<Msg, "username"> & { profiles: { username: string } | null })[]).map((m) => ({
        id: m.id,
        user_id: m.user_id,
        body: m.body,
        as_watcher: m.as_watcher,
        created_at: m.created_at,
        username: m.profiles?.username ?? "Someone",
      }));
      setMsgs((prev) => {
        const known = new Set(prev.map((m) => m.id));
        return [...rows.reverse().filter((m) => !known.has(m.id)), ...prev].slice(-50);
      });
    })();
    const channel = supabase
      .channel(`room-chat-${game}-${sessionId}`)
      .on("broadcast", { event: "message" }, ({ payload }: { payload: Msg }) => {
        setMsgs((prev) => (prev.some((m) => m.id === payload.id) ? prev : [...prev, payload].slice(-50)));
      })
      .subscribe();
    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [game, sessionId]);

  // Keep the newest message in view, but only while the reader is already at the bottom. Someone scrolled up to read
  // older messages is not yanked back down every time a new one arrives.
  const atBottom = useRef(true);
  const onListScroll = () => {
    const el = listRef.current;
    if (el) atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  };
  useEffect(() => {
    const el = listRef.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [msgs.length]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!text || sending || locked) return;
    setSending(true);
    setError(null);
    const { error: err } = await invokeFunction("room-chat", { game, session_id: sessionId, body: text });
    setSending(false);
    if (err) {
      setError(err);
      return;
    }
    setDraft("");
  }

  return (
    <section className="ur-panel" aria-labelledby="ur-chat-h">
      <div className="ur-panel__head">
        <h2 className="ur-panel__title" id="ur-chat-h">Room chat</h2>
        <span className="text-muted t-body-sm">{clearNote}</span>
      </div>
      <div className="ur-chat__list" ref={listRef} onScroll={onListScroll} tabIndex={0} role="log" aria-live="polite" aria-label="Room chat messages, scrollable">
        {msgs.length === 0 && <p className="text-muted t-body-sm" style={{ margin: 0 }}>No messages yet.</p>}
        {msgs.map((m) => (
          <p key={m.id} className="ur-chat__msg">
            <strong>{m.username}</strong>
            {m.as_watcher && <span className="ur-pill ur-pill--muted ur-chat__tag">watching</span>}{" "}
            <span>{m.body}</span>
          </p>
        ))}
      </div>
      {locked && <p className="text-muted t-body-sm" role="status" style={{ margin: 0 }}>{lockNote ?? "Chat is paused while the timer runs. It opens again between rounds."}</p>}
      {canSend && !locked && (
        <form className="ur-chat__form" onSubmit={send}>
          <input
            type="text"
            aria-label="Message"
            placeholder="Say something"
            value={draft}
            maxLength={200}
            onChange={(e) => setDraft(e.target.value)}
          />
          <button type="submit" className="btn btn-secondary btn-sm" disabled={sending || !draft.trim()}>Send</button>
        </form>
      )}
      {error && <p className="error-text t-body-sm" role="alert" style={{ margin: 0 }}>{error}</p>}
    </section>
  );
}

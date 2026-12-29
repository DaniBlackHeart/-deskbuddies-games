import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "./supabaseClient";
import { useAuth } from "../contexts/AuthContext";
import type { PixelIconName } from "../components/PixelIcon";

// What's new, member side. The posts are written by Admins (Admin > What's new posts, table news_posts). Row-level
// security hands a member only the posts that are live right now, so nothing here decides what is live.
//
// Which posts a member has looked at is remembered in THIS browser only (localStorage, per signed-in member):
//   "seen"   = they opened the What's new page (clears the bell count and the "New" tags),
//   "popped" = the check-in pop-up already showed it (so it never opens twice).
// That is a convenience, not a record: another browser or device shows the posts as new again. Nothing is sent to the server.

export type NewsPost = {
  id: string;
  title: string;
  message: string;
  opens: string;
  icon: string;
  banner: string | null;
  pinned: boolean;
  starts_at: string | null;
  published_at: string | null;
};

// Where a post's "Open" link goes. The list of keys is fixed by the news_posts table.
export const NEWS_OPENS: Record<string, { to: string; label: string }> = {
  home: { to: "/", label: "Home" },
  buddy_calendar: { to: "/events", label: "Buddy Calendar" },
  games: { to: "/games", label: "Games" },
  boards: { to: "/boards", label: "Buddy Boards" },
  desk_finds: { to: "/deskfinds", label: "Desk Finds" },
  common_room: { to: "/common-room", label: "The Common Room" },
  keep_the_desk_lit: { to: "/keep-the-desk-lit", label: "Keep the Desk Lit" },
  thank_you_board: { to: "/thank-you-board", label: "The Thank-You Board" },
  buddybook: { to: "/buddybook", label: "Buddybook" },
  my_desk: { to: "/my-desk", label: "My Desk" },
  notifications: { to: "/notifications", label: "Notifications" },
};

// The pictures an Admin can pick (files in public/news-banners/, drawn from the locked icons; migration 0150 holds the same keys).
// The words are the picture's alt text, so someone using a screen reader knows what is shown.
export const NEWS_BANNERS: { key: string; label: string; alt: string }[] = [
  { key: "welcome", label: "Welcome (a desk)", alt: "A desk with a coin, a flame and a small level badge, with confetti" },
  { key: "games", label: "Games", alt: "Three game tiles: Brain Breaks grid, In Between cards and a Bomb Party bomb" },
  { key: "today", label: "Today", alt: "A calendar, a stopwatch and a speech bubble, with coins" },
  { key: "weekly", label: "Weekly Wins", alt: "A checklist, a medal and a flag" },
  { key: "levels", label: "Levels", alt: "A staircase rising to a gold step, a level badge and a gem" },
  { key: "updates", label: "Updates", alt: "A leaderboard, an envelope and a calendar" },
];
export function newsBanner(key: string | null | undefined): { src: string; alt: string } | null {
  const b = NEWS_BANNERS.find((x) => x.key === key);
  return b ? { src: `/news-banners/${b.key}.png`, alt: b.alt } : null;
}

// A long post is shown short first: its first paragraph, with a way to read the rest.
export function newsSplit(message: string): { first: string; more: boolean } {
  const parts = message.split(/\n{2,}/);
  return { first: parts[0] ?? "", more: parts.length > 1 };
}

// A short plain-text line for a list row: the first paragraph with the marks taken off.
export function newsExcerpt(message: string): string {
  const first = (message.split(/\n{2,}/)[0] ?? "").split("\n").filter((l) => !/^\s*-\s+/.test(l)).join(" ");
  return first.replace(/\[([^\]\n]+)\]\([^)\s]+\)/g, "$1").replace(/\*\*([^*]+)\*\*/g, "$1").replace(/\*([^*\s][^*]*)\*/g, "$1").trim();
}

// Pinned posts come first, then the newest.
const when = (p: NewsPost) => Date.parse(p.starts_at ?? p.published_at ?? "") || 0;
export function sortNews(posts: NewsPost[]): NewsPost[] {
  return [...posts].sort((a, b) => Number(b.pinned) - Number(a.pinned) || when(b) - when(a));
}

// The icons the Admin page offers. Anything else falls back to the note icon.
const NEWS_ICONS: PixelIconName[] = [
  "note-for-debbie", "buddy-calendar", "desk-finds", "buddybook", "buddy-streak", "deskbits", "keep-the-desk-lit", "common-room",
  "game-daily-puzzle", "buddy-clubs", "section-side-quests", "reality-break", "home", "buddy-level",
];
export function newsIcon(name: string): PixelIconName {
  return (NEWS_ICONS as string[]).includes(name) ? (name as PixelIconName) : "note-for-debbie";
}

export function newsWhen(p: NewsPost): string {
  const iso = p.starts_at ?? p.published_at;
  return iso ? new Date(iso).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric" }) : "";
}

const CHANGED = "debbie:news-changed";
const TTL_MS = 60_000;
let cache: { at: number; uid: string; posts: NewsPost[] } | null = null;
let inflight: Promise<NewsPost[] | null> | null = null;

// One shared read for the header badge, the pop-up and the page, so a page load asks the server once.
async function loadNews(uid: string, force = false): Promise<NewsPost[] | null> {
  if (!force && cache && cache.uid === uid && Date.now() - cache.at < TTL_MS) return cache.posts;
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const { data, error } = await supabase.from("news_posts").select("id,title,message,opens,icon,banner,pinned,starts_at,published_at").limit(50);
      if (error) throw error;
      const posts = sortNews((data ?? []) as NewsPost[]);
      cache = { at: Date.now(), uid, posts };
      return posts;
    } catch {
      return null; // unknown: show no badge and no pop-up
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

type Kind = "seen" | "popped";
const storeKey = (kind: Kind, uid: string) => `debbie:news-${kind}:${uid}`;
function readIds(kind: Kind, uid: string): Set<string> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(storeKey(kind, uid)) ?? "[]");
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}
function addIds(kind: Kind, uid: string, ids: string[]) {
  const next = readIds(kind, uid);
  for (const id of ids) next.add(id);
  try {
    localStorage.setItem(storeKey(kind, uid), JSON.stringify([...next].slice(-100)));
  } catch {
    /* storage blocked: the posts simply show as new next time */
  }
  window.dispatchEvent(new Event(CHANGED));
}

export function useWhatsNew() {
  const { profile } = useAuth();
  const uid = profile?.id;
  const [posts, setPosts] = useState<NewsPost[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);

  const load = useCallback(
    async (force: boolean) => {
      if (!uid) return;
      const p = await loadNews(uid, force);
      setPosts(p);
      setFailed(p === null);
    },
    [uid],
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  useEffect(() => {
    const bump = () => setTick((t) => t + 1);
    window.addEventListener(CHANGED, bump);
    window.addEventListener("storage", bump);
    return () => {
      window.removeEventListener(CHANGED, bump);
      window.removeEventListener("storage", bump);
    };
  }, []);

  const seen = useMemo(() => (uid ? readIds("seen", uid) : new Set<string>()), [uid, tick]); // oxlint-disable-line react-hooks/exhaustive-deps
  const popped = useMemo(() => (uid ? readIds("popped", uid) : new Set<string>()), [uid, tick]); // oxlint-disable-line react-hooks/exhaustive-deps
  const unseen = useMemo(() => (posts ?? []).filter((p) => !seen.has(p.id)), [posts, seen]);
  const unpopped = useMemo(() => unseen.filter((p) => !popped.has(p.id)), [unseen, popped]);

  const markSeen = useCallback(() => {
    if (uid && posts && posts.length > 0) addIds("seen", uid, posts.map((p) => p.id));
  }, [uid, posts]);
  const markPopped = useCallback(
    (ids: string[]) => {
      if (uid && ids.length > 0) addIds("popped", uid, ids);
    },
    [uid],
  );
  const reload = useCallback(() => load(true), [load]);

  return { posts, failed, unseen, unpopped, markSeen, markPopped, reload };
}

// How many live posts this member has not opened yet. The bell badge adds this to the server's unread notifications.
export function useNewsUnseenCount(): number {
  return useWhatsNew().unseen.length;
}

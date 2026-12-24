// Shared helpers used across all Edge Functions.
// Deno runtime (Supabase Edge Functions).

import { createClient } from "npm:@supabase/supabase-js@2";

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-region",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

export function handleOptions(req: Request): Response | null {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  return null;
}

// Supabase/PostgREST caps every response at a fixed row count (1000 on
// this project) no matter how many rows actually match — a bare
// `.select()` past that point doesn't error, it just silently hands back
// the first page. Found 2026-09-06: rebus_puzzles has 4,645 active rows
// system-wide, so pickRebusSessionPuzzles' unpaginated select had been
// quietly sampling every session's warmup/round2/round3/final pool from
// only ~1000 of them (whichever page order happened to return) — most
// authored puzzles were never actually eligible to appear in a session.
// Use this for any select whose result isn't already bounded by a small
// `.limit()` or a known-small table.
async function fetchAllRows<T>(
  buildQuery: (from: number, to: number) => Promise<{ data: T[] | null; error: { message: string } | null }>
): Promise<T[]> {
  const PAGE_SIZE = 1000;
  const rows: T[] = [];
  let from = 0;

  for (;;) {
    const { data, error } = await buildQuery(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    const page = data ?? [];
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  return rows;
}

/** Admin client using the service role key — bypasses RLS. Server-side only. */
export function getAdminClient() {
  return createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
  );
}

/**
 * Resolves the calling user from the request's Authorization header.
 * Returns null if the token is missing/invalid.
 */
export async function getCallingUser(req: Request) {
  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return null;

  const token = authHeader.replace("Bearer ", "");
  const admin = getAdminClient();
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data?.user) return null;
  return data.user;
}

// --- Membership trust (expires; see 0026_membership_trust_expiry.sql) ---
//
// profiles.is_member / is_mod are a CACHE of what Discord last told us, not
// a permanent fact. membership_verified_at says how old that cache is:
//   - younger than MEMBERSHIP_REFRESH_AFTER_MS: trust it as-is (cheap path —
//     the common case for every game action).
//   - older: ask Discord again right now, before letting the request through.
//     Left the server → flags are cleared, sessions revoked, request refused.
//   - Discord itself unreachable (outage / rate limit): keep allowing people
//     we confirmed within MEMBERSHIP_TRUST_WINDOW_MS, refuse beyond that.
// MEMBERSHIP_TRUST_WINDOW_MS must match membership_trust_window() in the
// database, which is what RLS uses.

export const MEMBERSHIP_REFRESH_AFTER_MS = 5 * 60 * 1000;
export const MEMBERSHIP_TRUST_WINDOW_MS = 30 * 60 * 1000;

export type DiscordMembershipCheck =
  | { status: "member"; isMod: boolean; isAdmin: boolean; member: { nick?: string | null; user?: { global_name?: string | null } } }
  | { status: "not_member" }
  | { status: "error" };

/**
 * Asks Discord (using the bot token, server-side only) whether this Discord
 * user is currently in the DeskBuddies server and whether they hold the MOD
 * role. Only a definite 404 means "not a member" — any other failure is
 * reported as "error" so an outage is never mistaken for someone leaving.
 */
export async function checkDiscordMembership(discordId: string): Promise<DiscordMembershipCheck> {
  const guildId = Deno.env.get("DISCORD_GUILD_ID");
  const modRoleId = Deno.env.get("DISCORD_MOD_ROLE_ID");
  const botToken = Deno.env.get("DISCORD_BOT_TOKEN");
  // Optional. When unset nobody is an Admin (Mods are unaffected).
  const adminRoleId = Deno.env.get("DISCORD_ADMIN_ROLE_ID");
  if (!guildId || !modRoleId || !botToken) {
    console.error("checkDiscordMembership: Discord env vars are not set");
    return { status: "error" };
  }

  try {
    const res = await fetch(`https://discord.com/api/v10/guilds/${guildId}/members/${discordId}`, {
      headers: { Authorization: `Bot ${botToken}` },
    });
    if (res.status === 404) return { status: "not_member" };
    if (!res.ok) {
      console.error("Discord API error", res.status, await res.text());
      return { status: "error" };
    }
    const member = await res.json();
    const roles: string[] = member.roles ?? [];
    return { status: "member", isMod: roles.includes(modRoleId), isAdmin: !!adminRoleId && roles.includes(adminRoleId), member };
  } catch (err) {
    console.error("Discord membership check failed", err);
    return { status: "error" };
  }
}

/**
 * Removes a person's stored trust: clears the member/MOD flags and the
 * verification timestamp, and (when we have their access token) revokes
 * their Supabase sessions so they're signed out everywhere and their
 * refresh tokens stop working. Safe to call repeatedly.
 */
export async function revokeMembership(
  admin: ReturnType<typeof getAdminClient>,
  userId: string,
  accessToken?: string | null
) {
  const { error } = await admin
    .from("profiles")
    .update({ is_member: false, is_mod: false, is_admin: false, membership_verified_at: null })
    .eq("id", userId);
  if (error) console.error("revokeMembership: profile update failed", error);

  if (accessToken) {
    try {
      await admin.auth.admin.signOut(accessToken, "global");
    } catch (err) {
      console.error("revokeMembership: session revoke failed", err);
    }
  }
}

function bearerToken(req: Request): string | null {
  const authHeader = req.headers.get("Authorization");
  return authHeader ? authHeader.replace("Bearer ", "") : null;
}

/**
 * Given a profile that CLAIMS is_member = true, returns it unchanged if the
 * claim is recent enough to trust, otherwise re-checks Discord first.
 */
// deno-lint-ignore no-explicit-any
async function ensureFreshMembership(admin: ReturnType<typeof getAdminClient>, profile: any, req: Request) {
  const verifiedAtMs = profile.membership_verified_at ? Date.parse(profile.membership_verified_at) : 0;
  const ageMs = Date.now() - verifiedAtMs;
  if (ageMs < MEMBERSHIP_REFRESH_AFTER_MS) return { profile };

  const check = await checkDiscordMembership(profile.discord_id);

  if (check.status === "not_member") {
    await revokeMembership(admin, profile.id, bearerToken(req));
    return { error: jsonResponse({ error: "Membership required" }, 403) };
  }

  if (check.status === "member") {
    const refreshed = {
      is_member: true,
      is_mod: check.isMod,
      is_admin: check.isAdmin,
      membership_verified_at: new Date().toISOString(),
    };
    const { error } = await admin.from("profiles").update(refreshed).eq("id", profile.id);
    if (error) console.error("ensureFreshMembership: profile update failed", error);
    return { profile: { ...profile, ...refreshed } };
  }

  // Discord couldn't be reached. Don't punish people for Discord's outage, but
  // don't extend trust indefinitely either.
  if (ageMs < MEMBERSHIP_TRUST_WINDOW_MS) return { profile };
  return {
    error: jsonResponse(
      { error: "We couldn't verify your DeskBuddies membership right now. Please try again in a moment." },
      503
    ),
  };
}

/** Confirms the caller is a verified MOD (checked server-side, never trusted from the client). */
export async function requireMod(req: Request) {
  const user = await getCallingUser(req);
  if (!user) return { error: jsonResponse({ error: "Not authenticated" }, 401) };

  const admin = getAdminClient();
  const { data: profile } = await admin
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .single();

  if (!profile?.is_member) {
    return { error: jsonResponse({ error: "Membership required" }, 403) };
  }

  const fresh = await ensureFreshMembership(admin, profile, req);
  if ("error" in fresh) return { error: fresh.error };

  // Checked AFTER the refresh, so a MOD who lost the role is demoted here too.
  if (!fresh.profile.is_mod) {
    return { error: jsonResponse({ error: "MOD access required" }, 403) };
  }
  return { user, profile: fresh.profile };
}

/**
 * Confirms the caller is staff: a verified Mod OR Admin (Admin includes everything a Mod can do).
 * Used by the staff tools only. requireMod above is unchanged, so game hosting is not widened.
 */
export async function requireStaff(req: Request) {
  const auth = await requireMember(req);
  if ("error" in auth) return auth;
  if (!auth.profile.is_mod && !auth.profile.is_admin) {
    return { error: jsonResponse({ error: "Staff access required" }, 403) };
  }
  return auth;
}

/** Confirms the caller is a verified Admin (checked server-side after the Discord refresh). */
export async function requireAdmin(req: Request) {
  const auth = await requireMember(req);
  if ("error" in auth) return auth;
  if (!auth.profile.is_admin) {
    return { error: jsonResponse({ error: "Admin access required" }, 403) };
  }
  return auth;
}

/** Confirms the caller is a verified DeskBuddies member. */
export async function requireMember(req: Request) {
  const user = await getCallingUser(req);
  if (!user) return { error: jsonResponse({ error: "Not authenticated" }, 401) };

  const admin = getAdminClient();
  const { data: profile } = await admin
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .single();

  if (!profile?.is_member) {
    return { error: jsonResponse({ error: "Membership required" }, 403) };
  }

  const fresh = await ensureFreshMembership(admin, profile, req);
  if ("error" in fresh) return { error: fresh.error };

  return { user, profile: fresh.profile };
}

/** Normalizes text for typed-answer matching: lowercase, trim, collapse whitespace, strip punctuation. */
export function normalizeAnswer(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "") // strip accents
    .replace(/[^\w\s]/g, "") // strip punctuation
    .replace(/\s+/g, " ");
}

/** Deduction for a submitted-but-wrong answer. Defaults to half of points, rounded. */
export function resolveWrongPenalty(question: { points: number; penalty_points: number | null }): number {
  return question.penalty_points ?? Math.round(question.points / 2);
}

/** Flat deduction for not answering at all: 25% of points, rounded. */
export function resolveTimeoutPenalty(question: { points: number }): number {
  return Math.round(question.points * 0.25);
}

export function typedAnswerMatches(submitted: string, accepted: string[]): boolean {
  const normalizedSubmitted = normalizeAnswer(submitted);
  return accepted.some((a) => normalizeAnswer(a) === normalizedSubmitted);
}

// --- Per-game session exclusivity + one-game-at-a-time per member ---

export type GameKey = "trivia" | "feud" | "uno" | "impostor" | "wheel" | "rebus" | "in_between" | "bomb_party";

const GAME_LABELS: Record<GameKey, string> = {
  trivia: "Trivia Night",
  feud: "Family Feud",
  uno: "UNO",
  impostor: "Impostor WHO?",
  wheel: "Wheel of Fortune",
  rebus: "Type What You See",
  in_between: "In Between",
  bomb_party: "Bomb Party",
};

const SESSION_TABLES: Record<GameKey, string> = {
  trivia: "trivia_sessions",
  feud: "feud_sessions",
  uno: "uno_sessions",
  impostor: "impostor_sessions",
  wheel: "wheel_sessions",
  rebus: "rebus_sessions",
  in_between: "in_between_sessions",
  bomb_party: "bomb_party_sessions",
};

export function gameLabel(game: string): string {
  return GAME_LABELS[game as GameKey] ?? game;
}

/** True when the session row no longer exists or has ended (so any lock/slot pointing at it is stale). */
async function sessionIsOver(admin: ReturnType<typeof getAdminClient>, game: string, sessionId: string): Promise<boolean> {
  const table = SESSION_TABLES[game as GameKey];
  if (!table) return true;
  const { data } = await admin.from(table).select("status").eq("id", sessionId).maybeSingle();
  return !data || data.status === "ended";
}

/**
 * Atomically claims THIS GAME's session lock (primary key = game), so at most
 * one session per game can be live at a time — up to six games at once. Call
 * before creating a new session row; if it returns non-null, stop and return
 * that response. A lock left behind by a session that already ended is
 * cleared automatically instead of blocking the game forever.
 */
export async function claimSessionLock(
  admin: ReturnType<typeof getAdminClient>,
  opts: { game: string; sessionId: string; hostId: string }
): Promise<Response | null> {
  const row = { game: opts.game, session_id: opts.sessionId, host_id: opts.hostId };
  const { error } = await admin.from("active_session_lock").insert(row);
  if (!error) return null;

  const { data: existing } = await admin
    .from("active_session_lock")
    .select("session_id")
    .eq("game", opts.game)
    .maybeSingle();

  if (existing && (await sessionIsOver(admin, opts.game, existing.session_id))) {
    await releaseSessionLock(admin, existing.session_id);
    await releaseSessionSlots(admin, existing.session_id);
    const retry = await admin.from("active_session_lock").insert(row);
    if (!retry.error) return null;
  }

  return jsonResponse(
    { error: `A ${gameLabel(opts.game)} session is already running. You can join or watch it, or wait until it ends.` },
    409
  );
}

/** Releases a session's game lock. Safe to call even if it's already gone. */
export async function releaseSessionLock(admin: ReturnType<typeof getAdminClient>, sessionId: string) {
  await admin.from("active_session_lock").delete().eq("session_id", sessionId);
  // A session ending (or failing to start) frees every member's slot for it.
  await releaseSessionSlots(admin, sessionId);
}

/**
 * Force-clears one game's lock when it is stuck. Allowed only when the lock is
 * stale (its session ended or is gone), or the caller is that session's host
 * or a MOD — a plain member can never kill someone else's live game.
 */
export async function forceReleaseSessionLock(
  admin: ReturnType<typeof getAdminClient>,
  opts: { game: string; callerId: string; callerIsMod: boolean }
): Promise<{ released: { game: string; session_id: string; host_id: string; started_at: string } | null; error?: Response }> {
  const { data: lock } = await admin.from("active_session_lock").select("*").eq("game", opts.game).maybeSingle();
  if (!lock) return { released: null };

  const stale = await sessionIsOver(admin, opts.game, lock.session_id);
  if (!stale && !opts.callerIsMod && lock.host_id !== opts.callerId) {
    return { released: null, error: jsonResponse({ error: "Only the host or a MOD can clear a live session's lock" }, 403) };
  }
  await releaseSessionLock(admin, lock.session_id);
  await releaseSessionSlots(admin, lock.session_id);
  return { released: lock };
}

/**
 * Claims the member's single "active" slot (hosting OR playing) or their
 * single "spectate" slot. A member can hold one of each at the same time, but
 * not two of the same kind. Re-claiming the same session with the same role
 * (page refresh) succeeds. A slot pointing at an ended session is cleared.
 */
export async function claimMemberSlot(
  admin: ReturnType<typeof getAdminClient>,
  opts: { userId: string; game: string; sessionId: string; role: "host" | "player" | "spectator" }
): Promise<Response | null> {
  const slotKind = opts.role === "spectator" ? "spectate" : "active";
  const row = { user_id: opts.userId, slot_kind: slotKind, game: opts.game, session_id: opts.sessionId, role: opts.role };

  // Cheap path first: refreshes and repeat polls re-claim the same session.
  const readSlot = () =>
    admin
      .from("member_game_slots")
      .select("game, session_id, role")
      .eq("user_id", opts.userId)
      .eq("slot_kind", slotKind)
      .maybeSingle();

  let { data: existing } = await readSlot();
  if (existing && existing.session_id === opts.sessionId && existing.role === opts.role) return null;

  if (!existing) {
    if (!(await admin.from("member_game_slots").insert(row)).error) return null;
    // Lost a race with a simultaneous claim — look again.
    ({ data: existing } = await readSlot());
    if (existing && existing.session_id === opts.sessionId && existing.role === opts.role) return null;
  }

  if (existing && (await sessionIsOver(admin, existing.game, existing.session_id))) {
    await admin.from("member_game_slots").delete().eq("user_id", opts.userId).eq("slot_kind", slotKind);
    if (!(await admin.from("member_game_slots").insert(row)).error) return null;
  }

  if (slotKind === "spectate") {
    return jsonResponse(
      { error: `You're already watching a ${gameLabel(existing?.game ?? "")} game. Stop watching it first — you can only watch one game at a time.` },
      409
    );
  }
  if (existing && existing.session_id === opts.sessionId) {
    return jsonResponse({ error: "You're hosting this game, so you can't also play in it." }, 409);
  }
  return jsonResponse(
    { error: `You're already in a ${gameLabel(existing?.game ?? "")} game. Finish or leave it before joining or hosting another.` },
    409
  );
}

/** Frees one member's slot for a given session (leaving a lobby, stopping watching). */
export async function releaseMemberSlot(
  admin: ReturnType<typeof getAdminClient>,
  opts: { userId: string; sessionId: string; slotKind: "active" | "spectate" }
) {
  await admin
    .from("member_game_slots")
    .delete()
    .eq("user_id", opts.userId)
    .eq("session_id", opts.sessionId)
    .eq("slot_kind", opts.slotKind);
}

/** Frees EVERY member's slot for a session — call whenever a session ends. */
export async function releaseSessionSlots(admin: ReturnType<typeof getAdminClient>, sessionId: string) {
  await admin.from("member_game_slots").delete().eq("session_id", sessionId);
}

/**
 * Host-ownership guard for every host action after create_session. Any member
 * can host now, so "is a MOD" no longer implies "may run this session": only
 * that session's host, or a MOD stepping in to rescue it, may.
 */
export async function requireSessionHost(
  admin: ReturnType<typeof getAdminClient>,
  opts: { game: GameKey; sessionId: string | undefined; userId: string; isMod: boolean }
): Promise<Response | null> {
  if (!opts.sessionId) return jsonResponse({ error: "session_id is required" }, 400);
  const { data: session } = await admin
    .from(SESSION_TABLES[opts.game])
    .select("host_id")
    .eq("id", opts.sessionId)
    .maybeSingle();
  if (!session) return jsonResponse({ error: "Session not found" }, 404);
  if (session.host_id !== opts.userId && !opts.isMod) {
    return jsonResponse({ error: "Only the host can do that" }, 403);
  }
  return null;
}

// --- Spectator seat (single-claim "who's currently watching") ---

/**
 * Spectating now has no single "seat" per session — any member may watch.
 * The limit is per MEMBER: they can watch one game at a time, enforced by the
 * "spectate" slot in member_game_slots. (sessions.spectator_id is left in the
 * schema but no longer written.)
 */
export async function claimSpectatorSeat(
  admin: ReturnType<typeof getAdminClient>,
  opts: { table: string; sessionId: string; userId: string }
): Promise<Response | null> {
  const game = (Object.keys(SESSION_TABLES) as GameKey[]).find((g) => SESSION_TABLES[g] === opts.table);
  if (!game) return jsonResponse({ error: "Unknown game" }, 400);

  const { data: session } = await admin.from(opts.table).select("id, status, host_id").eq("id", opts.sessionId).maybeSingle();
  if (!session) return jsonResponse({ error: "Session not found" }, 404);
  if (session.status === "ended") return jsonResponse({ error: "This game has already ended" }, 409);
  if (session.host_id === opts.userId) return jsonResponse({ error: "You're hosting this game" }, 409);

  return claimMemberSlot(admin, { userId: opts.userId, game, sessionId: opts.sessionId, role: "spectator" });
}

/** Stops the caller watching a session (frees their one spectate slot). */
export async function releaseSpectatorSeat(
  admin: ReturnType<typeof getAdminClient>,
  _table: string,
  sessionId: string,
  userId: string
) {
  await releaseMemberSlot(admin, { userId, sessionId, slotKind: "spectate" });
}

// --- Trivia Night helpers ---

// Cap for a random mixed session's question count — matches the size
// convention every hand-authored question_set already uses (30 questions
// per set). See 0025_trivia_mixed_sessions.sql. Only applies to the mixed
// path below — a single-set session (pickTriviaSessionQuestionsForSet)
// plays that whole set, same as always.
export const TRIVIA_QUESTIONS_PER_SESSION = 30;

function toTriviaSessionQuestionRow(q: any, orderIndex: number) {
  return {
    order_index: orderIndex,
    source_question_id: q.id,
    type: q.type,
    prompt: q.prompt,
    choices: q.choices,
    correct_choice: q.correct_choice,
    accepted_answers: q.accepted_answers,
    points: q.points,
    penalty_points: q.penalty_points,
    time_limit_seconds: q.time_limit_seconds,
  };
}

/**
 * Builds ONE session's question list by randomly mixing every active
 * (non-archived) question from EVERY question_set together, capped at
 * TRIVIA_QUESTIONS_PER_SESSION — confirmed with Dani (2026-08-29) as a
 * second way to start a session, ADDED alongside (not replacing) starting
 * from one specific set, mirroring pickRebusSessionPuzzles above. Returns
 * rows shaped for trivia_session_questions (session_id not yet attached —
 * the caller adds it after the session row exists).
 */
export async function pickTriviaSessionQuestions(admin: ReturnType<typeof getAdminClient>) {
  const { data: allQuestions } = await admin.from("questions").select("*").is("archived_at", null);
  const picked = shuffle(allQuestions ?? []).slice(0, TRIVIA_QUESTIONS_PER_SESSION);
  return picked.map((q, i) => toTriviaSessionQuestionRow(q, i));
}

/**
 * Builds ONE session's question list from a single specific question_set —
 * the original "start a session from this set" behavior, unchanged in
 * spirit, just now snapshotted into trivia_session_questions like the
 * mixed path so the rest of trivia-host/get-current-question/trivia-answer
 * only needs one code path regardless of how the session was started.
 * Plays every active question in the set, in its authored order — no
 * shuffling, no cap. Returns rows shaped for trivia_session_questions
 * (session_id not yet attached).
 */
export async function pickTriviaSessionQuestionsForSet(admin: ReturnType<typeof getAdminClient>, questionSetId: string) {
  const { data: setQuestions } = await admin
    .from("questions")
    .select("*")
    .eq("question_set_id", questionSetId)
    .is("archived_at", null)
    .order("order_index", { ascending: true });
  return (setQuestions ?? []).map((q, i) => toTriviaSessionQuestionRow(q, i));
}

// --- Family Feud helpers ---

export type FeudAnswer = { text: string; points: number; alt_answers?: string[] };

/**
 * Checks a submitted guess against a board's ranked answer list and returns
 * the matched index, or null if it's not on the board. Skips indices already
 * in `excludeIndices` (already-revealed or already-guessed slots) — repeating
 * a used answer isn't a valid guess, same as the real show.
 * Matches against both the answer's main text and any `alt_answers` a MOD
 * pre-registered, using the same normalization as trivia's typed matching.
 */
export function matchFeudAnswer(
  submitted: string,
  answers: FeudAnswer[],
  excludeIndices: number[] = []
): number | null {
  const normalizedSubmitted = normalizeAnswer(submitted);
  if (!normalizedSubmitted) return null;
  const excluded = new Set(excludeIndices);

  for (let i = 0; i < answers.length; i++) {
    if (excluded.has(i)) continue;
    const candidates = [answers[i].text, ...(answers[i].alt_answers ?? [])];
    if (candidates.some((c) => normalizeAnswer(c) === normalizedSubmitted)) {
      return i;
    }
  }
  return null;
}

/** Ranks answer indices ascending by points (least valuable first) — used for the facilitator's "lost the face-off" reveal. */
export function feudReveaLeastToMostIndices(answers: FeudAnswer[]): number[] {
  return answers
    .map((_, i) => i)
    .sort((a, b) => answers[a].points - answers[b].points);
}

/** Public-safe board shape: text/points hidden until the index is revealed. */
export function toPublicFeudAnswers(answers: FeudAnswer[], revealedIndices: number[]) {
  const revealed = new Set(revealedIndices);
  return answers.map((a, i) =>
    revealed.has(i) ? { text: a.text, points: a.points, revealed: true } : { revealed: false }
  );
}

/** Builds a Discord CDN avatar URL, falling back to Discord's default embed avatar. */
export function discordAvatarUrl(discordId: string, avatarHash: string | null, discriminator = "0") {
  if (avatarHash) {
    const ext = avatarHash.startsWith("a_") ? "gif" : "png";
    return `https://cdn.discordapp.com/avatars/${discordId}/${avatarHash}.${ext}?size=128`;
  }
  const fallbackIndex = discriminator === "0"
    ? Number((BigInt(discordId) >> 22n) % 6n)
    : Number(discriminator) % 5;
  return `https://cdn.discordapp.com/embed/avatars/${fallbackIndex}.png`;
}

// --- UNO helpers ---

export type UnoColor = "red" | "yellow" | "green" | "blue";
export type UnoCard = {
  color: UnoColor | "wild";
  value: "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "skip" | "reverse" | "draw2" | "wild" | "wild4";
};

const UNO_COLORS: UnoColor[] = ["red", "yellow", "green", "blue"];
const UNO_ACTION_VALUES = ["skip", "reverse", "draw2"] as const;

/** Builds the standard 108-card UNO deck, unshuffled. */
export function buildUnoDeck(): UnoCard[] {
  const deck: UnoCard[] = [];
  for (const color of UNO_COLORS) {
    deck.push({ color, value: "0" });
    for (let n = 1; n <= 9; n++) {
      deck.push({ color, value: String(n) as UnoCard["value"] });
      deck.push({ color, value: String(n) as UnoCard["value"] });
    }
    for (const action of UNO_ACTION_VALUES) {
      deck.push({ color, value: action });
      deck.push({ color, value: action });
    }
  }
  for (let i = 0; i < 4; i++) {
    deck.push({ color: "wild", value: "wild" });
    deck.push({ color: "wild", value: "wild4" });
  }
  return deck;
}

/** Fisher-Yates. Returns a new array — never mutates the input. */
export function shuffle<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function isUnoActionCard(card: UnoCard): boolean {
  return (UNO_ACTION_VALUES as readonly string[]).includes(card.value);
}
export function isUnoWildCard(card: UnoCard): boolean {
  return card.color === "wild";
}
export function isUnoNumberCard(card: UnoCard): boolean {
  return !isUnoActionCard(card) && !isUnoWildCard(card);
}

/**
 * Legal-play check for a normal turn (not a jump-in — see
 * isUnoJumpInMatch for that). `pendingDrawType` restricts you to
 * matching draw cards only, per the stacking house rule. A non-wild card
 * is legal if it matches the active color OR the discard top's value
 * (e.g. a blue 7 on a red 7), so this needs the actual discard top, not
 * just the active color.
 */
export function isUnoLegalPlayAgainst(
  card: UnoCard,
  discardTop: UnoCard,
  currentColor: UnoColor,
  pendingDrawType: "draw_two" | "draw_four" | null
): boolean {
  if (pendingDrawType === "draw_two") return card.value === "draw2";
  if (pendingDrawType === "draw_four") return card.value === "wild4";
  if (isUnoWildCard(card)) return true;
  return card.color === currentColor || card.value === discardTop.value;
}

/** Jump-in (house rule): legal any time, out of turn, only on an EXACT color+value match. */
export function isUnoJumpInMatch(card: UnoCard, discardTop: UnoCard): boolean {
  return card.color === discardTop.color && card.value === discardTop.value;
}

/**
 * Next seat index in `direction`, wrapping around `totalSeats`. Pass
 * `steps: 2` for a Skip (or a Reverse in a 2-player game, which the
 * official rules treat as a Skip).
 */
export function nextUnoSeat(currentSeat: number, direction: 1 | -1, totalSeats: number, steps = 1): number {
  return (((currentSeat + direction * steps) % totalSeats) + totalSeats) % totalSeats;
}

/**
 * Draws `count` cards from the draw pile, reshuffling the discard pile
 * (minus whatever's passed as the current top, which stays put) back
 * into a fresh draw pile if it runs out mid-draw. Returns the drawn
 * cards plus the piles' new state — caller is responsible for persisting
 * both `draw_pile` and `discard_pile` after calling this.
 */
export function drawUnoCards(
  drawPile: UnoCard[],
  discardPile: UnoCard[],
  count: number
): { drawn: UnoCard[]; newDrawPile: UnoCard[]; newDiscardPile: UnoCard[] } {
  let pile = [...drawPile];
  let discard = [...discardPile];
  const drawn: UnoCard[] = [];

  for (let i = 0; i < count; i++) {
    if (pile.length === 0) {
      if (discard.length === 0) break; // both piles genuinely empty — stop early rather than loop forever
      pile = shuffle(discard);
      discard = [];
    }
    drawn.push(pile.pop()!);
  }

  return { drawn, newDrawPile: pile, newDiscardPile: discard };
}

// --- Wheel of Fortune helpers ---

export const WHEEL_VOWELS = ["A", "E", "I", "O", "U"];
export const WHEEL_CONSONANTS = [
  "B", "C", "D", "F", "G", "H", "J", "K", "L", "M",
  "N", "P", "Q", "R", "S", "T", "V", "W", "X", "Y", "Z",
]; // Y is always a consonant on the wheel, same as the real show.

export type WheelWedge =
  | { type: "points"; value: number }
  | { type: "bankrupt" }
  | { type: "lose_turn" }
  | { type: "free_play"; value: number }
  | { type: "wild_card"; value: number }
  | { type: "mystery" };

/**
 * A 24-wedge wheel: 18 point wedges (300-900) plus Bankrupt x1, Lose a
 * Turn x2, Free Play x1, Wild Card x1, Mystery x1 — the 6 specials sit
 * exactly every 4th slot (60° apart), so each one has a mirror-opposite
 * special directly across the wheel instead of clustering together on
 * one side. Order doesn't affect actual odds (spinWheel picks uniformly
 * at random) — it only matters for how the frontend's wheel graphic lays
 * the wedges out, which mirrors this exact table.
 */
export const WHEEL_WEDGES: WheelWedge[] = [
  { type: "bankrupt" },
  { type: "points", value: 500 },
  { type: "points", value: 600 },
  { type: "points", value: 700 },
  { type: "lose_turn" },
  { type: "points", value: 300 },
  { type: "points", value: 400 },
  { type: "points", value: 500 },
  { type: "free_play", value: 500 },
  { type: "points", value: 600 },
  { type: "points", value: 700 },
  { type: "points", value: 300 },
  { type: "wild_card", value: 500 },
  { type: "points", value: 400 },
  { type: "points", value: 500 },
  { type: "points", value: 600 },
  { type: "mystery" },
  { type: "points", value: 700 },
  { type: "points", value: 300 },
  { type: "points", value: 400 },
  { type: "lose_turn" },
  { type: "points", value: 500 },
  { type: "points", value: 800 },
  { type: "points", value: 900 },
];

export function spinWheel(): { wedge: WheelWedge; index: number } {
  const index = Math.floor(Math.random() * WHEEL_WEDGES.length);
  return { wedge: WHEEL_WEDGES[index], index };
}

export const WHEEL_VOWEL_COST = 350;
// Added to the solver's round points when they solve. Bigger when they had none yet.
export const WHEEL_SOLVE_BONUS = 1500;
export const WHEEL_SOLVE_BONUS_NO_POINTS = 4500;
export const WHEEL_MYSTERY_FACE_VALUE = 500;
export const WHEEL_MYSTERY_BONUS_VALUE = 3000;
export const WHEEL_MYSTERY_RISK_WIN_CHANCE = 0.5;
export const WHEEL_MIN_PLAYERS = 2;
export const WHEEL_MAX_PLAYERS = 10;
export const WHEEL_MIN_TEAMS = 3;
export const WHEEL_MAX_TEAMS = 12;
export const WHEEL_MIN_TEAM_SIZE = 2;
export const WHEEL_MAX_TEAM_SIZE = 3;
export const WHEEL_MAIN_ROUNDS = 5;
export const WHEEL_BUZZ_WINDOW_MS = 10_000;
export const WHEEL_ACTION_WINDOW_MS = 10_000;
export const WHEEL_SOLVE_WINDOW_MS = 15_000;
export const WHEEL_BONUS_SOLVE_WINDOW_MS = 20_000;
// Time to choose between spin, buy a vowel and solve. Players see it as a countdown; when it
// runs out the turn passes, which also stops a dropped device from hanging the round.
export const WHEEL_DECISION_SAFETY_NET_MS = 40_000;
export const WHEEL_BONUS_GIVEN_LETTERS = ["R", "S", "T", "L", "N", "E"];
export const WHEEL_BONUS_PRIZE_POOL = [5000, 7500, 10000, 15000, 25000];
export const WHEEL_MAX_TIEBREAKER_ATTEMPTS = 5;

/** True if the character is a letter A-Z (case-insensitive). */
export function isWheelLetter(ch: string): boolean {
  return /^[A-Za-z]$/.test(ch);
}

/**
 * Builds the public "masked" version of a phrase: any letter that's been
 * guessed is shown as-is (original case preserved), every other letter is
 * a blank placeholder, and non-letter characters (spaces, punctuation)
 * always show through. `guessedLetters` should be uppercase; matching is
 * case-insensitive either way.
 */
export function maskWheelPhrase(phraseText: string, guessedLetters: string[]): string {
  const guessed = new Set(guessedLetters.map((l) => l.toUpperCase()));
  return phraseText
    .split("")
    .map((ch) => (isWheelLetter(ch) ? (guessed.has(ch.toUpperCase()) ? ch : "_") : ch))
    .join("");
}

/** How many times a letter appears in the phrase (letters only, case-insensitive). */
export function countWheelLetterOccurrences(phraseText: string, letter: string): number {
  const upper = letter.toUpperCase();
  let count = 0;
  for (const ch of phraseText.toUpperCase()) {
    if (ch === upper) count++;
  }
  return count;
}

/** True once every letter in the phrase has been guessed — the puzzle is fully revealed. */
export function isWheelPhraseFullyRevealed(phraseText: string, guessedLetters: string[]): boolean {
  const guessed = new Set(guessedLetters.map((l) => l.toUpperCase()));
  for (const ch of phraseText.toUpperCase()) {
    if (isWheelLetter(ch) && !guessed.has(ch)) return false;
  }
  return true;
}

/** Exact-match phrase-solve comparison (case/punctuation/whitespace-insensitive via normalizeAnswer). */
export function wheelPhraseMatches(guess: string, actual: string): boolean {
  return normalizeAnswer(guess) === normalizeAnswer(actual);
}

/**
 * Picks a random category (preferring one not in `excludeCategoryIds`)
 * that has at least one active phrase, then a random active phrase within
 * it (preferring one not in `excludePhraseIds`). Falls back to relaxing
 * the exclusions — category repeat first, then phrase repeat — rather
 * than failing outright, so a MOD with a small content library can still
 * run a full 5-round game. Returns null only if there are truly zero
 * active phrases anywhere.
 */
export async function pickWheelCategoryAndPhrase(
  admin: ReturnType<typeof getAdminClient>,
  excludeCategoryIds: string[],
  excludePhraseIds: string[]
): Promise<{ category: { id: string; name: string }; phrase: { id: string; phrase: string } } | null> {
  const { data: categories } = await admin.from("wheel_categories").select("id, name").eq("pool", "preliminary").is("archived_at", null);
  if (!categories || categories.length === 0) return null;

  const withCounts = await Promise.all(
    categories.map(async (c) => {
      const { count } = await admin
        .from("wheel_phrases")
        .select("id", { count: "exact", head: true })
        .eq("category_id", c.id)
        .is("archived_at", null);
      return { id: c.id, name: c.name, count: count ?? 0 };
    })
  );

  const withPhrases = withCounts.filter((c) => c.count > 0);
  if (withPhrases.length === 0) return null;

  const excludeCatSet = new Set(excludeCategoryIds);
  const unusedCategories = withPhrases.filter((c) => !excludeCatSet.has(c.id));
  const categoryPool = unusedCategories.length > 0 ? unusedCategories : withPhrases;
  const pickedCategory = categoryPool[Math.floor(Math.random() * categoryPool.length)];

  const { data: phrases } = await admin
    .from("wheel_phrases")
    .select("id, phrase")
    .eq("category_id", pickedCategory.id)
    .is("archived_at", null);
  if (!phrases || phrases.length === 0) return null;

  const excludePhraseSet = new Set(excludePhraseIds);
  const unusedPhrases = phrases.filter((p) => !excludePhraseSet.has(p.id));
  const phrasePool = unusedPhrases.length > 0 ? unusedPhrases : phrases;
  const pickedPhrase = phrasePool[Math.floor(Math.random() * phrasePool.length)];

  return {
    category: { id: pickedCategory.id, name: pickedCategory.name },
    phrase: { id: pickedPhrase.id, phrase: pickedPhrase.phrase },
  };
}

/** Picks `count` distinct random categories that each have at least one active phrase — used for the Bonus Round's 3 category choices. */
export async function pickRandomWheelCategories(
  admin: ReturnType<typeof getAdminClient>,
  count: number
): Promise<{ id: string; name: string }[]> {
  // Bonus categories only. Until a MOD has added one with phrases, fall back
  // to the preliminary list so a finished game still gets its Bonus Round.
  for (const pool of ["bonus", "preliminary"]) {
    const { data: categories } = await admin.from("wheel_categories").select("id, name").eq("pool", pool).is("archived_at", null);

    const withCounts = await Promise.all(
      (categories ?? []).map(async (c) => {
        const { count: phraseCount } = await admin
          .from("wheel_phrases")
          .select("id", { count: "exact", head: true })
          .eq("category_id", c.id)
          .is("archived_at", null);
        return { id: c.id, name: c.name, count: phraseCount ?? 0 };
      })
    );

    const eligible = withCounts.filter((c) => c.count > 0);
    if (eligible.length > 0) return shuffle(eligible).slice(0, count).map((c) => ({ id: c.id, name: c.name }));
  }
  return [];
}

// --- "Type What You See" (rebus) helpers ---

// Flat bonus added to every correct main/Final Round answer. The original
// spec's "+300 without a hint / +150 after a hint" collapsed to this flat
// value once hints were descoped for v1 (see 0021_rebus_game.sql) — every
// correct answer is, by definition, "without a hint" for now.
export const REBUS_SPEED_BONUS = 300;

// Flat award per correct Sprint (Round 4) answer — no penalty for a wrong
// or skipped one, since the Sprint is a race against the clock, not a
// scored quiz.
export const REBUS_SPRINT_POINTS = 500;

export const REBUS_SPRINT_SECONDS = 30;

// Up to this many puzzles get pulled into each of Rounds 1-3 (Easy /
// Medium / Hard) when a session is created — same fixed defaults the
// original single-set format used (10 each), kept as a shared constant
// now that the pool is assembled programmatically instead of by a MOD
// hand-curating exactly this many puzzles per round. If a round's
// combined pool (across every set) has fewer than this many active
// puzzles, the session just gets however many exist.
export const REBUS_PUZZLES_PER_ROUND = 10;

// Up to this many Final Round CANDIDATES get snapshotted into a session
// (2026-08-29, at Dani's request — was a hard 1). The Final Round is
// still played as one puzzle, same as before — rebus-host's start_final
// picks one of these candidates at random once the Sprint finishes. More
// candidates just means more variety session to session, the same reason
// Rounds 1-3 pull a pool instead of a fixed list.
export const REBUS_FINAL_CANDIDATES_PER_SESSION = 5;

// Up to this many Sprint (Round 4) puzzles get snapshotted into a session
// (2026-08-29 — was uncapped, "the whole combined pool"). Sprint's "ran
// out of puzzles before time was up" state already existed for a small
// pool, so capping it here doesn't need any player-facing code changes —
// it just makes that state the normal outcome for a good solver instead
// of a rare one.
export const REBUS_SPRINT_PUZZLES_PER_SESSION = 3;

const REBUS_MAIN_ROUNDS = ["warmup", "round2", "round3"] as const;

/**
 * Builds ONE session's Rounds 1-3 + Final Round CANDIDATE puzzle pool by
 * randomly mixing every active (non-archived) puzzle from EVERY rebus_set
 * together — confirmed with Dani (2026-08-29) as the replacement for
 * "start a session from one specific set," mirroring how Wheel of Fortune
 * randomizes its own category + phrase each round instead of a MOD
 * picking one up front. See 0023_rebus_mixed_sessions.sql for why the
 * result gets copied into a session-scoped snapshot table rather than
 * just recording which rebus_puzzles rows were chosen.
 *
 * Returns rows shaped for rebus_session_puzzles (session_id not yet
 * attached — the caller adds it after the session row exists).
 * order_index is one flat counter across warmup -> round2 -> round3,
 * with the Final Round candidates (up to REBUS_FINAL_CANDIDATES_PER_SESSION,
 * if that many exist anywhere) appended last — mirrors the single
 * contiguous order_index sequence rebus_puzzles used per set, so
 * next_puzzle/end_puzzle's positional stepping logic needs no changes
 * beyond querying by session_id instead of rebus_set_id (it already
 * explicitly excludes round='final' rows — see fetchSessionMainPuzzles in
 * rebus-host — so having several final rows here doesn't affect it).
 * Final is plural now (2026-08-29, was a hard single pick): rebus-host's
 * start_final randomly picks ONE of these candidates once the Sprint
 * finishes — the Final Round is still played as a single puzzle, this
 * just gives more variety in which one shows up.
 */
export async function pickRebusSessionPuzzles(admin: ReturnType<typeof getAdminClient>) {
  const allPuzzles = await fetchAllRows<{
    id: string;
    round: string;
    puzzle_type: string;
    display_text: string;
    answer_text: string;
    accepted_answers: unknown;
    points: number;
    time_limit_seconds: number;
  }>((from, to) => admin.from("rebus_puzzles").select("*").is("archived_at", null).range(from, to));

  type Row = {
    round: string;
    order_index: number;
    source_puzzle_id: string;
    puzzle_type: string;
    display_text: string;
    answer_text: string;
    accepted_answers: unknown;
    points: number;
    time_limit_seconds: number;
  };

  const rows: Row[] = [];
  let cursor = 0;

  for (const round of REBUS_MAIN_ROUNDS) {
    const candidates = (allPuzzles ?? []).filter((p) => p.round === round);
    const picked = shuffle(candidates).slice(0, REBUS_PUZZLES_PER_ROUND);
    for (const p of picked) {
      rows.push({
        round,
        order_index: cursor++,
        source_puzzle_id: p.id,
        puzzle_type: p.puzzle_type,
        display_text: p.display_text,
        answer_text: p.answer_text,
        accepted_answers: p.accepted_answers,
        points: p.points,
        time_limit_seconds: p.time_limit_seconds,
      });
    }
  }

  const finalCandidates = (allPuzzles ?? []).filter((p) => p.round === "final");
  const pickedFinals = shuffle(finalCandidates).slice(0, REBUS_FINAL_CANDIDATES_PER_SESSION);
  for (const p of pickedFinals) {
    rows.push({
      round: "final",
      order_index: cursor++,
      source_puzzle_id: p.id,
      puzzle_type: p.puzzle_type,
      display_text: p.display_text,
      answer_text: p.answer_text,
      accepted_answers: p.accepted_answers,
      points: p.points,
      time_limit_seconds: p.time_limit_seconds,
    });
  }

  return rows;
}

/**
 * Same idea for the Sprint (Round 4) pool: every rebus_sprint_puzzles row
 * from every set, shuffled together and capped at
 * REBUS_SPRINT_PUZZLES_PER_SESSION (2026-08-29, was uncapped — "the two
 * players just race through as much of it as they can in 30 seconds"
 * still holds, it's just now a smaller session-scoped pool instead of
 * literally every Sprint puzzle ever authored). Returns rows shaped for
 * rebus_session_sprint_puzzles (session_id not yet attached).
 */
export async function pickRebusSessionSprintPuzzles(admin: ReturnType<typeof getAdminClient>) {
  const allSprint = await fetchAllRows<{
    id: string;
    display_text: string;
    answer_text: string;
    accepted_answers: unknown;
  }>((from, to) => admin.from("rebus_sprint_puzzles").select("*").range(from, to));
  return shuffle(allSprint)
    .slice(0, REBUS_SPRINT_PUZZLES_PER_SESSION)
    .map((p, i) => ({
      order_index: i,
      source_sprint_puzzle_id: p.id,
      display_text: p.display_text,
      answer_text: p.answer_text,
      accepted_answers: p.accepted_answers,
    }));
}

/**
 * Computes a Rebus session's individual leaderboard: rounds 1-3 + Final
 * Round points come from summing rebus_answers, and Sprint (Round 4)
 * points are folded in on top for whichever two participants actually
 * played it — sprint_p1_points/sprint_p2_points live directly on the
 * session rather than as summable answer rows, since rebus_sprint_answers
 * is intentionally anti-cheat-isolated per player while the Sprint is
 * still in progress (see 0021_rebus_game.sql). By the time this is called
 * the Sprint numbers are final, so folding them in post-hoc is safe.
 */
export async function computeRebusLeaderboard(admin: ReturnType<typeof getAdminClient>, sessionId: string) {
  const { data: allParticipants } = await admin
    .from("rebus_participants")
    .select("user_id, team_id, abandoned_at, profiles(username, avatar_url)")
    .eq("session_id", sessionId);
  // Players who left mid-game drop out of the standings (and earn nothing).
  const participants = (allParticipants ?? []).filter((p: any) => !p.abandoned_at);

  const { data: answers } = await admin
    .from("rebus_answers")
    .select("user_id, points_awarded")
    .eq("session_id", sessionId);

  const { data: session } = await admin
    .from("rebus_sessions")
    .select("sprint_player1_id, sprint_player2_id, sprint_p1_points, sprint_p2_points")
    .eq("id", sessionId)
    .single();

  const totals = new Map<string, number>();
  for (const p of participants ?? []) totals.set(p.user_id, 0);
  for (const a of answers ?? []) {
    if (!totals.has(a.user_id)) continue; // a player who left drops out
    totals.set(a.user_id, (totals.get(a.user_id) ?? 0) + (a.points_awarded ?? 0));
  }
  if (session?.sprint_player1_id && totals.has(session.sprint_player1_id)) {
    totals.set(session.sprint_player1_id, (totals.get(session.sprint_player1_id) ?? 0) + (session.sprint_p1_points ?? 0));
  }
  if (session?.sprint_player2_id && totals.has(session.sprint_player2_id)) {
    totals.set(session.sprint_player2_id, (totals.get(session.sprint_player2_id) ?? 0) + (session.sprint_p2_points ?? 0));
  }

  const profileMap = new Map((participants ?? []).map((p: any) => [p.user_id, p.profiles]));
  const teamMap = new Map((participants ?? []).map((p: any) => [p.user_id, p.team_id]));

  const leaderboard = Array.from(totals.entries())
    .map(([user_id, total_points]) => ({
      user_id,
      username: profileMap.get(user_id)?.username ?? "Unknown",
      avatar_url: profileMap.get(user_id)?.avatar_url ?? null,
      team_id: teamMap.get(user_id) ?? null,
      total_points,
    }))
    .sort((a, b) => b.total_points - a.total_points)
    .map((entry, index) => ({ ...entry, rank: index + 1 }));

  return leaderboard;
}

/**
 * Team-mode standings — sums each team's members' totals from the
 * individual leaderboard above rather than re-querying, so the two never
 * disagree. Participants with no team (shouldn't normally happen once a
 * team-mode game has started) are simply excluded.
 */
export async function computeRebusTeamLeaderboard(admin: ReturnType<typeof getAdminClient>, sessionId: string) {
  const individual = await computeRebusLeaderboard(admin, sessionId);
  const { data: teams } = await admin.from("rebus_teams").select("id, name").eq("session_id", sessionId);

  const totals = new Map<string, number>();
  for (const t of teams ?? []) totals.set(t.id, 0);
  for (const entry of individual) {
    if (entry.team_id) totals.set(entry.team_id, (totals.get(entry.team_id) ?? 0) + entry.total_points);
  }

  const nameMap = new Map((teams ?? []).map((t) => [t.id, t.name]));

  return Array.from(totals.entries())
    .map(([team_id, total_points]) => ({ team_id, name: nameMap.get(team_id) ?? "Unknown team", total_points }))
    .sort((a, b) => b.total_points - a.total_points)
    .map((entry, index) => ({ ...entry, rank: index + 1 }));
}

/** Computes a session's leaderboard by summing points_awarded per participant. */
export async function computeLeaderboard(admin: ReturnType<typeof getAdminClient>, sessionId: string) {
  const { data: allParticipants } = await admin
    .from("session_participants")
    .select("user_id, abandoned_at, profiles(username, avatar_url)")
    .eq("session_id", sessionId);
  // Players who left mid-game drop out of the standings.
  const participants = (allParticipants ?? []).filter((p: any) => !p.abandoned_at);

  const { data: answers } = await admin
    .from("answers")
    .select("user_id, points_awarded")
    .eq("session_id", sessionId);

  const totals = new Map<string, number>();
  for (const p of participants ?? []) totals.set(p.user_id, 0);
  for (const a of answers ?? []) {
    if (!totals.has(a.user_id)) continue; // a player who left drops out
    totals.set(a.user_id, (totals.get(a.user_id) ?? 0) + (a.points_awarded ?? 0));
  }

  const profileMap = new Map(
    (participants ?? []).map((p: any) => [p.user_id, p.profiles])
  );

  const leaderboard = Array.from(totals.entries())
    .map(([user_id, total_points]) => ({
      user_id,
      username: profileMap.get(user_id)?.username ?? "Unknown",
      avatar_url: profileMap.get(user_id)?.avatar_url ?? null,
      total_points,
    }))
    .sort((a, b) => b.total_points - a.total_points)
    .map((entry, index) => ({ ...entry, rank: index + 1 }));

  return leaderboard;
}

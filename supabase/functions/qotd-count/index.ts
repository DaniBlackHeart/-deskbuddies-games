// qotd-count
// Records WHO answered each Question of the Day thread, never what they wrote.
// See migration 0138 (qotd_answers) and claude/Debbie_QOTD_Spec_Draft_v0_2026-12-16.md section 3c.
//
// Who may call it:
//   * the schedule (pg_cron), with the header  x-qotd-secret: <qotd_settings.cron_secret>
//   * staff (Mod or Admin), with their normal sign-in:  { action: "count_now" }
// Deploy it with --no-verify-jwt, like qotd-post: this function checks its own secret or the staff
// sign-in on every request.
//
// What it does, each run:
//   1. Does nothing if the feature flag (qotd_settings.is_enabled) is off.
//   2. Takes today's and yesterday's day rows that have a thread. Yesterday is included so an answer
//      written at 11:59 pm is still found by a run just after midnight.
//   3. Reads each thread over Discord's normal API (newest first, up to 10 pages of 100) and keeps
//      ordinary messages from non-bot authors that were written on the SAME Asia/Manila day as the question.
//      A reply on a later day is allowed in Discord but is not recorded here: it earns no marks.
//   4. Writes one row per member per question: day, Discord user id, message id, time. A unique key
//      means running it twice never double counts. A deleted answer stays counted.
// Message text is never read: the bot has no Message Content permission, and nothing here asks for it.
// Nothing here pays or grants anything. The Weekly Win, QOTD Days card and First QOTD stamp are separate work.

import { jsonResponse, handleOptions, getAdminClient, requireStaff } from "../_shared/utils.ts";

const DISCORD = "https://discord.com/api/v10";
const MANILA_OFFSET_MS = 8 * 3_600_000;
const PAGE = 100;
const MAX_PAGES = 10;
const COUNTED_TYPES = new Set([0, 19]); // normal message, reply

type DiscordMessage = {
  id: string;
  type: number;
  timestamp: string;
  webhook_id?: string;
  author?: { id?: string; bot?: boolean };
};

type DayResult = { day: string; read: number; recorded: number; stopped?: string };

/** Constant-time compare of the schedule's header against the secret stored in qotd_settings. */
async function secretOk(req: Request): Promise<boolean> {
  const got = req.headers.get("x-qotd-secret");
  if (!got) return false;
  const { data } = await getAdminClient().from("qotd_settings").select("cron_secret").eq("id", true).single();
  const want = data?.cron_secret as string | null | undefined;
  if (!want || want.length < 24 || got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}

const manilaDay = (iso: string) => new Date(new Date(iso).getTime() + MANILA_OFFSET_MS).toISOString().slice(0, 10);

function shiftDay(day: string, delta: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

async function readThread(threadId: string, token: string, day: string): Promise<{ msgs: DiscordMessage[]; stopped?: string }> {
  const kept: DiscordMessage[] = [];
  let before: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = `${DISCORD}/channels/${threadId}/messages?limit=${PAGE}${before ? `&before=${before}` : ""}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    let res: Response;
    try {
      res = await fetch(url, { headers: { Authorization: `Bot ${token}` }, signal: ctrl.signal });
    } catch {
      return { msgs: kept, stopped: "network" };
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) return { msgs: kept, stopped: res.status === 429 ? "rate_limited" : `http_${res.status}` };
    const batch = (await res.json().catch(() => null)) as DiscordMessage[] | null;
    if (!Array.isArray(batch)) return { msgs: kept, stopped: "bad_response" };
    for (const m of batch) kept.push(m);
    if (batch.length < PAGE) break;
    const oldest = batch[batch.length - 1];
    if (manilaDay(oldest.timestamp) < day) break; // everything further back is from an earlier day
    before = oldest.id;
  }
  return { msgs: kept };
}

async function run(): Promise<{ status: string; days?: DayResult[] }> {
  const admin = getAdminClient();
  const { data: settings, error: sErr } = await admin.from("qotd_settings").select("is_enabled").eq("id", true).single();
  if (sErr) throw sErr;
  if (!settings.is_enabled) return { status: "off" };
  const token = Deno.env.get("DISCORD_BOT_TOKEN");
  if (!token) return { status: "no_bot_token" };

  const { data: todayStr, error: dErr } = await admin.rpc("community_today");
  if (dErr || !todayStr) throw dErr ?? new Error("no community day");
  const today = String(todayStr);

  const { data: days, error: yErr } = await admin
    .from("qotd_days")
    .select("community_day,thread_id")
    .in("community_day", [today, shiftDay(today, -1)])
    .not("thread_id", "is", null);
  if (yErr) throw yErr;

  const results: DayResult[] = [];
  for (const d of days ?? []) {
    const day = String(d.community_day);
    const { msgs, stopped } = await readThread(String(d.thread_id), token, day);

    // Oldest first, so a member's FIRST message in the day is the one recorded.
    msgs.sort((a, b) => (a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0));
    const first = new Map<string, DiscordMessage>();
    for (const m of msgs) {
      const uid = m.author?.id;
      if (!uid || m.author?.bot || m.webhook_id || !COUNTED_TYPES.has(m.type)) continue;
      if (manilaDay(m.timestamp) !== day) continue; // late replies earn no marks
      if (!first.has(uid)) first.set(uid, m);
    }

    const rows = [...first.entries()].map(([uid, m]) => ({
      community_day: day,
      discord_id: uid,
      message_id: m.id,
      answered_at: m.timestamp,
    }));
    if (rows.length) {
      const { error: uErr } = await admin
        .from("qotd_answers")
        .upsert(rows, { onConflict: "community_day,discord_id", ignoreDuplicates: true });
      if (uErr) throw uErr;
    }
    results.push({ day, read: msgs.length, recorded: rows.length, ...(stopped ? { stopped } : {}) });
  }
  return { status: "counted", days: results };
}

Deno.serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  try {
    if (await secretOk(req)) return jsonResponse(await run());

    const auth = await requireStaff(req);
    if ("error" in auth) return auth.error;
    const body = await req.json().catch(() => ({}));
    if (body?.action !== "count_now") return jsonResponse({ error: "action must be 'count_now'" }, 400);
    return jsonResponse(await run());
  } catch (e) {
    console.error("qotd-count error", e);
    return jsonResponse({ error: "Something went wrong." }, 500);
  }
});

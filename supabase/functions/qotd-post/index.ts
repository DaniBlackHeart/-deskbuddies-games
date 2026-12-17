// qotd-post
// Posts the day's Question of the Day in the QOTD channel and opens its thread.
// See migrations 0138 and 0139 and claude/Debbie_QOTD_Spec_Draft_v0_2026-12-16.md.
//
// Who may call it:
//   * the schedule (pg_cron), with the header  x-qotd-secret: <qotd_settings.cron_secret> (migration 0140)
//   * staff (Mod or Admin), with their normal sign-in:  { action: "post_now" }
// Everything else is refused. Deploy it with --no-verify-jwt: the schedule has no user token, and this
// function checks its own secret or the staff sign-in on every request.
//
// What it does (one question per day, never twice):
//   1. Feature flag (qotd_settings.is_enabled), channel and bot token must all be set, else it does nothing.
//   2. From 8:00 am Manila time (the scheduled call waits for it; post_now does not).
//   3. Picks or reads today's row (ensure_qotd_day), claims it for 3 minutes (qotd_claim_post), posts the
//      question as real text with the theme banner, opens a thread, saves the message and thread ids.
//   4. If Discord accepts the post but refuses the thread, the post is saved and a later run adds the thread.
// Answer text is never read here. The bot needs no Message Content permission.

import { jsonResponse, handleOptions, getAdminClient, requireStaff } from "../_shared/utils.ts";

const DISCORD = "https://discord.com/api/v10";
const POST_HOUR_MANILA = 8;
const MANILA_OFFSET_H = 8;
const THREAD_ARCHIVE_MINUTES = 4320; // 3 days: late replies are allowed, they just earn no marks

type Result = { status: string; thread?: boolean };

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

function manilaHour(): number {
  return (new Date().getUTCHours() + MANILA_OFFSET_H) % 24;
}

function threadName(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  const label = d.toLocaleDateString("en-US", { timeZone: "UTC", day: "numeric", month: "short" });
  return `QOTD · ${label}`;
}

async function discord(path: string, token: string, body: unknown): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    return await fetch(`${DISCORD}${path}`, {
      method: "POST",
      headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function run(manual: boolean): Promise<Result> {
  const admin = getAdminClient();

  const { data: settings, error: sErr } = await admin
    .from("qotd_settings")
    .select("is_enabled,channel_id,banner_base_url")
    .eq("id", true)
    .single();
  if (sErr) throw sErr;
  const token = Deno.env.get("DISCORD_BOT_TOKEN");
  if (!settings.is_enabled) return { status: "off" };
  if (!settings.channel_id) return { status: "no_channel" };
  if (!token) return { status: "no_bot_token" };
  if (!manual && manilaHour() < POST_HOUR_MANILA) return { status: "too_early" };

  const { data: todayStr, error: dErr } = await admin.rpc("community_today");
  if (dErr || !todayStr) throw dErr ?? new Error("no community day");
  const today = String(todayStr);

  const { data: picked, error: pErr } = await admin.rpc("ensure_qotd_day", { p_day: today });
  if (pErr) throw pErr;
  const row = (picked ?? [])[0] as
    | { out_text: string; out_theme: string; out_banner: string | null; out_message_id: string | null; out_thread_id: string | null }
    | undefined;
  if (!row) return { status: "empty_pool" };
  if (row.out_message_id && row.out_thread_id) return { status: "already_posted" };

  const { data: claimed, error: cErr } = await admin.rpc("qotd_claim_post", { p_day: today });
  if (cErr) throw cErr;
  if (!claimed) return { status: "busy" };

  const fail = async (code: string): Promise<Result> => {
    await admin.from("qotd_days").update({ post_error: code, posting_started_at: null }).eq("community_day", today);
    console.error("qotd-post failed:", code);
    return { status: `failed_${code}` };
  };

  try {
    let messageId = row.out_message_id;

    if (!messageId) {
      const banner = row.out_banner ? `${row.out_banner}.png` : `qotd-${row.out_theme}.png`;
      const base = settings.banner_base_url?.replace(/\/+$/, "");
      // One embed, as designed on the canvas: a small label, the question in bold, the banner inside.
      // The question is real text (the embed title), not baked into the picture.
      const embed: Record<string, unknown> = {
        author: { name: "QUESTION OF THE DAY" },
        title: row.out_text.slice(0, 256),
        color: 0xB5573A, // terracotta
      };
      if (base) embed.image = { url: `${base}/${banner}` };
      const payload: Record<string, unknown> = { embeds: [embed], allowed_mentions: { parse: [] } };

      const res = await discord(`/channels/${settings.channel_id}/messages`, token, payload);
      if (!res.ok) return await fail(res.status === 429 ? "rate_limited" : `http_${res.status}`);
      const msg = (await res.json().catch(() => null)) as { id?: string } | null;
      if (!msg?.id) return await fail("no_message_id");
      messageId = msg.id;

      // Save the post at once, so a later run can never post it again.
      const { error: uErr } = await admin
        .from("qotd_days")
        .update({ message_id: messageId, posted_at: new Date().toISOString(), post_error: null })
        .eq("community_day", today);
      if (uErr) console.error("qotd-post: post sent but not saved", uErr);
    }

    let threadId: string | null = null;
    const t = await discord(`/channels/${settings.channel_id}/messages/${messageId}/threads`, token, {
      name: threadName(today),
      auto_archive_duration: THREAD_ARCHIVE_MINUTES,
    });
    if (t.ok) threadId = ((await t.json().catch(() => null)) as { id?: string } | null)?.id ?? null;

    await admin
      .from("qotd_days")
      .update({ thread_id: threadId, posting_started_at: null, post_error: threadId ? null : `thread_http_${t.status}` })
      .eq("community_day", today);
    return { status: "posted", thread: !!threadId };
  } catch (e) {
    return await fail((e as Error)?.name === "AbortError" ? "timeout" : "network");
  }
}

Deno.serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  try {
    if (await secretOk(req)) return jsonResponse(await run(false));

    const auth = await requireStaff(req);
    if ("error" in auth) return auth.error;
    const body = await req.json().catch(() => ({}));
    if (body?.action !== "post_now") return jsonResponse({ error: "action must be 'post_now'" }, 400);
    return jsonResponse(await run(true));
  } catch (e) {
    console.error("qotd-post error", e);
    return jsonResponse({ error: "Something went wrong." }, 500);
  }
});

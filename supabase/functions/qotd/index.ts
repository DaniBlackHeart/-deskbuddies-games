// qotd
// Question of the Day. See migration 0138 and claude/Debbie_QOTD_Spec_Draft_v0_2026-12-16.md.
//   { action: "today" } -> what the Common Room card shows:
//       { enabled: false }                                  feature is off (card stays hidden)
//       { enabled: true, state: "today" | "yesterday" | "none", question, banner, thread_url,
//         channel_url, week: { count, target }, answered_today, post_time_label }
// Members only (requireMember). Read side only in this slice: nothing here posts to Discord, reads a
// thread, counts an answer for anyone, or pays anything. Answer text is never stored or sent.
// The browser never says what day it is, which question is today's, or what its own count is.

import { jsonResponse, handleOptions, getAdminClient, requireMember } from "../_shared/utils.ts";

type DayRow = {
  out_day: string;
  out_key: string;
  out_text: string;
  out_theme: string;
  out_banner: string | null;
  out_message_id: string | null;
  out_thread_id: string | null;
  out_posted_at: string | null;
};

const POST_TIME_LABEL = "8:00 am Philippine time"; // decided 16 Dec; the posting job (later slice) owns the real time

function shiftDay(day: string, delta: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

/** Banner file name: a pinned-date override, else the question's theme. Files live in frontend/public/qotd/. */
function bannerFor(theme: string, override: string | null): string {
  return override ? `${override}.png` : `qotd-${theme}.png`;
}

function threadUrl(guildId: string | undefined, threadId: string | null): string | null {
  return guildId && threadId ? `https://discord.com/channels/${guildId}/${threadId}` : null;
}

function shape(row: DayRow, guildId: string | undefined) {
  return {
    day: row.out_day,
    text: row.out_text,
    theme: row.out_theme,
    banner: bannerFor(row.out_theme, row.out_banner),
    thread_url: threadUrl(guildId, row.out_thread_id),
  };
}

Deno.serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  const auth = await requireMember(req);
  if ("error" in auth) return auth.error;
  const { user } = auth;

  try {
    const body = await req.json().catch(() => ({}));
    if (body?.action !== "today") return jsonResponse({ error: "action must be 'today'" }, 400);

    const admin = getAdminClient();

    const { data: settings, error: sErr } = await admin
      .from("qotd_settings")
      .select("is_enabled,channel_id,weekly_target")
      .eq("id", true)
      .single();
    if (sErr) throw sErr;
    if (!settings.is_enabled) return jsonResponse({ enabled: false });

    const { data: todayStr, error: dErr } = await admin.rpc("community_today");
    if (dErr || !todayStr) throw dErr ?? new Error("no community day");
    const today = String(todayStr);
    const guildId = Deno.env.get("DISCORD_GUILD_ID");
    const channelUrl = guildId && settings.channel_id ? `https://discord.com/channels/${guildId}/${settings.channel_id}` : null;

    // Today's pick is stored on the first request. An empty pool returns no row.
    const { data: picked, error: pErr } = await admin.rpc("ensure_qotd_day", { p_day: today });
    if (pErr) throw pErr;
    const todayRow = ((picked ?? []) as DayRow[])[0] ?? null;

    // Before Debbie has posted today's question, show yesterday's, marked "Yesterday".
    let state: "today" | "yesterday" | "none" = "none";
    let shown: DayRow | null = null;
    if (todayRow && todayRow.out_posted_at) {
      state = "today";
      shown = todayRow;
    } else {
      const yDay = shiftDay(today, -1);
      const { data: y, error: yErr } = await admin
        .from("qotd_days")
        .select("community_day,question_key,message_id,thread_id,posted_at,qotd_questions(text,theme,banner)")
        .eq("community_day", yDay)
        .not("posted_at", "is", null)
        .maybeSingle();
      if (yErr) throw yErr;
      if (y) {
        const q = y.qotd_questions as unknown as { text: string; theme: string; banner: string | null };
        state = "yesterday";
        shown = {
          out_day: y.community_day,
          out_key: y.question_key,
          out_text: q.text,
          out_theme: q.theme,
          out_banner: q.banner,
          out_message_id: y.message_id,
          out_thread_id: y.thread_id,
          out_posted_at: y.posted_at,
        };
      }
    }

    if (!shown) return jsonResponse({ enabled: true, state: "none", channel_url: channelUrl, post_time_label: POST_TIME_LABEL });

    const { data: weekCount, error: wErr } = await admin.rpc("qotd_week_count", { p_user: user.id, p_day: today });
    if (wErr) throw wErr;
    // A number only for today's answers: no names, no text.
    const { data: answeredToday } = state === "today" ? await admin.rpc("qotd_answer_count", { p_day: today }) : { data: null };

    return jsonResponse({
      enabled: true,
      state,
      question: shape(shown, guildId),
      channel_url: channelUrl,
      week: { count: Number(weekCount ?? 0), target: settings.weekly_target },
      answered_today: state === "today" ? Number(answeredToday ?? 0) : null,
      post_time_label: POST_TIME_LABEL,
    });
  } catch (e) {
    console.error("qotd failed", e);
    return jsonResponse({ error: "Something went wrong. Please try again." }, 500);
  }
});

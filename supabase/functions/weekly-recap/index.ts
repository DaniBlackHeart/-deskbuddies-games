// weekly-recap
// Builds the frozen snapshot of the week that just closed (migration 0156) and posts it to Discord.
//
// Who may call it:
//   * the schedule (pg_cron), header  x-recap-secret: <weekly_recap_settings.cron_secret>
//   * an Admin with their normal sign-in
// Body (all optional):  { "step": "build" | "post", "week": "YYYY-MM-DD" }
//   step "build"  freezes the snapshot only (schedule it about 30 minutes before the post)
//   step "post"   (default) builds if missing, then posts once. A second call never posts the same week twice.
//   week          a closed Monday to build or send; default = the last closed week
// Deploy with --no-verify-jwt (the schedule has no user token; this function checks its own secret or the Admin sign-in).
// Off unless bot_settings.bot_enabled is true AND weekly_recap_settings.mode is 'dry' or 'public'.
//   dry    -> posts to dry_channel_id, kind 'dry' (a mod/test channel). Marked "dry run" in the post.
//   public -> posts to public_channel_id, kind 'public'.

import { jsonResponse, handleOptions, getAdminClient, requireAdmin } from "../_shared/utils.ts";
import { botGate, sendDiscordMessage } from "../_shared/discordBot.ts";
import { recapEmbed, alertText, type RecapPayload } from "../_shared/recapText.ts";

async function secretOk(req: Request): Promise<boolean> {
  const got = req.headers.get("x-recap-secret");
  if (!got) return false;
  const { data } = await getAdminClient().from("weekly_recap_settings").select("cron_secret").eq("id", true).single();
  const want = data?.cron_secret as string | null | undefined;
  if (!want || want.length < 24 || got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;
  try {
    if (!(await secretOk(req))) {
      const auth = await requireAdmin(req);
      if ("error" in auth) return auth.error;
    }
    const body = (await req.json().catch(() => ({}))) as { step?: string; week?: string };
    const step = body.step === "build" ? "build" : "post";
    const admin = getAdminClient();

    const gate = await botGate(admin);
    if (!gate.botEnabled) return jsonResponse({ status: "bot_off" });

    const { data: s, error: sErr } = await admin.from("weekly_recap_settings").select("mode,dry_channel_id,public_channel_id").eq("id", true).single();
    if (sErr) throw sErr;
    if (s.mode === "off") return jsonResponse({ status: "off" });

    let week = body.week ?? null;
    if (week !== null && !/^\d{4}-\d{2}-\d{2}$/.test(week)) return jsonResponse({ error: "week must be YYYY-MM-DD" }, 400);
    if (!week) {
      const { data: t, error: tErr } = await admin.rpc("weekly_recap_target");
      if (tErr) throw tErr;
      week = t as string;
    }

    const { data: built, error: bErr } = await admin.rpc("weekly_recap_build", { p_week: week });
    if (bErr) return jsonResponse({ error: "That week cannot be built yet (it must be a closed Monday)." }, 400);
    if (step === "build") return jsonResponse({ status: "built", week });

    const kind = s.mode === "public" ? "public" : "dry";
    const channel = (kind === "public" ? s.public_channel_id : s.dry_channel_id) as string | null;
    if (!channel) return jsonResponse({ status: "no_channel", week, kind });
    const token = Deno.env.get("DISCORD_BOT_TOKEN");
    if (!token) return jsonResponse({ status: "no_bot_token", week, kind });

    const { data: claimed, error: cErr } = await admin.rpc("weekly_recap_claim", { p_week: week, p_kind: kind });
    if (cErr) throw cErr;
    if (!claimed) return jsonResponse({ status: "nothing_to_do", week, kind }); // already posted, claimed by another run, or out of tries

    const key = { week_start: week, kind };
    const res = await sendDiscordMessage(token, channel, { embeds: [recapEmbed(built as RecapPayload, kind === "dry")] });
    if (res.ok) {
      await admin.from("weekly_recap_posts").update({ message_id: res.id, posted_at: new Date().toISOString(), claim_until: null, error_code: null }).match(key);
      return jsonResponse({ status: "posted", week, kind });
    }

    // Failed: a rate limit is only a wait; everything else counts as a try.
    const { data: row } = await admin.from("weekly_recap_posts").select("attempts").match(key).single();
    const attempts = (row?.attempts ?? 0) + (res.code === "rate_limited" ? 0 : 1);
    await admin.from("weekly_recap_posts").update({ claim_until: null, error_code: res.code, attempts }).match(key);
    console.error("weekly-recap failed:", res.code);

    if (attempts >= 5 && gate.alertsChannelId) {
      const a = await sendDiscordMessage(token, gate.alertsChannelId, {
        embeds: [{ description: alertText([res.code]), color: 0xc0392b, footer: { text: "Debbie · Alert" } }],
      });
      if (a.ok) await admin.from("weekly_recap_posts").update({ alerted_at: new Date().toISOString() }).match(key);
    }
    return jsonResponse({ status: "failed", week, kind, code: res.code, attempts });
  } catch {
    console.error("weekly-recap failed");
    return jsonResponse({ error: "Something went wrong." }, 500);
  }
});

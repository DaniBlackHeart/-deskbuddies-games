// staff-log-mirror
// Copies staff actions to the Discord log channels (migration 0155): every action to the admin channel (except two viewing events),
// Desk Sticky actions also to the mod channel. Plain words, no reason text, no message text, nobody pinged. Failures are counted,
// retried up to 5 times, then one alert goes to the alerts channel.
//
// Who may call it:
//   * the schedule (pg_cron), with the header  x-mirror-secret: <staff_log_mirror_settings.cron_secret>
//   * an Admin, with their normal sign-in:  {}  (sends whatever is waiting now)
// Everything else is refused. Deploy it with --no-verify-jwt: the schedule has no user token, and this function checks its own
// secret or the Admin sign-in on every request.
// Off unless BOTH bot_settings.bot_enabled (the global switch) and staff_log_mirror_settings.is_enabled are true.

import { jsonResponse, handleOptions, getAdminClient, requireAdmin } from "../_shared/utils.ts";
import { botGate, sendDiscordMessage, sleep } from "../_shared/discordBot.ts";
import { staffLogEmbed } from "../_shared/staffLogText.ts";
import { channelHint } from "../_shared/alertHint.ts";

const MAX_PER_RUN = 20;
const GAP_MS = 1100; // Discord allows about 5 messages per 5 seconds in one channel

async function secretOk(req: Request): Promise<boolean> {
  const got = req.headers.get("x-mirror-secret");
  if (!got) return false;
  const { data } = await getAdminClient().from("staff_log_mirror_settings").select("cron_secret").eq("id", true).single();
  const want = data?.cron_secret as string | null | undefined;
  if (!want || want.length < 24 || got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}

type Due = { m_action_id: string; m_kind: "mod" | "admin"; m_action: string; m_actor: string | null; m_member: string | null; m_details: Record<string, unknown> | null; m_at: string };

Deno.serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;
  try {
    if (!(await secretOk(req))) {
      const auth = await requireAdmin(req);
      if ("error" in auth) return auth.error;
    }
    const admin = getAdminClient();
    const gate = await botGate(admin);
    if (!gate.botEnabled) return jsonResponse({ status: "bot_off", sent: 0, failed: 0 });

    const { data: s, error: sErr } = await admin.from("staff_log_mirror_settings").select("is_enabled,mod_channel_id,admin_channel_id").eq("id", true).single();
    if (sErr) throw sErr;
    if (!s.is_enabled) return jsonResponse({ status: "off", sent: 0, failed: 0 });
    const token = Deno.env.get("DISCORD_BOT_TOKEN");
    if (!token) return jsonResponse({ status: "no_bot_token", sent: 0, failed: 0 });
    const channels = { mod: s.mod_channel_id as string | null, admin: s.admin_channel_id as string | null };
    if (!channels.admin) return jsonResponse({ status: "no_channel", sent: 0, failed: 0 });

    const { data: due, error: dErr } = await admin.rpc("staff_log_mirror_due", { p_limit: MAX_PER_RUN });
    if (dErr) throw dErr;
    const rows = (due ?? []) as Due[];

    let sent = 0;
    let failed = 0;
    let stopped = false;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const key = { action_id: r.m_action_id, channel_kind: r.m_kind };
      const channel = channels[r.m_kind];
      const release = (code: string | null, counts: boolean) =>
        admin.from("staff_log_mirror").select("attempts").match(key).single().then(({ data }) =>
          admin.from("staff_log_mirror").update({ claim_until: null, error_code: code, attempts: (data?.attempts ?? 0) + (counts ? 1 : 0) }).match(key));
      if (stopped) { await release(null, false); continue; } // rate limited earlier in this run: let the next run take it
      if (!channel) { await release("no_channel", true); failed += 1; continue; }

      const res = await sendDiscordMessage(token, channel, {
        embeds: [staffLogEmbed({ action: r.m_action, actor: r.m_actor, member: r.m_member, details: r.m_details, at: r.m_at }, r.m_kind)],
      });
      if (res.ok) {
        await admin.from("staff_log_mirror").update({ message_id: res.id, posted_at: new Date().toISOString(), claim_until: null, error_code: null }).match(key);
        sent += 1;
      } else if (res.code === "rate_limited") {
        await release("rate_limited", false); // waiting is not a failed try
        stopped = true;
      } else {
        await release(res.code, true);
        failed += 1;
        console.error("staff-log-mirror failed:", res.code);
      }
      if (i < rows.length - 1) await sleep(GAP_MS);
    }

    // One alert for lines that ran out of tries. Marked only after the alert really went out.
    let alerted = 0;
    if (gate.alertsChannelId) {
      const { data: dead } = await admin.from("staff_log_mirror").select("action_id,channel_kind,error_code")
        .gte("attempts", 5).is("posted_at", null).is("alerted_at", null).limit(50);
      if (dead && dead.length > 0) {
        const codeList = [...new Set(dead.map((d: { error_code: string | null }) => d.error_code ?? "unknown"))];
        const text = `Staff log mirror: ${dead.length} line${dead.length === 1 ? "" : "s"} could not be sent after 5 tries (${codeList.join(", ")}). ` +
          `${channelHint(codeList)} The lines are still in the Admin log in the app.`;
        const a = await sendDiscordMessage(token, gate.alertsChannelId, { embeds: [{ description: text, color: 0xc0392b, footer: { text: "Debbie · Alert" } }] });
        if (a.ok) {
          for (const d of dead as { action_id: string; channel_kind: string }[]) {
            await admin.from("staff_log_mirror").update({ alerted_at: new Date().toISOString() }).match({ action_id: d.action_id, channel_kind: d.channel_kind });
          }
          alerted = dead.length;
        }
      }
    }
    return jsonResponse({ status: stopped ? "rate_limited" : "ok", sent, failed, alerted });
  } catch {
    console.error("staff-log-mirror failed");
    return jsonResponse({ error: "Something went wrong." }, 500);
  }
});

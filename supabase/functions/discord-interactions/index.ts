// discord-interactions
// Discord sends every button press (and a "ping" when you save the endpoint URL) to this one address.
//   Interactions Endpoint URL = https://<project>.supabase.co/functions/v1/discord-interactions
//
// Two kinds of caller:
//   1. Discord. Every request carries a signature. It is checked against the app's Public Key (secret DISCORD_PUBLIC_KEY)
//      before anything is read. A bad or missing signature is refused with 401. This is why the function is deployed with
//      --no-verify-jwt: Discord has no Supabase sign-in, the signature is its proof.
//   2. Staff: an Admin with their normal app sign-in, or the header x-checkin-secret (checkin_button_settings.post_secret). Body { "action": "post_panel" }: posts the check-in button message to the saved channel.
//
// The check-in button (custom_id "debbie_checkin"): answers within 3 seconds with a private "thinking" reply, then checks the
// person in exactly like the site does (same table, same reward key "checkin:<date>", so a day pays once whichever way
// they check in) and edits the private reply with the result. Only the person who pressed it ever sees the reply.
// Works only while bot_settings.bot_enabled AND checkin_button_settings.is_enabled are true.

import { jsonResponse, handleOptions, getAdminClient, requireAdmin } from "../_shared/utils.ts";
import { botGate, sendDiscordMessage } from "../_shared/discordBot.ts";
import { verifyDiscordRequest } from "../_shared/discordSignature.ts";
import { checkinReplyText, panelMessage, publicCheckinText, type ClaimOutcome } from "../_shared/checkinReply.ts";
import { plainName } from "../_shared/recapText.ts";

const DISCORD = "https://discord.com/api/v10";
const DAY_MS = 24 * 60 * 60 * 1000;
const EPHEMERAL = 64;

type Admin = ReturnType<typeof getAdminClient>;
type Interaction = {
  type: number;
  token: string;
  application_id: string;
  data?: { custom_id?: string };
  channel_id?: string;
  member?: { nick?: string | null; user?: { id?: string; global_name?: string | null; username?: string } };
  user?: { id?: string; global_name?: string | null; username?: string };
};

const dayNumber = (ymd: string) => Math.round(Date.parse(ymd + "T00:00:00Z") / DAY_MS);

/** Same streak rule as the site (daily-checkin): consecutive days ending today. */
async function currentStreak(admin: Admin, userId: string, today: string): Promise<number> {
  const { data, error } = await admin.from("daily_checkins").select("checkin_date").eq("user_id", userId)
    .order("checkin_date", { ascending: false }).limit(1000);
  if (error) throw error;
  const days = (data ?? []).map((r: { checkin_date: string }) => dayNumber(r.checkin_date));
  const t = dayNumber(today);
  if (days.length === 0 || (days[0] !== t && days[0] !== t - 1)) return 0;
  let n = 1;
  for (let i = 1; i < days.length; i++) {
    if (days[i] === days[i - 1] - 1) n++;
    else break;
  }
  return n;
}

async function claim(admin: Admin, discordUserId: string): Promise<{ outcome: ClaimOutcome; publicReplies: boolean }> {
  const gate = await botGate(admin);
  const { data: s } = await admin.from("checkin_button_settings").select("is_enabled,public_replies").eq("id", true).single();
  if (!gate.botEnabled || !s?.is_enabled) return { outcome: { kind: "resting" }, publicReplies: false };
  const outcome = await claimInner(admin, discordUserId);
  return { outcome, publicReplies: s.public_replies === true };
}

async function claimInner(admin: Admin, discordUserId: string): Promise<ClaimOutcome> {

  const { data: profile } = await admin.from("profiles").select("id,is_member").eq("discord_id", discordUserId).maybeSingle();
  if (!profile || !profile.is_member) return { kind: "not_linked" };

  const { data: today, error: tErr } = await admin.rpc("community_today");
  if (tErr || typeof today !== "string") throw tErr ?? new Error("no date");

  const { data: inserted, error: iErr } = await admin.from("daily_checkins")
    .upsert({ user_id: profile.id, checkin_date: today }, { onConflict: "user_id,checkin_date", ignoreDuplicates: true })
    .select("id");
  if (iErr) throw iErr;
  const newly = (inserted ?? []).length > 0;

  // Same reward key as the site, so a day pays once. Safe to call every time (it also repairs a payout that failed earlier).
  let xp = 0;
  let deskbits = 0;
  let granted = false;
  const { data: reward, error: rErr } = await admin.rpc("grant_reward", {
    p_user_id: profile.id,
    p_event_type: "daily_checkin",
    p_source_key: `checkin:${today}`,
    p_meta: {},
  });
  if (rErr) console.error("discord-interactions: grant_reward failed");
  else if (reward && (reward as { status?: string }).status === "granted") {
    granted = true;
    xp = Number((reward as { xp?: number }).xp ?? 0);
    deskbits = Number((reward as { deskbits?: number }).deskbits ?? 0);
  }
  const { error: pErr } = await admin.rpc("grant_paper_pal", { p_user: profile.id });
  if (pErr) console.error("discord-interactions: grant_paper_pal failed");

  const streak = await currentStreak(admin, profile.id, today);
  return { kind: "checked_in", newly: newly || granted, streak, xp, deskbits };
}

async function finishReply(appId: string, token: string, content: string) {
  try {
    const res = await fetch(`${DISCORD}/webhooks/${appId}/${token}/messages/@original`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
    });
    if (!res.ok) console.error("discord-interactions: reply edit failed", res.status);
  } catch {
    console.error("discord-interactions: reply edit failed (network)");
  }
}

async function deleteOriginal(appId: string, token: string): Promise<boolean> {
  try {
    const res = await fetch(`${DISCORD}/webhooks/${appId}/${token}/messages/@original`, { method: "DELETE" });
    return res.ok;
  } catch {
    return false;
  }
}

async function handlePress(i: Interaction) {
  let outcome: ClaimOutcome;
  let publicReplies = false;
  try {
    const id = i.member?.user?.id ?? i.user?.id;
    if (id) {
      const r = await claim(getAdminClient(), id);
      outcome = r.outcome;
      publicReplies = r.publicReplies;
    } else {
      outcome = { kind: "not_linked" };
    }
  } catch {
    console.error("discord-interactions: claim failed");
    outcome = { kind: "error" };
  }

  // A first check-in of the day, with public messages switched on: one public line in the channel, no ping,
  // and the private "thinking" reply is removed. If the public line cannot be posted, the person still gets their private reply.
  if (outcome.kind === "checked_in" && outcome.newly && publicReplies && i.channel_id) {
    const token = Deno.env.get("DISCORD_BOT_TOKEN");
    const u = i.member?.user ?? i.user;
    const name = plainName(i.member?.nick || u?.global_name || u?.username || "Someone") || "Someone";
    if (token) {
      const sent = await sendDiscordMessage(token, i.channel_id, { content: publicCheckinText(name, outcome) });
      if (sent.ok) {
        if (!(await deleteOriginal(i.application_id, i.token))) await finishReply(i.application_id, i.token, "You're checked in. ✅");
        return;
      }
      console.error("discord-interactions: public line failed", sent.code);
    }
  }
  await finishReply(i.application_id, i.token, checkinReplyText(outcome));
}

const reply = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

async function fromDiscord(req: Request): Promise<Response> {
  const publicKey = Deno.env.get("DISCORD_PUBLIC_KEY") ?? "";
  const raw = await req.text();
  const ok = await verifyDiscordRequest(publicKey, req.headers.get("x-signature-ed25519"), req.headers.get("x-signature-timestamp"), raw);
  if (!ok) return new Response("invalid request signature", { status: 401 });

  let i: Interaction;
  try {
    i = JSON.parse(raw) as Interaction;
  } catch {
    return new Response("bad request", { status: 400 });
  }

  if (i.type === 1) return reply({ type: 1 }); // PING: this is what saving the endpoint URL checks

  if (i.type === 3 && i.data?.custom_id === "debbie_checkin") {
    // Answer inside 3 seconds with a private "thinking" reply; do the real work after.
    const work = handlePress(i);
    // deno-lint-ignore no-explicit-any
    const rt = (globalThis as any).EdgeRuntime;
    if (rt?.waitUntil) rt.waitUntil(work);
    return reply({ type: 5, data: { flags: EPHEMERAL } });
  }
  return reply({ type: 4, data: { content: "I don't know that button yet.", flags: EPHEMERAL } });
}

async function postSecretOk(req: Request): Promise<boolean> {
  const got = req.headers.get("x-checkin-secret");
  if (!got) return false;
  const { data } = await getAdminClient().from("checkin_button_settings").select("post_secret").eq("id", true).single();
  const want = data?.post_secret as string | null | undefined;
  if (!want || want.length < 24 || got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}

async function fromAdmin(req: Request): Promise<Response> {
  if (!(await postSecretOk(req))) {
    const auth = await requireAdmin(req);
    if ("error" in auth) return auth.error;
  }
  const body = (await req.json().catch(() => ({}))) as { action?: string };
  if (body.action !== "post_panel") return jsonResponse({ error: "action must be 'post_panel'" }, 400);

  const admin = getAdminClient();
  const gate = await botGate(admin);
  if (!gate.botEnabled) return jsonResponse({ status: "bot_off" });
  const { data: s } = await admin.from("checkin_button_settings").select("channel_id,public_replies").eq("id", true).single();
  if (!s?.channel_id) return jsonResponse({ status: "no_channel" });
  const token = Deno.env.get("DISCORD_BOT_TOKEN");
  if (!token) return jsonResponse({ status: "no_bot_token" });

  const res = await sendDiscordMessage(token, s.channel_id as string, panelMessage(s.public_replies === true));
  if (!res.ok) return jsonResponse({ status: "failed", code: res.code });
  await admin.from("checkin_button_settings").update({ message_id: res.id, updated_at: new Date().toISOString() }).eq("id", true);
  return jsonResponse({ status: "posted", message_id: res.id });
}

Deno.serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;
  try {
    if (req.headers.get("x-signature-ed25519")) return await fromDiscord(req);
    return await fromAdmin(req);
  } catch {
    console.error("discord-interactions failed");
    return jsonResponse({ error: "Something went wrong." }, 500);
  }
});

// Shared Discord sending for NEW Debbie features (January release foundation). Older features keep their own code for now.
//   * sendDiscordMessage: one place for the timeout, the rate-limit answer and the short error codes.
//   * botGate: the global kill switch (bot_settings.bot_enabled) and the failure-alert channel.
// It never logs a token, a message body or a response body.

// deno-lint-ignore no-explicit-any
type Admin = any;

const DISCORD = "https://discord.com/api/v10";

export type SendResult = { ok: true; id: string } | { ok: false; code: string; retryAfterMs?: number };

export async function sendDiscordMessage(token: string, channelId: string, payload: Record<string, unknown>): Promise<SendResult> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(`${DISCORD}/channels/${channelId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json" },
      // Nobody is ever pinged by a log line.
      body: JSON.stringify({ allowed_mentions: { parse: [] }, ...payload }),
      signal: ctrl.signal,
    });
    if (res.status === 429) {
      const j = (await res.json().catch(() => null)) as { retry_after?: number } | null;
      return { ok: false, code: "rate_limited", retryAfterMs: Math.ceil((j?.retry_after ?? 5) * 1000) };
    }
    if (!res.ok) return { ok: false, code: `http_${res.status}` };
    const msg = (await res.json().catch(() => null)) as { id?: string } | null;
    return msg?.id ? { ok: true, id: msg.id } : { ok: false, code: "no_message_id" };
  } catch {
    return { ok: false, code: "network" };
  } finally {
    clearTimeout(timer);
  }
}

export type BotGate = { botEnabled: boolean; alertsChannelId: string | null };

/** The global switch. Off (or unreadable) means every new Debbie sender stops. */
export async function botGate(admin: Admin): Promise<BotGate> {
  const { data, error } = await admin.from("bot_settings").select("bot_enabled,alerts_channel_id").eq("id", true).single();
  if (error || !data) return { botEnabled: false, alertsChannelId: null };
  return { botEnabled: data.bot_enabled === true, alertsChannelId: data.alerts_channel_id ?? null };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

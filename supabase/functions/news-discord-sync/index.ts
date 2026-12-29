// news-discord-sync
// Sends What's new posts to the Discord news channel (migration 0149): scheduled posts that have gone live, edits, and retries.
//
// Who may call it:
//   * the schedule (pg_cron), with the header  x-news-secret: <news_discord_settings.cron_secret>
//   * an Admin, with their normal sign-in:  {}  (sends whatever is due now)
// Everything else is refused. Deploy it with --no-verify-jwt: the schedule has no user token, and this function checks its own
// secret or the Admin sign-in on every request. The save in admin-news-posts also sends right away, so this is the safety net.

import { jsonResponse, handleOptions, getAdminClient, requireAdmin } from "../_shared/utils.ts";
import { syncNewsDiscord } from "../_shared/newsDiscord.ts";

async function secretOk(req: Request): Promise<boolean> {
  const got = req.headers.get("x-news-secret");
  if (!got) return false;
  const { data } = await getAdminClient().from("news_discord_settings").select("cron_secret").eq("id", true).single();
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
    const result = await syncNewsDiscord(getAdminClient());
    return jsonResponse(result);
  } catch {
    console.error("news-discord-sync failed");
    return jsonResponse({ error: "Something went wrong." }, 500);
  }
});

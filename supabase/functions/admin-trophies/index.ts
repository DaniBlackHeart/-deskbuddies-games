// admin-trophies
// Admin-only trophy grants (migration 0114, building on 0107). Checked on the server on every call. Founding Member can't be granted here.
//   { action: "overview", key }                                -> { trophies, granted, waiting, rounds }
//   { action: "preview", key, round, entries: string[] }       -> { rows: [{ entry, status, name? }] }   nothing is written
//   { action: "grant", key, round, entries, reason }           -> { ok: true, granted, held, skipped }
//   { action: "member_grants", user_id? | discord_id? }        -> { name, user_id, discord_id, grants: [{ key, trophy, round, at, waiting }] }
//   { action: "revoke", user_id? | discord_id?, key, round, reason } -> { ok: true }
// Entries are member names or Discord IDs, one per line (at most 50). A Discord ID with no Debbie account yet is checked against the Discord server:
// in the server -> "held" until that person first signs in; not in the server -> skipped. A Discord check that fails is skipped, never guessed.
// Status words: will_grant, already, held, already_held, not_in_server, not_found, ambiguous, unchecked.
// The round label and the reason are admin-only and are never sent to members.

import { jsonResponse, handleOptions, getAdminClient, requireAdmin } from "../_shared/utils.ts";

const MESSAGES: Record<string, string> = {
  bad_reason: "Please add a short reason (3 to 200 characters).",
  bad_round: "Add a round or label (1 to 60 characters).",
  bad_trophy: "That trophy can’t be granted here. Founding Member comes from a Foundie claim.",
  bad_input: "Add between 1 and 50 entries, one per line.",
  missing: "That grant wasn’t found. It may already be taken back.",
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DISCORD_ID = /^\d{15,25}$/;
const KEY = /^[a-z0-9_]{1,40}$/;

type Row = { entry: string; kind: string; status: string; user_id?: string; name?: string; discord_id?: string };

function clean(entries: unknown): string[] {
  if (!Array.isArray(entries)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of entries) {
    const e = String(raw ?? "").trim().slice(0, 60);
    if (!e || seen.has(e.toLowerCase())) continue;
    seen.add(e.toLowerCase());
    out.push(e);
  }
  return out;
}

/** Is this Discord ID in the server? true / false, or null when Discord can't say right now. */
async function inServer(id: string): Promise<boolean | null> {
  const token = Deno.env.get("DISCORD_BOT_TOKEN");
  const guild = Deno.env.get("DISCORD_GUILD_ID");
  if (!token || !guild) return null;
  try {
    const res = await fetch(`https://discord.com/api/v10/guilds/${guild}/members/${id}`, { headers: { Authorization: `Bot ${token}` }, signal: AbortSignal.timeout(6000) });
    if (res.status === 200) return true;
    if (res.status === 404) return false;
    return null;
  } catch {
    return null;
  }
}

async function resolve(admin: ReturnType<typeof getAdminClient>, key: string, round: string, entries: string[]): Promise<Row[]> {
  const { data, error } = await admin.rpc("staff_trophy_resolve", { p_key: key, p_instance: round, p_entries: entries });
  if (error) throw error;
  const rows = (data ?? []) as Row[];
  for (const r of rows) {
    if (r.status !== "no_account" || !r.discord_id) continue;
    const here = await inServer(r.discord_id);
    r.status = here === true ? "held" : here === false ? "not_in_server" : "unchecked";
  }
  return rows;
}

Deno.serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  const auth = await requireAdmin(req);
  if ("error" in auth) return auth.error;
  const me = auth.user.id;

  try {
    const body = await req.json().catch(() => ({}));
    const admin = getAdminClient();
    const reason = String(body?.reason ?? "");
    const key = typeof body?.key === "string" && KEY.test(body.key) ? body.key : "";
    const round = String(body?.round ?? "").trim();

    if (body?.action === "overview") {
      const { data, error } = await admin.rpc("staff_trophy_overview", { p_key: key });
      if (error) throw error;
      return jsonResponse(data);
    }

    if (body?.action === "preview" || body?.action === "grant") {
      const entries = clean(body?.entries);
      if (!key || entries.length < 1 || entries.length > 50) return jsonResponse({ error: MESSAGES.bad_input }, 400);
      if (round.length < 1 || round.length > 60) return jsonResponse({ error: MESSAGES.bad_round }, 400);
      if (key === "founding_member") return jsonResponse({ error: MESSAGES.bad_trophy }, 400);
      const rows = await resolve(admin, key, round, entries);
      if (body.action === "preview") return jsonResponse({ rows: rows.map((r) => ({ entry: r.entry, status: r.status, name: r.name ?? null })) });

      const items = rows
        .filter((r) => r.status === "will_grant" || r.status === "held")
        .map((r) => (r.status === "will_grant" ? { user_id: r.user_id } : { discord_id: r.discord_id }));
      if (items.length === 0) return jsonResponse({ error: "Nothing to grant: every line was skipped. Check the preview." }, 409);
      const { data, error } = await admin.rpc("staff_trophy_apply", { p_actor: me, p_key: key, p_instance: round, p_reason: reason, p_items: items });
      if (error) throw error;
      const status = String(data?.status ?? "");
      if (status === "ok") return jsonResponse({ ok: true, granted: data.granted, held: data.held, skipped: data.skipped + (rows.length - items.length) });
      return jsonResponse({ error: MESSAGES[status] ?? "That didn’t work." }, 400);
    }

    const uid = typeof body?.user_id === "string" && UUID.test(body.user_id) ? body.user_id : null;
    const did = typeof body?.discord_id === "string" && DISCORD_ID.test(body.discord_id.trim()) ? body.discord_id.trim() : null;

    if (body?.action === "member_grants") {
      if (!uid && !did) return jsonResponse({ error: "No member found." }, 404);
      const { data, error } = await admin.rpc("staff_trophy_member_grants", { p_user: uid, p_discord: did });
      if (error) throw error;
      if (data?.status === "none") return jsonResponse({ error: "No member found." }, 404);
      return jsonResponse(data);
    }

    if (body?.action === "revoke") {
      if ((!uid && !did) || !key || round.length < 1) return jsonResponse({ error: MESSAGES.missing }, 404);
      const { data, error } = await admin.rpc("staff_trophy_revoke", { p_actor: me, p_user: uid, p_discord: did, p_key: key, p_instance: round, p_reason: reason });
      if (error) throw error;
      const status = String(data?.status ?? "");
      if (status === "ok") return jsonResponse({ ok: true });
      return jsonResponse({ error: MESSAGES[status] ?? "That didn’t work." }, status === "missing" ? 404 : 400);
    }

    return jsonResponse({ error: "unknown action" }, 400);
  } catch {
    console.error("admin-trophies failed");
    return jsonResponse({ error: "Something went wrong." }, 500);
  }
});

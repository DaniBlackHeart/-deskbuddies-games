// admin-support
// Admin-only: check "I sent my support" claims (migration 0108). Admins only, checked on the server on every call (a Mod cannot use this).
//   { action: "queue", status: "waiting" | "checked" } -> { rows: [{ id, member, amount, reference, proof_url, note, board, status, at, checked_at, checked_by, reason }] }
//   { action: "set", id, outcome: "confirm" | "unmatched", reason? } -> { ok: true }     "unmatched" needs a reason (3 to 200 characters)
// The screenshot is shown through a link that expires in 2 minutes; the bucket itself is private. Opening the queue is not logged; every
// confirm / unmatched is recorded in the Admin log with the Admin's name (never the reference, amount, screenshot or note).
// Confirming adds the member to The Thank-You Board list (their own choice). The 30-day Lamplighter role is given BY HAND in Discord.

import { jsonResponse, handleOptions, getAdminClient, requireAdmin } from "../_shared/utils.ts";

const BUCKET = "support-proofs";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MESSAGES: Record<string, string> = {
  bad_outcome: "That action is not available.",
  bad_reason: "Please add a short reason (3 to 200 characters).",
  gone: "That claim wasn’t found.",
  already: "That claim was already checked.",
};

Deno.serve(async (req) => {
  const opt = handleOptions(req);
  if (opt) return opt;
  try {
    const auth = await requireAdmin(req);
    if ("error" in auth) return auth.error;
    const admin = getAdminClient();
    const body = await req.json().catch(() => ({}));
    const action = typeof body?.action === "string" ? body.action : "queue";

    // Remove screenshots whose retention has passed (queued by the nightly purge). A few at a time.
    try {
      const { data: trash } = await admin.from("support_proof_trash").select("path").order("queued_at").limit(25);
      if (trash && trash.length) {
        const paths = trash.map((r: { path: string }) => r.path);
        const { error } = await admin.storage.from(BUCKET).remove(paths);
        if (!error) await admin.from("support_proof_trash").delete().in("path", paths);
      }
    } catch { console.error("support proof sweep failed"); }

    if (action === "set") {
      const id = typeof body?.id === "string" ? body.id : "";
      if (!UUID.test(id)) return jsonResponse({ error: "Bad request" }, 400);
      const { data, error } = await admin.rpc("support_claim_set", {
        p_id: id, p_actor: auth.user.id, p_outcome: body?.outcome, p_reason: typeof body?.reason === "string" ? body.reason : null,
      });
      if (error) throw error;
      if (data !== "ok") return jsonResponse({ error: MESSAGES[data as string] ?? "That didn’t work." }, data === "gone" || data === "already" ? 409 : 400);
      return jsonResponse({ ok: true });
    }
    if (action !== "queue") return jsonResponse({ error: "Unknown action" }, 400);

    const status = body?.status === "checked" ? "checked" : "waiting";
    const { data, error } = await admin.rpc("support_claims_queue", { p_status: status });
    if (error) throw error;
    const rows = (data ?? []) as { proof_path: string | null }[];
    const paths = rows.map((r) => r.proof_path).filter((x): x is string => !!x);
    const signed = new Map<string, string>();
    if (paths.length) {
      const { data: urls } = await admin.storage.from(BUCKET).createSignedUrls(paths, 120);
      for (const u of urls ?? []) if (u.path && u.signedUrl) signed.set(u.path, u.signedUrl);
    }
    return jsonResponse({
      rows: rows.map((r) => {
        const { proof_path, ...rest } = r as Record<string, unknown> & { proof_path: string | null };
        return { ...rest, proof_url: proof_path ? signed.get(proof_path) ?? null : null };
      }),
    });
  } catch (err) {
    console.error("admin-support failed:", err);
    return jsonResponse({ error: "Something went wrong" }, 500);
  }
});

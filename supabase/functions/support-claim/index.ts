// support-claim
// Keep the Desk Lit: a member tells Debbie they sent support (payment itself happens outside Debbie, migration 0108).
//   { action: "mine" }  -> { open, rows: [{ id, amount, at, board, status }] }      never the reference, screenshot or note
//   { action: "submit", amount, reference, board: "named"|"unnamed", note?, request_id, proof_b64 }  -> { status: "created"|"duplicate", rows }
// proof_b64 = one JPEG (3 MB max), base64, saved in the PRIVATE support-proofs bucket. The browser never says a payment is verified:
// a claim starts "waiting" and only an Admin can confirm it (admin-support).

import { jsonResponse, handleOptions, getAdminClient, requireMember } from "../_shared/utils.ts";

const BUCKET = "support-proofs";
const MAX_BYTES = 3 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REFUSALS: Record<string, [number, string]> = {
  not_member: [403, "Membership required."],
  closed: [409, "Support isn’t open yet."],
  bad_amount: [400, "Enter a whole amount in pesos."],
  bad_ref: [400, "Please add your receipt reference (3 to 60 characters)."],
  bad_note: [400, "The note can be up to 200 characters."],
  bad_board: [400, "Please choose whether to be named."],
  bad_photo: [400, "That screenshot could not be used. Try another one."],
  too_many: [429, "You already have three waiting to be checked. We will let you know when they are done."],
};

function fromBase64(b64: string): Uint8Array | null {
  try {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch { return null; }
}
const looksLikeJpeg = (b: Uint8Array) =>
  b.length > 1000 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff && b[b.length - 2] === 0xff && b[b.length - 1] === 0xd9;

Deno.serve(async (req) => {
  const opt = handleOptions(req);
  if (opt) return opt;
  try {
    const auth = await requireMember(req);
    if ("error" in auth) return auth.error;
    const uid = auth.user.id;
    const admin = getAdminClient();
    const body = await req.json().catch(() => ({}));
    const action = typeof body?.action === "string" ? body.action : "mine";

    const mine = async () => {
      const { data, error } = await admin.rpc("support_claims_mine", { p_user: uid });
      if (error) throw error;
      return data;
    };

    if (action === "submit") {
      const { amount, reference, board, note, request_id: rid, proof_b64: proof } = body ?? {};
      if (typeof rid !== "string" || !UUID.test(rid)) return jsonResponse({ error: "Bad request" }, 400);
      if (!Number.isInteger(amount)) return jsonResponse({ error: REFUSALS.bad_amount[1] }, 400);
      if (typeof reference !== "string") return jsonResponse({ error: REFUSALS.bad_ref[1] }, 400);
      if (typeof proof !== "string" || proof.length > Math.ceil(MAX_BYTES * 1.4)) return jsonResponse({ error: REFUSALS.bad_photo[1] }, 400);
      const bytes = fromBase64(proof);
      if (!bytes || !looksLikeJpeg(bytes) || bytes.length > MAX_BYTES) return jsonResponse({ error: REFUSALS.bad_photo[1] }, 400);

      const path = `${uid}/${rid.toLowerCase()}.jpg`;
      const up = await admin.storage.from(BUCKET).upload(path, bytes, { contentType: "image/jpeg", upsert: false });
      const exists = !!up.error && /exist|duplicate/i.test(String(up.error.message ?? ""));
      if (up.error && !exists) {
        console.error("support proof upload failed");
        return jsonResponse({ error: REFUSALS.bad_photo[1] }, 400);
      }
      const { data, error } = await admin.rpc("support_claim_create", {
        p_user: uid, p_amount: amount, p_ref: reference, p_proof_path: path,
        p_note: typeof note === "string" ? note : null, p_board: board, p_request: rid.toLowerCase(),
      });
      if (error) throw error;
      const status = (data as { status: string }).status;
      if (status !== "created" && status !== "duplicate") {
        if (!exists) await admin.storage.from(BUCKET).remove([path]);   // nothing points at it, so do not keep it
        const [code, message] = REFUSALS[status] ?? [400, "That didn’t work."];
        return jsonResponse({ error: message, status }, code);
      }
      return jsonResponse({ status, rows: await mine() });
    }
    if (action !== "mine") return jsonResponse({ error: "Unknown action" }, 400);

    const { data: s } = await admin.from("support_settings").select("claims_open").eq("id", true).maybeSingle();
    return jsonResponse({ open: !!s?.claims_open, rows: await mine() });
  } catch (err) {
    console.error("support-claim failed:", err);
    return jsonResponse({ error: "Something went wrong" }, 500);
  }
});

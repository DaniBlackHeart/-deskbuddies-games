import { useRef, useState } from "react";
import { preparePhoto, type PreparedPhoto } from "../lib/commonRoomPhoto";
import type { Claim, ClaimInput } from "../lib/useSupportClaims";

// The "Support Debbie" card (design canvas: Keep the Desk Lit, 3 Dec 2026). Payment happens OUTSIDE Debbie: scan the QR in a
// bank or e-wallet app, then say you sent it. Receipt reference and a screenshot are both required. Debbie never asks for card,
// bank or e-wallet details. Nothing here is marked verified in the browser: a person on the team checks every claim.
// The QR is the GCash code from the design canvas (PLACEHOLDER until Rika confirms the account). It carries no amount.

const AMOUNTS = [100, 200, 300, 400, 500] as const;
const peso = (n: number) => "₱ " + String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

export default function SupportForm({
  name, onSubmit, last,
}: { name: string; onSubmit: (input: ClaimInput, requestId: string) => Promise<string | null>; last: Claim | null }) {
  const [amt, setAmt] = useState<number | "own">(AMOUNTS[0]);
  const [own, setOwn] = useState("");
  const [ref, setRef] = useState("");
  const [shot, setShot] = useState<PreparedPhoto | null>(null);
  const [shotName, setShotName] = useState("");
  const [shotErr, setShotErr] = useState("");
  const [note, setNote] = useState("");
  const [board, setBoard] = useState<"named" | "unnamed">("named");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState<{ board: "named" | "unnamed"; note: string } | null>(null);
  const requestId = useRef<string>(crypto.randomUUID());
  const fileRef = useRef<HTMLInputElement>(null);

  const ownN = parseInt(own.replace(/[^0-9]/g, ""), 10);
  const amount = amt === "own" ? (ownN > 0 ? ownN : 0) : amt;
  const hint = amount > 0 ? `Send ${peso(amount)} in your app, then come back here.` : "Type any amount you like in your app, then come back here.";
  const ready = ref.trim().length >= 3 && !!shot && amount > 0;

  async function pick(file: File | undefined) {
    if (!file) return;
    setShotErr("");
    const r = await preparePhoto(file);
    if ("error" in r) { setShotErr(r.error); return; }
    if (shot) URL.revokeObjectURL(shot.previewUrl);
    setShot(r.photo);
    setShotName(file.name);
  }

  async function send() {
    if (!ready || !shot) { setTried(true); return; }
    setBusy(true);
    setError("");
    const err = await onSubmit({ amount, reference: ref.trim(), board, note: note.trim(), proofBase64: shot.base64 }, requestId.current);
    setBusy(false);
    if (err) { setError(err); return; }
    setSent({ board, note: note.trim() });
  }

  function again() {
    if (shot) URL.revokeObjectURL(shot.previewUrl);
    setSent(null); setShot(null); setShotName(""); setRef(""); setNote(""); setTried(false); setError("");
    requestId.current = crypto.randomUUID();
  }

  // After sending: three plain steps. Waiting stays until a person checks it.
  const status = sent ? "waiting" : last && last.status !== "waiting" ? last.status : null;
  if (sent || (last && last.status === "waiting")) {
    const confirmed = last?.status === "confirmed" && !sent;
    return (
      <section className="kdl-card" aria-labelledby="kdl-sent">
        <h2 className="kdl-h2" id="kdl-sent">Sent. Waiting to be checked</h2>
        <ol className="kdl-steps">
          <li className="kdl-step kdl-step--done"><span className="kdl-step__n" aria-hidden="true">✓</span><span><b>Sent</b><br /><span className="kdl-muted kdl-small">Thank you for helping us keep the desk lit!</span></span></li>
          <li className={"kdl-step" + (confirmed ? " kdl-step--done" : " kdl-step--now")}><span className="kdl-step__n" aria-hidden="true">{confirmed ? "✓" : "2"}</span><span><b>Waiting to be checked</b><br /><span className="kdl-muted kdl-small">Kai checks each one manually.</span></span></li>
          <li className={"kdl-step" + (confirmed ? " kdl-step--done" : "")}><span className="kdl-step__n" aria-hidden="true">{confirmed ? "✓" : "3"}</span><span><b>Confirmed</b><br /><span className="kdl-muted kdl-small">You get the Lamplighter role for 30 days, with the same perks as Discord server boosters. Your name goes on The Thank-You Board right away if you chose that.</span></span></li>
        </ol>
        <p className="kdl-text"><b>Your name on The Thank-You Board:</b> {(sent?.board ?? last?.board) === "named" ? `Yes, once it is confirmed. Shown as “${name}”, never an amount or date.` : "No, you stay unnamed. Your thanks and Lamplighter role are the same."}</p>
        {sent?.note && <p className="kdl-text"><b>Your note:</b> “{sent.note}” Shared {sent.board === "named" ? "with your display name." : "without your name."}</p>}
        <p className="kdl-muted kdl-small" style={{ margin: 0 }}>We will let you know in Debbie when it is done. Your reference and screenshot are only seen by the person who checks.</p>
        <p className="kdl-muted kdl-small" style={{ margin: 0 }}>Sent the wrong amount? Message Kai.</p>
        <div><button type="button" className="kdl-btn" onClick={again}>Send another</button></div>
      </section>
    );
  }
  void status;

  return (
    <section className="kdl-card" aria-labelledby="kdl-ways">
      <div>
        <h2 className="kdl-h2" id="kdl-ways">Support Debbie</h2>
        <p className="kdl-muted" style={{ margin: "6px 0 0" }}>One time. Pay outside Debbie, then tell us you sent it.</p>
      </div>
      <div className="kdl-chips" role="radiogroup" aria-label="Amount">
        {AMOUNTS.map((a) => (
          <button key={a} type="button" role="radio" aria-checked={amt === a} className={"kdl-chip" + (amt === a ? " kdl-chip--on" : "")} onClick={() => setAmt(a)}>{peso(a)}</button>
        ))}
        <button type="button" role="radio" aria-checked={amt === "own"} className={"kdl-chip" + (amt === "own" ? " kdl-chip--on" : "")} onClick={() => setAmt("own")}>Your own amount</button>
      </div>
      {amt === "own" && (
        <label className="kdl-field">
          <span className="kdl-label">Your amount in pesos</span>
          <input className="kdl-input" inputMode="numeric" value={own} onChange={(e) => setOwn(e.target.value.replace(/[^0-9]/g, "").slice(0, 7))} />
        </label>
      )}
      <div className="kdl-qr">
        <img src="/support-qr.png" width={148} height={148} alt="Payment QR code for Debbie support, GCash" className="kdl-qr__img" />
        <div className="kdl-stack" style={{ flex: "1 1 160px", minWidth: 0 }}>
          <span className="kdl-label">Scan with your bank or e-wallet app</span>
          <span>DEBBIE</span>
          <span className="kdl-muted kdl-small">GCash. The code has no amount, so type yours in your app.</span>
        </div>
      </div>
      <p className="kdl-text"><b>{hint}</b></p>

      <label className="kdl-field">
        <span className="kdl-label">Receipt reference <span className="kdl-opt">(required)</span></span>
        <input className="kdl-input" value={ref} maxLength={60} onChange={(e) => setRef(e.target.value)} aria-describedby="kdl-ref-help" />
        <span className="kdl-muted kdl-small" id="kdl-ref-help">The number or code your bank or e-wallet app shows after you pay.</span>
      </label>

      <div className="kdl-field">
        <span className="kdl-label" id="kdl-shot-l">Screenshot of your payment <span className="kdl-opt">(required)</span></span>
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => void pick(e.target.files?.[0])} />
        <button type="button" className="kdl-btn kdl-shot" aria-labelledby="kdl-shot-l" onClick={() => fileRef.current?.click()}>
          <b>{shot ? "Attached" : "Add a screenshot"}</b>
          <span className="kdl-muted kdl-small">{shot ? `${shotName} · tap to change` : "Tap to choose an image from your phone or computer"}</span>
        </button>
        {shot && <img src={shot.previewUrl} alt="Your screenshot, preview" className="kdl-shot__prev" />}
        {shotErr && <p role="alert" className="kdl-small" style={{ margin: 0 }}>{shotErr}</p>}
        <span className="kdl-muted kdl-small">Cover your account or card number before you upload. Only the person who checks sees the screenshot and the reference.</span>
      </div>
      {tried && !ready && <p role="alert" className="kdl-need">Please add your receipt reference and a screenshot so we can check your support.</p>}

      <label className="kdl-field">
        <span className="kdl-label">A note for the shoutout <span className="kdl-opt">(optional)</span></span>
        <textarea className="kdl-input" rows={2} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} aria-describedby="kdl-note-help" />
        <span className="kdl-muted kdl-small" id="kdl-note-help">
          Debbie can share your note in a Discord thank-you channel{board === "named" ? ", with your display name" : ", without your name"}. Your screenshot and reference are never shown. {note.length} of 200
        </span>
      </label>

      <div className="kdl-field" role="radiogroup" aria-labelledby="kdl-board-l">
        <span className="kdl-label" id="kdl-board-l">Would you like your name on The Thank-You Board?</span>
        <span className="kdl-muted kdl-small">If yes, it goes up as soon as we confirm your support.</span>
        {([["named", "Yes, show my display name", `Shown as “${name}”, the name on your Debbie profile. Never an amount or date.`], ["unnamed", "No, keep me unnamed", "You still get your thanks and the Lamplighter role."]] as const).map(([k, t, d]) => (
          <button key={k} type="button" role="radio" aria-checked={board === k} className={"kdl-opt-card" + (board === k ? " kdl-opt-card--on" : "")} onClick={() => setBoard(k)}>
            <b>{t}</b><span className="kdl-muted kdl-small">{d}</span>
          </button>
        ))}
      </div>

      {error && <p role="alert" className="kdl-need">{error}</p>}
      <div><button type="button" className={"kdl-btn kdl-btn--primary" + (ready ? "" : " kdl-btn--dim")} disabled={busy} onClick={() => void send()}>{busy ? "Sending…" : "I sent my support"}</button></div>
      <p className="kdl-muted kdl-small" style={{ margin: 0 }}><b>Debbie never asks for card, bank or e-wallet details.</b> Amounts and the payee are not final.</p>
    </section>
  );
}

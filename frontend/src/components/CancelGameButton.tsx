import { useState } from "react";
import Modal from "./Modal";

// The lobby's "Cancel game" button and its "are you sure?" pop-up, shared by the party games.
// Layout follows the leave-game boards in "Debbie | Pop-ups and reward moments": keeping the game is the
// default button. The server still decides who may cancel and returns any buy-ins.

type Props = {
  game: string;
  buyin: number;
  busy: boolean;
  onConfirm: () => Promise<void>;
};

export default function CancelGameButton({ game, buyin, busy, onConfirm }: Props) {
  const [asking, setAsking] = useState(false);
  const close = () => setAsking(false);

  return (
    <>
      <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setAsking(true)}>
        Cancel game
      </button>
      {asking && (
        <Modal title="Cancel this game?" eyebrow={game} onClose={close} busy={busy}>
          <ul className="dbm-list">
            <li>Everyone in the lobby will be sent back.</li>
            {buyin > 0 && <li>All buy-ins are refunded.</li>}
          </ul>
          <div className="dbm-actions">
            <button type="button" className="df-btn df-btn--primary" data-autofocus disabled={busy} onClick={close}>
              Keep the game
            </button>
            <button type="button" className="df-btn" disabled={busy} onClick={() => void onConfirm().then(close)}>
              {busy ? "Cancelling…" : "Cancel game"}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

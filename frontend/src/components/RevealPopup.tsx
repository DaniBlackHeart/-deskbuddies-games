import { useNavigate } from "react-router-dom";
import Modal from "./Modal";
import PixelIcon from "./PixelIcon";
import type { Notif, NotifReveal } from "../lib/useNotifications";

// A reveal pop-up: a stamp, a buddy or a Buddy Level up that the server has already recorded.
// It only SHOWS what happened; nothing here grants or changes anything, so opening it twice is harmless.
// Used by the layer that opens one on its own (RewardPopups) and by the Notifications page, where
// tapping a notification opens it on top of the list. Text is plain text from the server's fixed wording.

const EYEBROW: Record<NotifReveal, string> = { stamp: "New stamp", buddy: "New buddy", level_up: "Buddy Level up" };
const ICON: Record<NotifReveal, "buddybook" | "buddy-level"> = { stamp: "buddybook", buddy: "buddybook", level_up: "buddy-level" };
const GO_LABEL: Record<NotifReveal, string> = { stamp: "See it in my Buddybook", buddy: "See it in my Buddybook", level_up: "" };
const SEEN: Record<NotifReveal, string> = {
  stamp: "Already collected. It stays in your Buddybook.",
  buddy: "Already collected. It stays in your Buddybook.",
  level_up: "You have already seen this one. Your level stays as it is.",
};

type Props = {
  notif: Notif & { reveal: NotifReveal };
  // True when this notification was already read before it was opened (reopened from the list).
  alreadySeen?: boolean;
  onClose: () => void;
};

export default function RevealPopup({ notif, alreadySeen = false, onClose }: Props) {
  const navigate = useNavigate();
  const go = notif.href && GO_LABEL[notif.reveal] ? notif.href : null;

  return (
    <Modal title={notif.title} eyebrow={EYEBROW[notif.reveal]} onClose={onClose} focusKey={notif.id}>
      <div className="dbm-item">
        <span className="dbm-tile" aria-hidden="true"><PixelIcon name={ICON[notif.reveal]} size={48} /></span>
        {notif.body && <p className="dbm-text">{notif.body}</p>}
      </div>
      {alreadySeen && <p className="dbm-notice" role="status">{SEEN[notif.reveal]}</p>}
      <div className="dbm-actions">
        {go && (
          <button type="button" className="df-btn df-btn--primary" data-autofocus onClick={() => { onClose(); navigate(go); }}>
            {GO_LABEL[notif.reveal]}
          </button>
        )}
        <button type="button" className={"df-btn" + (go ? "" : " df-btn--primary")} data-autofocus={go ? undefined : true} onClick={onClose}>
          {go ? "Close" : "Nice"}
        </button>
      </div>
    </Modal>
  );
}

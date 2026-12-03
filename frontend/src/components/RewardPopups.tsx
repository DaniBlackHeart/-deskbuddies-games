import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { useFocusBlock } from "../lib/useFocusBlock";
import { supabase } from "../lib/supabaseClient";
import { markNotificationsRead, onNotificationsChanged, type Notif, type NotifReveal } from "../lib/useNotifications";
import Modal from "./Modal";
import RevealPopup from "./RevealPopup";

// Opens a reveal pop-up (stamp, buddy, Buddy Level up) by itself, following
// "Debbie | Pop-ups and reward moments" (interruption rules):
//   - Nothing opens during a Focus Block, a live game or a daily puzzle, or while the person is typing,
//     or while another pop-up is already open. It waits and tries again.
//   - At most AUTO_OPEN_LIMIT pop-ups open by themselves per visit (a page load). The rest wait in the bell.
//   - Three or more waiting at once become one grouped summary instead of a stack of pop-ups.
// The server already granted everything shown. This layer only reads the member's own unread
// notifications that carry a reveal, and marks them read once they have been shown.

const AUTO_OPEN_LIMIT = 1;
const GROUP_AT = 3;
const RETRY_MS = 2000;

// Pages where a surprise pop-up would be an interruption: live game screens (player, host, spectator)
// and the daily puzzles. The pop-up opens after the person leaves them.
const BUSY_PATH = /\/play\/|^\/mod\/[a-z-]*(host|spectate)|^\/games\/daily-/;

type Reveal = Notif & { reveal: NotifReveal };

let openedThisVisit = 0;

function isTyping(): boolean {
  const el = document.activeElement;
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
}

export default function RewardPopups() {
  const { status, profile } = useAuth();
  const { block } = useFocusBlock();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const userId = profile?.id;
  const member = status === "member";

  const [pending, setPending] = useState<Reveal[]>([]);
  const [shown, setShown] = useState<Reveal[] | null>(null);
  const quiet = useRef(true);
  quiet.current = !block && !BUSY_PATH.test(pathname);

  const load = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from("notifications")
        .select("id,kind,reveal,meta,title,body,href,created_at,read_at")
        .not("reveal", "is", null)
        .is("read_at", null)
        .order("created_at", { ascending: true })
        .limit(20);
      if (error) throw error;
      setPending((data ?? []) as Reveal[]);
    } catch {
      /* unknown: show nothing; the bell still has them */
    }
  }, []);

  useEffect(() => {
    if (!member || !userId) { setPending([]); return; }
    void load();
    return onNotificationsChanged(userId, () => void load());
  }, [member, userId, load]);

  // Try to open one now and then. Cheap checks only; nothing is fetched here.
  useEffect(() => {
    if (shown || pending.length === 0 || openedThisVisit >= AUTO_OPEN_LIMIT) return;
    const tryOpen = () => {
      if (!quiet.current || isTyping() || document.querySelector(".dbm-overlay") || document.hidden) return false;
      openedThisVisit += 1;
      // Three or more: one summary listing all of them. Fewer: only the newest opens, and any
      // other stays unread in the bell.
      const toShow = pending.length >= GROUP_AT ? pending : pending.slice(-1);
      setShown(toShow);
      void markNotificationsRead(toShow.map((n) => n.id));
      return true;
    };
    if (tryOpen()) return;
    const t = window.setInterval(() => { if (tryOpen()) window.clearInterval(t); }, RETRY_MS);
    return () => window.clearInterval(t);
  }, [pending, shown]);

  if (!shown) return null;
  const close = () => setShown(null);

  if (shown.length >= GROUP_AT) {
    return (
      <Modal title="A few things are waiting for you" eyebrow="While you were busy" onClose={close}>
        <ul className="dbm-list">
          {shown.map((n) => <li key={n.id}>{n.title}</li>)}
        </ul>
        <div className="dbm-actions">
          <button type="button" className="df-btn df-btn--primary" data-autofocus onClick={() => { close(); navigate("/notifications"); }}>
            Open my notifications
          </button>
          <button type="button" className="df-btn" onClick={close}>Close</button>
        </div>
      </Modal>
    );
  }

  return <RevealPopup notif={shown[0]} onClose={close} />;
}

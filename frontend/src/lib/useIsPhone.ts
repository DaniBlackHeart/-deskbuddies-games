import { useEffect, useState } from "react";

// Same breakpoint as the app header (640px). Focus Blocks are desktop-only
// (Presence and Focus Timer decisions, 26 Nov 2026, no. 17): phones get a note
// instead of a start button and never see the floating timer or the pop-up.
const PHONE_QUERY = "(max-width: 640px)";

export function useIsPhone(): boolean {
  const [phone, setPhone] = useState(() => window.matchMedia(PHONE_QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia(PHONE_QUERY);
    const on = () => setPhone(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return phone;
}

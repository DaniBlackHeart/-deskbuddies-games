import type { ReactNode } from "react";
import { useAuth } from "./AuthContext";
import { FocusBlockContext, useFocusBlockState } from "../lib/useFocusBlock";

// One copy of the member's Focus Block for the whole app, so the floating timer,
// the welcome-back pop-up, Home and Desk Time all show the same block. It stays
// quiet (no requests) until the person is a verified member.
export function FocusBlockProvider({ children }: { children: ReactNode }) {
  const { status, profile } = useAuth();
  const value = useFocusBlockState(status === "member", profile?.id);
  return <FocusBlockContext.Provider value={value}>{children}</FocusBlockContext.Provider>;
}

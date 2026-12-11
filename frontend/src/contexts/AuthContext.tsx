import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "../lib/supabaseClient";
import type { Profile } from "../types";

type AuthStatus =
  | "loading" // still figuring out session state
  | "signed_out"
  | "verifying" // signed in, checking guild membership server-side
  | "not_a_member" // signed in, but not in the Discord server
  | "member"; // verified member (profile.is_member = true)

type AuthContextValue = {
  status: AuthStatus;
  session: Session | null;
  profile: Profile | null;
  verifyError: string | null;
  /** Changes each time membership is confirmed with the server. Anything that reads member-only data and
   *  may have run before that (for example on returning to the tab) should read again when it changes. */
  verifiedAt: number;
  signInWithDiscord: () => Promise<void>;
  signOut: () => Promise<void>;
  retryVerification: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

// How often an open, visible tab re-confirms membership with the server.
const MEMBERSHIP_RECHECK_MS = 5 * 60 * 1000;
// A background re-check is skipped if membership was confirmed less than this long ago. The tab regaining focus
// used to start one every time (about 2,000 a day for 46 members), each one calling Discord and writing the
// profile. Well under the database's 30-minute trust window, so this loses nothing.
const SILENT_RECHECK_MIN_GAP_MS = 3 * 60 * 1000;

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [verifiedAt, setVerifiedAt] = useState(0);
  const lastVerifiedMs = useRef(0);
  // True while the person themselves pressed Sign out, so that sign-out is not logged as an unexpected one.
  const userSignedOut = useRef(false);

  // Tracks whose membership we last successfully verified, so a re-fired
  // SIGNED_IN event for the SAME already-verified user (see note below on
  // supabase-js's tab-refocus behavior) can re-check in the background
  // instead of yanking the whole app back to the "Checking your DeskBuddies
  // membership…" screen.
  const verifiedUserId = useRef<string | null>(null);

  // Why the last forced sign-out happened, kept for the session so a tester's "I got logged out" can be matched to a cause
  // (read it in the browser console: localStorage.getItem("db_signout_reason")). Kept in localStorage so it survives closing the tab.
  // Never holds tokens or personal data.
  function noteSignOut(reason: string) {
    console.warn("Signed out locally:", reason);
    try {
      localStorage.setItem("db_signout_reason", `${new Date().toISOString()} ${reason}`);
      localStorage.removeItem("db_was_signed_in");
    } catch { /* storage may be blocked */ }
  }

  async function callVerify() {
    // No hand-made Authorization header: the client attaches the CURRENT access token itself. The old code sent the
    // token it had saved when the check was scheduled, which could already have expired (sleep, background tab).
    return supabase.functions.invoke("verify-membership");
  }

  async function verifyMembership(currentSession: Session, opts: { silent?: boolean } = {}) {
    const { silent = false } = opts;
    if (silent && Date.now() - lastVerifiedMs.current < SILENT_RECHECK_MIN_GAP_MS) return;
    if (!silent) {
      setStatus("verifying");
      setVerifyError(null);
    }
    try {
      let { data, error } = await callVerify();

      // 401 can simply mean the access token ran out a moment ago. Try to refresh the login once and ask again.
      // Only when the refresh itself is refused (or the retry is still 401) do we treat the login as dead.
      if (error && (error as { context?: { status?: number } })?.context?.status === 401) {
        const { data: refreshed, error: refreshErr } = await supabase.auth.refreshSession();
        if (refreshed?.session) {
          ({ data, error } = await callVerify());
        } else {
          // A network failure while refreshing is not a dead login: leave the session alone and let the next check retry.
          const status = (refreshErr as { status?: number } | null)?.status;
          const isNetwork = !refreshErr || refreshErr.name === "AuthRetryableFetchError" || status === undefined || status >= 500;
          if (isNetwork) throw refreshErr ?? error;
        }
      }

      if (error) throw error;

      if (!data?.is_member) {
        verifiedUserId.current = null;
        setStatus("not_a_member");
        setProfile(null);
        return;
      }

      verifiedUserId.current = currentSession.user.id;
      lastVerifiedMs.current = Date.now();
      setProfile(data.profile as Profile);
      setStatus("member");
      setVerifiedAt(lastVerifiedMs.current);
      try { localStorage.setItem("db_was_signed_in", "1"); } catch { /* storage may be blocked */ }
    } catch (err) {
      console.error("Membership verification failed:", err);
      // Still 401 after a refresh (or the refresh was refused): the server no longer accepts this login at all
      // (e.g. the person left the server and their sessions were revoked). Clear it locally.
      const httpStatus = (err as { context?: { status?: number } })?.context?.status;
      const refreshRefused = (err as { name?: string; status?: number })?.name === "AuthApiError" && [400, 401, 403].includes((err as { status?: number }).status ?? 0);
      if (httpStatus === 401 || refreshRefused) {
        noteSignOut(httpStatus === 401 ? "verify-membership still 401 after a refresh" : "refresh token refused by the server");
        userSignedOut.current = true; // already noted above
        await supabase.auth.signOut({ scope: "local" });
        verifiedUserId.current = null;
        setSession(null);
        setProfile(null);
        setStatus("signed_out");
        return;
      }
      if (silent) {
        // A background recheck (e.g. triggered by refocusing the tab)
        // failing shouldn't sign someone out from under themselves over a
        // blip — leave their current verified state alone and let the next
        // recheck (or a manual retry) sort it out.
        return;
      }
      setVerifyError(
        "We couldn't verify your DeskBuddies membership right now. Please try again."
      );
      setStatus("signed_out");
    }
  }

  useEffect(() => {
    let isMounted = true;

    // If Discord/Supabase sent back an explicit error in the URL (rare, but
    // possible), surface it instead of silently landing on a blank login.
    const params = new URLSearchParams(window.location.search);
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const oauthError = params.get("error_description") || hashParams.get("error_description");
    const hadAuthAttempt =
      params.has("code") || hashParams.has("access_token") || params.has("error") || hashParams.has("error");

    supabase.auth.getSession().then(({ data }) => {
      if (!isMounted) return;
      if (data.session) {
        setSession(data.session);
        verifyMembership(data.session);
      } else {
        if (oauthError) {
          setVerifyError(oauthError);
        } else if (hadAuthAttempt) {
          // A login attempt clearly happened (Discord/Supabase redirected back
          // with auth params) but no session came out of it. Give people
          // something actionable instead of just quietly dropping them back
          // at the sign-in button.
          setVerifyError(
            "Sign-in didn't complete. Please try again — if it keeps happening, let a mod know."
          );
        }
        // This browser was signed in last time but has no saved login now: the sign-out happened while the page was closed
        // or asleep (the login library drops a login it can no longer refresh before this code runs).
        try {
          if (localStorage.getItem("db_was_signed_in") && !hadAuthAttempt) noteSignOut("saved login was already gone when the page loaded");
        } catch { /* storage may be blocked */ }
        setStatus("signed_out");
      }
    }).catch((err) => {
      // Reading the saved sign-in failed (a browser storage hiccup). Showing the sign-in page beats a
      // loading screen that never ends.
      console.error("Couldn't read the saved session:", err);
      if (!isMounted) return;
      setVerifyError("We couldn't start your session. Please sign in again.");
      setStatus("signed_out");
    });

    const { data: listener } = supabase.auth.onAuthStateChange((event, newSession) => {
      if (!isMounted) return;
      setSession(newSession);
      if (event === "SIGNED_OUT" || !newSession) {
        if (!userSignedOut.current) noteSignOut(`auth event ${event} (not from the Sign out button)`);
        userSignedOut.current = false;
        verifiedUserId.current = null;
        setProfile(null);
        setStatus("signed_out");
      } else if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED") {
        if (event === "SIGNED_IN") {
          // supabase-js intentionally re-fires SIGNED_IN every time the tab
          // regains focus (it doubles as "recover session on visibility
          // change" for mobile) — not just on a real, fresh sign-in. If
          // we've already verified this exact user this session, treat it
          // as a background recheck instead of re-showing the full-screen
          // "Checking your membership…" loader over whatever page they were
          // on.
          const isNewUser = verifiedUserId.current !== newSession.user.id;
          verifyMembership(newSession, { silent: !isNewUser });
        }
      }
    });

    return () => {
      isMounted = false;
      listener.subscription.unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-check membership in the background while the app is open and visible.
  // The server only trusts a stored "yes, still a member" for a limited time
  // (see 0026_membership_trust_expiry.sql), so this keeps legitimate members
  // fresh — and means someone who left the server is noticed within minutes
  // and sent to the Members only page. Keep this comfortably shorter than the
  // 30-minute database trust window.
  useEffect(() => {
    if (status !== "member" || !session) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        verifyMembership(session, { silent: true });
      }
    }, MEMBERSHIP_RECHECK_MS);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, session]);

  async function signInWithDiscord() {
    await supabase.auth.signInWithOAuth({
      provider: "discord",
      options: {
        redirectTo: window.location.origin,
      },
    });
  }

  async function signOut() {
    userSignedOut.current = true;
    try { localStorage.removeItem("db_was_signed_in"); } catch { /* storage may be blocked */ }
    await supabase.auth.signOut();
    verifiedUserId.current = null;
    setProfile(null);
    setStatus("signed_out");
  }

  async function retryVerification() {
    if (session) await verifyMembership(session);
  }

  return (
    <AuthContext.Provider
      value={{ status, session, profile, verifyError, verifiedAt, signInWithDiscord, signOut, retryVerification }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}

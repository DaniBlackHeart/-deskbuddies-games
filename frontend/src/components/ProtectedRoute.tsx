import type { ReactNode } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";

function FullScreenLoader({ label }: { label: string }) {
  return (
    <div className="center-screen db-page" role="status">
      <div className="db-auth db-auth--bare">
        <img src="/debbie-mark.svg" alt="" width={64} height={64} className="db-auth__mark" />
        <div className="spinner" aria-hidden="true" />
        <p className="t-body text-muted" style={{ margin: 0 }}>
          {label}
        </p>
      </div>
    </div>
  );
}

/** Requires a verified DeskBuddies member. Redirects appropriately otherwise. */
export function ProtectedRoute({ children }: { children: ReactNode }) {
  const { status } = useAuth();

  if (status === "loading" || status === "verifying") {
    return <FullScreenLoader label="Checking your DeskBuddies membership…" />;
  }
  if (status === "signed_out") {
    return <Navigate to="/login" replace />;
  }
  if (status === "not_a_member") {
    return <Navigate to="/not-a-member" replace />;
  }
  return <>{children}</>;
}

/** Requires a verified member who also holds the MOD role in Discord. */
export function ModRoute({ children }: { children: ReactNode }) {
  const { status, profile } = useAuth();

  if (status === "loading" || status === "verifying") {
    return <FullScreenLoader label="Checking your DeskBuddies membership…" />;
  }
  if (status === "signed_out") {
    return <Navigate to="/login" replace />;
  }
  if (status === "not_a_member") {
    return <Navigate to="/not-a-member" replace />;
  }
  if (!profile?.is_mod) {
    return <Navigate to="/" replace />;
  }
  return <>{children}</>;
}

/** Requires a verified member who is staff: a Mod or an Admin. For staff tools only; game hosting still uses ModRoute. */
export function StaffRoute({ children }: { children: ReactNode }) {
  const { status, profile } = useAuth();

  if (status === "loading" || status === "verifying") {
    return <FullScreenLoader label="Checking your DeskBuddies membership…" />;
  }
  if (status === "signed_out") {
    return <Navigate to="/login" replace />;
  }
  if (status === "not_a_member") {
    return <Navigate to="/not-a-member" replace />;
  }
  if (!profile?.is_mod && !profile?.is_admin) {
    return <Navigate to="/" replace />;
  }
  return <>{children}</>;
}

/** Requires a verified member who is an Admin. For Admin-only tools; the server checks again on every call. */
export function AdminRoute({ children }: { children: ReactNode }) {
  const { status, profile } = useAuth();

  if (status === "loading" || status === "verifying") {
    return <FullScreenLoader label="Checking your DeskBuddies membership…" />;
  }
  if (status === "signed_out") {
    return <Navigate to="/login" replace />;
  }
  if (status === "not_a_member") {
    return <Navigate to="/not-a-member" replace />;
  }
  if (!profile?.is_admin) {
    return <Navigate to="/" replace />;
  }
  return <>{children}</>;
}

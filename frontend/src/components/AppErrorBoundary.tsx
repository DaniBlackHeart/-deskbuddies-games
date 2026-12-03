import { Component, type ErrorInfo, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { isChunkLoadError, reloadOnceForNewVersion } from "../lib/chunkReload";

// Without this, any error while drawing a page (or a page file that failed to load after an update) made React
// remove the whole app and leave a blank screen until the person reloaded. Now:
//  - a stale-version load error reloads the page by itself, once;
//  - any other error shows a short message with Reload and Home buttons;
//  - going to another page clears the error (resetKey is the path), so one broken page does not trap you.
// `quiet` is for optional layers (pop-ups): if they break they simply disappear.

type Props = { children: ReactNode; resetKey?: string; quiet?: boolean };
type State = { error: Error | null; key?: string };

export class AppErrorBoundary extends Component<Props, State> {
  state: State = { error: null, key: this.props.resetKey };

  // Going to another page (resetKey changes) clears a previous error.
  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey !== state.key ? { error: null, key: props.resetKey } : null;
  }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Page failed to draw:", error, info.componentStack);
    if (isChunkLoadError(error)) reloadOnceForNewVersion();
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.quiet) return null;
    return (
      <div className="center-screen db-page" role="alert">
        <div className="db-auth db-auth--bare">
          <img src="/debbie-mark.svg" alt="" width={64} height={64} className="db-auth__mark" />
          <h1 className="t-h2" style={{ margin: 0 }}>This page didn’t load</h1>
          <p className="t-body text-muted" style={{ margin: 0 }}>
            Nothing is lost. A fresh load usually fixes it, especially if Debbie was just updated.
          </p>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", justifyContent: "center" }}>
            <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>Reload</button>
            <a className="btn btn-ghost" href="/">Go to Home</a>
          </div>
        </div>
      </div>
    );
  }
}

/** Boundary that resets whenever the route changes. */
export function RouteErrorBoundary({ children, quiet }: { children: ReactNode; quiet?: boolean }) {
  const { pathname } = useLocation();
  return <AppErrorBoundary resetKey={pathname} quiet={quiet}>{children}</AppErrorBoundary>;
}

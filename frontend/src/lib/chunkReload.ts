// A new version of the app was published while this tab was open. The old page still points at files that no
// longer exist, so loading a page fails. One reload fetches the new version. We only do it once per minute, so
// a real outage can never become a reload loop.

const KEY = "debbie:reloaded-for-new-version-at";

export function isChunkLoadError(err: unknown): boolean {
  const msg = err instanceof Error ? `${err.name} ${err.message}` : String(err ?? "");
  return /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS|ChunkLoadError|Loading chunk \S+ failed/i.test(msg);
}

/** Reloads the page once (at most once a minute). Returns true when it started a reload. */
export function reloadOnceForNewVersion(): boolean {
  try {
    const last = Number(sessionStorage.getItem(KEY) ?? 0);
    if (Date.now() - last < 60_000) return false;
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch {
    return false; // cannot remember we reloaded, so do not risk a loop
  }
  window.location.reload();
  return true;
}

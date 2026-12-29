// Links allowed in What's new posts: https:// or an app path starting with a single "/". Anything else is shown as plain text.
export function safeHref(h: string): { kind: "app" | "web"; href: string } | null {
  if (/^\/(?![/\\])/.test(h)) return { kind: "app", href: h };
  try {
    const u = new URL(h);
    return u.protocol === "https:" ? { kind: "web", href: u.href } : null;
  } catch {
    return null;
  }
}

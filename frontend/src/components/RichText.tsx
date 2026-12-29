import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { safeHref } from "../lib/safeHref";

// A tiny, safe formatter for What's new posts. Admins type plain text with a few marks; this turns them into React
// elements. No HTML is ever inserted, so a post cannot carry scripts, images or styles.
//   **bold**   *italic*   - bullet (a line starting with "- ")   [label](https://example.com)   [label](/games)
//   A blank line starts a new paragraph. Links may only be https:// or an app path starting with a single "/".

const INLINE = /(\*\*[^*\n]+\*\*|\*[^*\s][^*\n]*\*|\[[^\]\n]+\]\([^)\s]+\))/g;

function inline(text: string, onNavigate: (() => void) | undefined, key: string): ReactNode[] {
  return text.split(INLINE).map((part, i) => {
    const k = `${key}-${i}`;
    if (!part) return null;
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) return <strong key={k}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2 && !part.startsWith("**")) return <em key={k}>{part.slice(1, -1)}</em>;
    const m = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part);
    if (m) {
      const t = safeHref(m[2]);
      if (!t) return m[1]; // an unsafe link shows as plain text
      return t.kind === "app" ? (
        <Link key={k} className="wn-inline-link" to={t.href} onClick={onNavigate}>{m[1]}</Link>
      ) : (
        <a key={k} className="wn-inline-link" href={t.href} target="_blank" rel="noopener noreferrer">{m[1]}<span className="sr-only"> (opens in a new tab)</span></a>
      );
    }
    return part;
  });
}

const isBullet = (l: string) => /^\s*-\s+/.test(l);

export default function RichText({ text, onNavigate }: { text: string; onNavigate?: () => void }) {
  const blocks = text.replace(/\r\n/g, "\n").split(/\n{2,}/);
  return (
    <div className="wn-rich">
      {blocks.flatMap((block, bi) => {
        const lines = block.split("\n").filter((l) => l.trim() !== "");
        if (lines.length === 0) return [];
        // A block can mix a heading line and a list ("**Title**" then "- one", "- two"): each run of the same kind is its own piece.
        const runs: { bullets: boolean; lines: string[] }[] = [];
        for (const l of lines) {
          const b = isBullet(l);
          const last = runs[runs.length - 1];
          if (last && last.bullets === b) last.lines.push(l);
          else runs.push({ bullets: b, lines: [l] });
        }
        return runs.map((run, ri) =>
          run.bullets ? (
            <ul key={`${bi}-${ri}`}>{run.lines.map((l, li) => <li key={li}>{inline(l.replace(/^\s*-\s+/, ""), onNavigate, `${bi}-${ri}-${li}`)}</li>)}</ul>
          ) : (
            <p key={`${bi}-${ri}`}>
              {run.lines.map((l, li) => (
                <span key={li}>{li > 0 && <br />}{inline(l, onNavigate, `${bi}-${ri}-${li}`)}</span>
              ))}
            </p>
          ),
        );
      })}
    </div>
  );
}

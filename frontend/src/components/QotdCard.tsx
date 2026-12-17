import type { QotdData } from "../lib/useQotd";

// Question of the Day card on The Common Room (design: canvas "Debbie, QOTD banners").
// Today's question, a link to today's Discord thread, and the member's count this week.
// Before Debbie posts today's question the card shows yesterday's, marked "Yesterday".
// Answering happens in Discord only. Nothing here shows what anyone answered.
// The banner is placeholder art; it is decorative, so it carries no alt text.

type Props = {
  data: QotdData | null;
  failed: boolean;
  /** "side" sits above the Buddy Calendar; "main" is the mobile copy above the feed. CSS shows one of them. */
  variant: "side" | "main";
};

export default function QotdCard({ data, failed, variant }: Props) {
  if (data && !data.enabled) return null; // feature is off: no card, no empty box
  const id = `qotd-h-${variant}`;
  const cls = `qotd qotd--${variant}`;

  if (failed && !data) {
    return (
      <section className={cls} aria-labelledby={id}>
        <h2 id={id} className="t-h3 qotd__title">Question of the Day</h2>
        <p className="t-body-sm text-muted" style={{ margin: 0 }}>Couldn’t load today’s question just now.</p>
      </section>
    );
  }
  if (!data) {
    return (
      <section className={cls} aria-labelledby={id} aria-busy="true">
        <h2 id={id} className="t-h3 qotd__title">Question of the Day</h2>
        <p className="t-body-sm text-muted" style={{ margin: 0 }}>Checking today’s question…</p>
      </section>
    );
  }

  const q = data.question;
  const link = q?.thread_url ?? data.channel_url; // falls back to the QOTD channel if the thread link is missing
  const yesterday = data.state === "yesterday";

  return (
    <section className={cls} aria-labelledby={id}>
      {q && <img className="qotd__banner" src={`/qotd/${q.banner}`} alt="" width={1200} height={400} loading="lazy" />}
      <div className="qotd__head">
        <h2 id={id} className="t-h3 qotd__title">Question of the Day</h2>
        {yesterday && <span className="badge qotd__badge">Yesterday</span>}
      </div>

      {q ? (
        <p className="qotd__q">{q.text}</p>
      ) : (
        <p className="t-body-sm text-muted" style={{ margin: 0 }}>Today’s question arrives at {data.post_time_label}.</p>
      )}

      {link && q && (
        <a className="cr-btn qotd__open" href={link} target="_blank" rel="noopener noreferrer">
          {yesterday ? "See yesterday’s thread in Discord" : "Answer in Discord"}
          <span className="qotd__sr"> (opens Discord in a new tab)</span>
        </a>
      )}

      {yesterday && q && (
        <p className="t-body-sm text-muted" style={{ margin: 0 }}>Today’s question arrives at {data.post_time_label}.</p>
      )}

      {data.week && q && (
        <p className="t-body-sm text-muted" style={{ margin: 0 }}>
          You’ve answered {data.week.count} of {data.week.target} this week.
          {typeof data.answered_today === "number" && data.answered_today > 0
            ? ` ${data.answered_today} ${data.answered_today === 1 ? "member has" : "members have"} answered today.`
            : ""}
        </p>
      )}
    </section>
  );
}

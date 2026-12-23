import BuddybookCard from "../components/BuddybookCard";
import { useEffect, useRef, useState } from "react";
import AppHeader from "../components/AppHeader";
import { useMemberProgress } from "../lib/useMemberProgress";
import KeepsakeMedal from "../components/KeepsakeMedal";
import { MEDAL_GLYPHS } from "../lib/keepsakeArt";
import PixelIcon, { type PixelIconName } from "../components/PixelIcon";
import SideQuestsSection from "../components/SideQuestsSection";
import { useBeyondTheDesk, type Goal, type KeepCard, type Reward } from "../lib/useBeyondTheDesk";

// Beyond the Desk: small things to try away from the screen. Follows the
// "Debbie Beyond the Desk" design and the locked UI spec. Everything on the page
// comes from the beyond-the-desk Edge Function: the server picks today's three
// detours, counts goal and Keepsake progress from stored rows, and pays what has
// a rule. Reward amounts show only when the server says earning is on and the
// rule is active. Your progress here is private to you.
//
// Not built yet: Voice Time and a few Keepsake cards (shown as Coming soon).

const SLOT_LABEL = { move: "Move & rest", make: "Make & learn", play: "Play & connect" } as const;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const GOAL_ICONS: Record<string, PixelIconName> = {
  ww_show_up: "goal-show-up",
  ww_settle_in: "goal-settle-in",
  ww_little_detours: "goal-little-detours",
  ww_brain_break: "goal-brain-break",
  ww_game_night: "goal-game",
  ww_common_room: "goal-common-room",
  ww_voice_time: "goal-voice-time",
  ww_party_games: "goal-party-games",
  ww_qotd: "goal-qotd",
};
const TIER_LABEL = { bronze: "Bronze", silver: "Silver", gold: "Gold" } as const;

// A date string from the server (YYYY-MM-DD) is shown as written, with no timezone maths.
function parts(ymd: string) {
  const d = new Date(ymd + "T00:00:00Z");
  return { dow: DAYS[d.getUTCDay()], day: d.getUTCDate(), mon: MONTHS[d.getUTCMonth()] };
}
const dayLabel = (ymd: string) => {
  const p = parts(ymd);
  return `${p.dow} ${p.day} ${p.mon}`;
};
const rangeLabel = (a: string, b: string) => {
  const x = parts(a);
  const y = parts(b);
  return `${x.dow} ${x.day} ${x.mon} to ${y.dow} ${y.day} ${y.mon}`;
};

function RewardLine({ reward }: { reward: Reward }) {
  if (!reward) return null;
  return (
    <span className="bd-reward">
      {reward.xp > 0 && (
        <span className="bd-reward__item">
          <PixelIcon name="buddy-xp" size={16} /> +{reward.xp} Buddy XP
        </span>
      )}
      {reward.deskbits > 0 && (
        <span className="bd-reward__item">
          <PixelIcon name="deskbits" size={16} /> +{reward.deskbits} {reward.deskbits === 1 ? "deskbit" : "deskbits"}
        </span>
      )}
    </span>
  );
}

function Segments({ value, total, max = 10, fixed }: { value: number; total: number; max?: number; fixed?: boolean }) {
  // "fixed" always draws `max` segments, filled in proportion (Keepsake cards).
  const n = fixed ? max : Math.min(Math.max(total, 1), max);
  const filled = !fixed && total <= max ? Math.min(value, total) : Math.floor((Math.min(value, total) / Math.max(total, 1)) * n);
  return (
    <div className="bd-segs" aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <span key={i} className={"bd-seg" + (i < filled ? " bd-seg--on" : "")} />
      ))}
    </div>
  );
}

function GoalCard({ g, reward, past }: { g: Goal; reward: Reward; past?: boolean }) {
  const unit = g.target === 1 ? g.unit.replace(/s$/, "") : g.unit;
  const soon = !!g.coming_soon;
  const tag = soon ? "Coming soon" : g.group === "every" ? "Every week" : g.group === "extra" ? "This week's extra" : null;
  return (
    <li className={"bd-goal" + (g.done ? " bd-goal--done" : "") + (soon ? " bd-goal--soon" : "")}>
      <div className="bd-goal__head">
        {GOAL_ICONS[g.key] ? (
          <span aria-hidden="true" className="bd-goal__icon">
            <PixelIcon name={GOAL_ICONS[g.key]} size={32} />
          </span>
        ) : null}
        <h4 className="bd-goal__name">{g.name}</h4>
        {tag && <span className="bd-pill bd-goal__tag">{tag}</span>}
      </div>
      <p className="t-body text-muted" style={{ margin: 0 }}>{g.text}</p>
      {soon ? (
        <p className="t-body-sm text-muted" style={{ margin: 0 }}>Not open yet. It will count once it is ready.</p>
      ) : (
        <>
          <Segments value={g.progress} total={g.target} max={g.target <= 15 ? g.target : 10} />
          <div className="bd-goal__foot">
            <span className="bd-count">{g.progress} of {g.target} {unit}</span>
            {g.done ? (
              <span className="bd-done">✓ Done</span>
            ) : past ? null : g.pays === false ? (
              <span className="t-body-sm text-muted">Pays in Keepsake progress</span>
            ) : (
              <RewardLine reward={reward} />
            )}
          </div>
        </>
      )}
    </li>
  );
}

function Medallion({ cardKey, tier, threshold, state }: { cardKey: string; tier: string; threshold: number; state: "earned" | "next" | "later" }) {
  // Keepsake medals v1.7: a round medal per card in the step's finish. Cards with no
  // picture yet keep the plain disc. The state is also said in words, not by look alone.
  const hasArt = cardKey in MEDAL_GLYPHS;
  return (
    <div className={"bd-med bd-med--" + state}>
      {hasArt ? (
        <span className="bd-med__medal" aria-hidden="true"><KeepsakeMedal cardKey={cardKey} tier={tier} size={32} /></span>
      ) : (
        <span className={"bd-med__disc bd-med__disc--" + tier} aria-hidden="true">{state === "earned" ? "✓" : ""}</span>
      )}
      <span className="bd-count">{threshold}</span>
      <span className="bd-med__tier">
        {TIER_LABEL[tier as keyof typeof TIER_LABEL] ?? tier}
        <span className="sr-only">{state === "earned" ? ", earned" : state === "next" ? ", next step" : ", later step"}</span>
      </span>
    </div>
  );
}

// The order the canvas lays the cards out in. Cards not listed (retired ones) go last.
const KEEP_ORDER = [
  "keep_streak", "keep_seat", "keep_seasons", "keep_welcome_back", "keep_long_haul",
  "keep_brain_break", "keep_game_nights", "keep_game_sampler", "keep_winners",
  "keep_detour", "keep_many_detours", "keep_wins", "keep_full_week", "keep_well_rounded",
  "keep_voice_days", "keep_qotd_days", "keep_share_days", "keep_party_partners",
  "keep_goal_variety", "keep_connecting", "keep_side_quests", "keep_gatherings",
  "keep_buddies", "keep_desk_finds", "keep_wardrobe",
];
const keepRank = (key: string) => {
  const i = KEEP_ORDER.indexOf(key);
  return i < 0 ? KEEP_ORDER.length : i;
};

function Keepsake({ card, cat, onOpen }: { card: KeepCard; cat: string; onOpen: (c: KeepCard, trigger: HTMLElement) => void }) {
  const nextIndex = card.steps.findIndex((s) => !s.earned);
  const soon = !!card.coming_soon;
  const count = soon
    ? "Coming soon"
    : card.retired
      ? "No new steps"
      : card.all_earned ? `${card.value} (all steps earned)` : `${card.value} of ${card.target}`;
  return (
    <li className={"bd-keep" + (soon ? " bd-keep--soon" : "")}>
      <div className="bd-keep__top">
        <div className="bd-keep__text">
          <h4 className="bd-keep__name">{card.name}</h4>
          <p className="text-muted t-body-sm" style={{ margin: 0 }}>{card.counts}</p>
        </div>
        <span className="bd-keep__cat">{soon ? `${cat} · Coming soon` : cat}</span>
      </div>
      {!soon && !card.retired && <Segments value={card.value} total={card.target} fixed />}
      <p className="bd-count" style={{ margin: 0 }}>{count}</p>
      <div className="bd-meds">
        {card.steps.map((s, i) => (
          <Medallion key={s.tier} cardKey={card.key} tier={s.tier} threshold={s.threshold} state={s.earned ? "earned" : i === nextIndex && !soon && !card.retired ? "next" : "later"} />
        ))}
      </div>
      <button type="button" className="bd-btn" onClick={(e) => onOpen(card, e.currentTarget)}>
        See steps<span className="sr-only"> for {card.name}</span>
      </button>
    </li>
  );
}

function StepsDialog({ card, onClose }: { card: KeepCard; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  // Modal behaviour: focus moves in, Tab stays inside, Escape closes, the page
  // behind stops scrolling. Focus returns to the button that opened it.
  useEffect(() => {
    const el = ref.current;
    const focusables = () => Array.from(el?.querySelectorAll<HTMLElement>("button:not([disabled])") ?? []);
    focusables()[0]?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") return onClose();
      if (e.key !== "Tab") return;
      const els = focusables();
      if (els.length === 0) return;
      const first = els[0];
      const last = els[els.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const nextIndex = card.coming_soon || card.retired ? -1 : card.steps.findIndex((s) => !s.earned);
  return (
    <div className="cr-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby="bd-steps-h" className="cr-dialog">
        <div className="row-between" style={{ alignItems: "flex-start", gap: "var(--space-3)" }}>
          <div>
            <h2 className="t-h2" id="bd-steps-h" style={{ margin: 0 }}>{card.name}</h2>
            <p className="t-body text-muted" style={{ margin: "4px 0 0" }}>
              {card.counts}.{" "}
              {card.coming_soon
                ? "Coming soon: this card opens when its feature is ready."
                : card.retired ? "No new steps. The ones you earned are yours to keep." : `You have ${card.value}.`}
            </p>
          </div>
          <button type="button" className="bd-btn bd-x" onClick={onClose} aria-label="Close">&times;</button>
        </div>
        <ul className="bd-steplist">
          {card.steps.map((s, i) => (
            <li key={s.tier} className="bd-step">
              <Medallion cardKey={card.key} tier={s.tier} threshold={s.threshold} state={s.earned ? "earned" : i === nextIndex ? "next" : "later"} />
              <div style={{ minWidth: 0 }}>
                <b>{TIER_LABEL[s.tier]} · {s.threshold}</b>
                <p className="t-body text-muted" style={{ margin: 0 }}>
                  {s.earned ? "Earned. Steps are permanent." : i === nextIndex ? "Your next step." : "A later step."}
                </p>
                {s.reward && <RewardLine reward={s.reward} />}
              </div>
            </li>
          ))}
        </ul>
        <button type="button" className="bd-btn bd-btn--primary" onClick={onClose}>Close</button>
      </div>
    </div>
  );
}

export default function BeyondTheDeskPage() {
  const { data, loading, error, notice, busyKey, markDone, reload } = useBeyondTheDesk();
  const [open, setOpen] = useState<KeepCard | null>(null);
  const progress = useMemberProgress();
  const trigger = useRef<HTMLElement | null>(null);

  function openSteps(c: KeepCard, el: HTMLElement) {
    trigger.current = el;
    setOpen(c);
  }
  function closeSteps() {
    setOpen(null);
    trigger.current?.focus();
  }

  const openGoals = data?.weekly.goals.filter((g) => !g.coming_soon) ?? [];

  return (
    <div className="app-shell">
      <AppHeader />
      <main className="container db-page bd-page" id="beyond-the-desk">
        <div className="bd-title">
          <PixelIcon name="beyond-the-desk" size={48} />
          <div>
            <h1 className="t-h1" style={{ margin: 0 }}>Beyond the Desk</h1>
            <p className="text-muted t-subtitle" style={{ margin: "4px 0 0" }}>
              Small things to try, goals to chip away at, and one new experience each week. Nothing here takes anything away.
            </p>
          </div>
          {progress.loaded && (
            <div className="bd-title__stats">
              <span className="bd-pill bd-stat">
                <PixelIcon name="deskbits" size={16} /> {progress.deskbits.toLocaleString("en-US")} deskbits
              </span>
              <span className="bd-pill bd-stat">
                <PixelIcon name="buddy-xp" size={16} /> {progress.xp.toLocaleString("en-US")} Buddy XP
              </span>
            </div>
          )}
        </div>

        <div role="status" aria-live="polite">{notice && <div className="bd-notice">{notice}</div>}</div>

        {loading && !data ? (
          <p className="text-muted t-body" role="status">Opening your page…</p>
        ) : error && !data ? (
          <div className="bd-card" role="alert">
            <p className="t-body" style={{ margin: 0 }}>{error}</p>
            <div><button type="button" className="bd-btn bd-btn--primary" onClick={reload}>Try again</button></div>
          </div>
        ) : data ? (
          <>
              <section aria-labelledby="bd-week-h" className="bd-stack">
                <div className="bd-headline">
                  <h2 className="t-h2" id="bd-week-h" style={{ margin: 0 }}>Your week</h2>
                  <span className="t-body text-muted">{rangeLabel(data.week.start, data.week.end)}, Manila time. A new week starts Monday.</span>
                </div>
                <ol className="bd-week">
                  {data.week.days.map((d) => {
                    const p = parts(d.date);
                    const today = d.date === data.today;
                    const future = d.date > data.today;
                    const label = `${p.dow} ${p.day} ${p.mon}${today ? ", today" : ""}: ${d.checked_in ? "checked in" : future ? "not here yet" : "no check-in"}, ${d.detours_done} of 3 detours`;
                    return (
                      <li key={d.date} className={"bd-day" + (today ? " bd-day--today" : "") + (future ? " bd-day--future" : "")} aria-label={label}>
                        <span aria-hidden="true" className="bd-day__dow">{today ? "Today" : p.dow}</span>
                        <span aria-hidden="true" className="bd-day__num">{p.day}</span>
                        <span
                          aria-hidden="true"
                          className="bd-ring"
                          style={{ background: `conic-gradient(var(--color-primary) ${(Math.min(d.detours_done, 3) / 3) * 360}deg, var(--color-border) 0)` }}
                        >
                          <span className="bd-ring__in">{d.checked_in ? "✓" : ""}</span>
                        </span>
                      </li>
                    );
                  })}
                </ol>
                <p className="t-body-sm text-muted" style={{ margin: 0 }}>
                  The ring fills as you do Daily Detours, up to three a day. A tick in the middle means you checked in. Nothing here counts against you.
                </p>
              </section>

            <div className="bd-two">
              <div className="bd-colstack">
              <section aria-labelledby="bd-detours-h" className="bd-stack">
                <div className="bd-sechead">
                  <PixelIcon name="section-detours" size={32} />
                  <div>
                    <h2 className="t-h2" id="bd-detours-h" style={{ margin: 0 }}>Daily Detours</h2>
                    <p className="text-muted t-body" style={{ margin: 0 }}>Small things to try today.</p>
                  </div>
                </div>
                <p className="t-body" style={{ margin: 0 }}>
                  <b>{data.detours.done_count} of {data.detours.items.length} done today.</b>{" "}
                  <span className="text-muted">{dayLabel(data.today)}. Optional, no timer, nothing to prove.</span>
                </p>
                {data.detours.items.length === 0 ? (
                  <p className="text-muted t-body" style={{ margin: 0 }}>No detours today. Check back tomorrow.</p>
                ) : (
                  <ul className="bd-list">
                    {data.detours.items.map((it) => {
                      const saving = busyKey === it.key;
                      return (
                        <li key={it.key} className="bd-detour">
                          <div className="bd-detour__text">
                            <span className="bd-pill">{SLOT_LABEL[it.slot]}</span>
                            <p className="t-body" style={{ margin: "6px 0 0", fontWeight: 500 }}>{it.text}</p>
                            {!it.done && <RewardLine reward={data.detours.reward} />}
                          </div>
                          {it.done ? (
                            <span className="bd-btn bd-btn--done" role="img" aria-label="Done">✓ Done</span>
                          ) : (
                            <button
                              type="button"
                              className="bd-btn bd-btn--primary"
                              aria-disabled={saving || busyKey !== null}
                              onClick={() => markDone(it.key)}
                            >
                              {saving ? "Saving…" : "Mark done"}
                              <span className="sr-only">: {it.text}</span>
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
                <p className="t-body-sm text-muted" style={{ margin: 0 }}>
                  Resets at midnight, Manila time. Unfinished detours do not carry over.
                </p>
              </section>

              </div>
              <div className="bd-colstack">
                <BuddybookCard />
              </div>
            </div>

              {data.weekly.visible && (
                <section aria-labelledby="bd-weekly-h" className="bd-stack">
                  <div className="bd-sechead">
                    <PixelIcon name="section-weekly" size={32} />
                    <div>
                      <h2 className="t-h2" id="bd-weekly-h" style={{ margin: 0 }}>Weekly Wins</h2>
                      <p className="text-muted t-body" style={{ margin: 0 }}>A little progress throughout your week.</p>
                    </div>
                  </div>
                  <div className="bd-headline">
                    <b>{rangeLabel(data.week.start, data.week.end)}</b>
                    <span className="bd-pill">Resets Monday</span>
                  </div>
                  <div className="bd-meter">
                    <span
                      role="img"
                      aria-label={`${data.weekly.done_count} of ${openGoals.length} goals done`}
                      className="bd-pips"
                    >
                      {openGoals.map((g) => (
                        <span key={g.key} className={"bd-pip" + (g.done ? " bd-pip--on" : "")} />
                      ))}
                    </span>
                    <span className="t-body">
                      {data.weekly.done_count} of {openGoals.length} done.{" "}
                      {data.weekly.done_count >= data.weekly.full_week_goals
                        ? "Full week reached."
                        : data.weekly.full_week_goals >= openGoals.length
                          ? `Finish all ${openGoals.length} for a full week.`
                          : `${data.weekly.full_week_goals} of ${openGoals.length} makes a full week.`}
                    </span>
                  </div>
                  <p className="t-body-sm text-muted" style={{ margin: 0 }}>
                    Any order, any days.{" "}
                    {data.weekly.goals.some((g) => g.group === "extra")
                      ? `${data.weekly.goals.filter((g) => g.group === "every").length} goals stay every week and ${data.weekly.goals.filter((g) => g.group === "extra").length} change. Everyone sees the same ${data.weekly.goals.length} this week.`
                      : "Everyone sees the same goals this week."}
                    {data.weekly.goals.some((g) => g.coming_soon) && " Goals marked Coming soon are not open yet and do not count toward a full week."}
                  </p>
                  <ul className="bd-list bd-goals">
                    {data.weekly.goals.map((g) => (
                      <GoalCard key={g.key} g={g} reward={data.weekly.reward} />
                    ))}
                  </ul>
                  <p className="t-body-sm text-muted" style={{ margin: 0 }}>
                    {data.weekly.goals.some((g) => g.group === "extra")
                      ? (data.weekly.reward
                          ? `The every-week goals each pay ${data.weekly.reward.xp} Buddy XP and ${data.weekly.reward.deskbits} deskbits once. The extras add to a Keepsake instead. `
                          : "The extras add to a Keepsake instead of paying. ") +
                        "Coming soon goals open when their feature is ready. "
                      : data.weekly.reward ? "Each goal pays once a week. " : "Each goal counts once a week. "}
                    Next week's goals are not shown ahead of time.
                  </p>
                  {data.weekly.last_week && (
                    <details className="bd-last">
                      <summary>Last week's goals</summary>
                      <p className="t-body-sm text-muted" style={{ margin: "8px 0" }}>
                        {rangeLabel(data.weekly.last_week.start, data.weekly.last_week.end)}. Read only. Anything you finished that week still counts.
                      </p>
                      <ul className="bd-list bd-goals">
                        {data.weekly.last_week.goals.map((g) => (
                          <GoalCard key={g.key} g={g} reward={null} past />
                        ))}
                      </ul>
                    </details>
                  )}
                </section>
              )}

            <SideQuestsSection />

            {data.keepsakes.length > 0 && (
              <section aria-labelledby="bd-keep-h" className="bd-stack">
                <div className="bd-sechead">
                  <PixelIcon name="section-keepsakes" size={32} />
                  <div>
                    <h2 className="t-h2" id="bd-keep-h" style={{ margin: 0 }}>Keepsakes</h2>
                    <p className="text-muted t-body" style={{ margin: 0 }}>Marks that stay with you.</p>
                  </div>
                </div>
                <ul className="bd-keeps">
                  {data.keepsakes
                    .flatMap((cat) => cat.cards.map((c) => ({ c, cat: cat.category })))
                    .sort((a, b) => keepRank(a.c.key) - keepRank(b.c.key))
                    .map(({ c, cat }) => <Keepsake key={c.key} card={c} cat={cat} onOpen={openSteps} />)}
                </ul>
                <p className="t-body-sm text-muted" style={{ margin: 0 }}>
                  Steps are permanent and never taken away. Only your highest step shows on your Brag Shelf, with a generic line.
                </p>
              </section>
            )}
          </>
        ) : null}
      </main>
      {open && <StepsDialog card={open} onClose={closeSteps} />}
    </div>
  );
}

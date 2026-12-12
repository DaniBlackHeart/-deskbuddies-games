import { useEffect, useRef, useState } from "react";
import AppHeader from "../../components/AppHeader";
import DailyGameFrame from "../../components/DailyGameFrame";
import type { Reply } from "../../components/TodaysPlayers";
import { fmtClock, type ChipTone } from "../../lib/dailyFrame";
import DailyTriviaRulesModal from "../../components/DailyTriviaRulesModal";
import { levelName } from "../../lib/dailyLevel";
import { useDailyTrivia } from "../../lib/useDailyTrivia";

// Daily Trivia: one question a day, one minute from Start. The server holds the question, the
// clock, the grading and the reward; this page only shows what it is told. The time left is
// shown as a number and a bar (no animation), and read out to screen readers only at a few
// points, not every second. Placeholder look: plain cards, no final art.

function rewardLine(xp: number, deskbits: number) {
  const parts: string[] = [];
  if (xp > 0) parts.push(`+${xp} Buddy XP`);
  if (deskbits > 0) parts.push(`+${deskbits} deskbits`);
  return parts.join(" · ");
}

const RESULT_TITLE = { correct: "Correct!", incorrect: "Not this time", timed_out: "Time's up" } as const;

export default function DailyTriviaPage() {
  const { state, error, busy, deadline, start, answerChoice, answerText, reload } = useDailyTrivia();
  const [showRules, setShowRules] = useState(false);
  const [picked, setPicked] = useState<number | null>(null);
  const [text, setText] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const resultRef = useRef<HTMLDivElement>(null);
  const status = state?.status;
  const running = status === "in_progress";
  const limit = state?.time_limit_seconds ?? 60;

  // Tick once a second while the clock is running.
  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(t);
  }, [running]);

  const secondsLeft = running && deadline ? Math.max(0, Math.ceil((deadline - now) / 1000)) : 0;

  // When the minute is up, ask the server to settle it (it allows a couple of seconds for the network).
  const settled = useRef(false);
  useEffect(() => {
    if (!running) { settled.current = false; return; }
    if (secondsLeft === 0 && !settled.current) {
      settled.current = true;
      const t = window.setTimeout(() => void reload(), 2600);
      return () => window.clearTimeout(t);
    }
  }, [running, secondsLeft, reload]);

  // New question state: reset the inputs.
  useEffect(() => {
    setPicked(null);
    setText("");
  }, [state?.trivia_date, status]);

  useEffect(() => {
    if (status === "correct" || status === "incorrect" || status === "timed_out") resultRef.current?.focus();
  }, [status]);

  // A choice locks in the moment it is tapped (no Submit button); a typed answer locks in with Enter. Either way it is final.
  const lockChoice = (i: number) => {
    if (!running || busy || secondsLeft === 0) return;
    setPicked(i);
    // If the answer never reached the server (network error), clear the highlight so the member can tap again.
    void answerChoice(i).then((result) => { if (result === "error") setPicked(null); });
  };
  const submitText = () => {
    if (!running || busy || secondsLeft === 0 || !text.trim()) return;
    void answerText(text.trim());
  };

  // Screen readers hear the time at 30 and 10 seconds, not every tick.
  const srTime = secondsLeft === 30 || secondsLeft === 10 ? `${secondsLeft} seconds left` : "";

  const finished = status === "correct" || status === "incorrect" || status === "timed_out";
  const reward = state?.reward && state.reward.statuses.includes("granted") ? rewardLine(state.reward.xp, state.reward.deskbits) : "";

  // Frame facts (canvas header chips and Time tile). The clock of a finished attempt comes from the server (migration 0080), solved or not.
  const solvedNow = status === "correct";
  const frameSec = (d: Reply | null): number | null =>
    d?.extras?.elapsed_ms != null ? Math.round(d.extras.elapsed_ms / 1000) : null;
  const frameChip = (d: Reply | null) => {
    if (status === "no_question") return "Closed";
    if (!status || status === "not_started") return "Not started";
    if (running) return `In progress, ${fmtClock(secondsLeft)} ${"left"}`;
    const sec = frameSec(d);
    return solvedNow ? `Correct${sec != null ? ` in ${fmtClock(sec)}` : ""}` : "Not solved today";
  };
  const frameTone: ChipTone = status === "no_question" ? "neutral" : running ? "go" : solvedNow ? "win" : finished ? "lose" : "neutral";
  const frameBig = (d: Reply | null) => {
    if (running) return fmtClock(secondsLeft);
    if (finished) { const sec = frameSec(d); return sec != null ? fmtClock(sec) : "–"; }
    return fmtClock(limit);
  };
  const frameSmall = running ? "left" : finished ? "your time" : "time limit";

  return (
    <div className="app-shell">
      <AppHeader />
      <main className="container db-page dp-page" id="daily-trivia">
        <DailyGameFrame
          board="minute_quiz" title="Minute Quiz" blurb="One question, one minute. Answer before the clock runs out."
          level={levelName(state?.difficulty)} chip={frameChip} chipTone={frameTone} timeBig={frameBig} timeSmall={frameSmall}
          onRules={() => setShowRules(true)} refreshKey={String(status ?? "")}
        >

        {error && <p className="hint" role="alert" style={{ margin: 0 }}>{error}</p>}
        {!state && !error && <p className="text-muted" role="status">Loading today's question…</p>}

        {status === "no_question" && (
          <div className="dt-card">
            <p style={{ margin: 0 }}>There's no trivia question for today yet. Check back soon.</p>
          </div>
        )}

        {status === "not_started" && (
          <div className="dt-card">
            <h2 className="t-h2" style={{ margin: 0 }}>Ready for today's question?</h2>
            <p className="text-muted" style={{ margin: 0 }}>
              You'll have {limit} seconds from the moment you press Start. The clock keeps going if you leave the page.
              {state?.type === "typed" ? " Today's answer is typed." : " Today's question is multiple choice."}
            </p>
            <div className="dt-actions">
              <button type="button" className="dt-btn dt-btn--primary" onClick={() => void start()} disabled={busy}>Start</button>
            </div>
          </div>
        )}

        {running && state && (
          <div className="dt-card">
            <div className="row-between" style={{ gap: "var(--space-3)" }}>
              <span className="dt-label">{state.category ? state.category.toUpperCase() : "TODAY'S QUESTION"}</span>
              <strong aria-hidden="true" style={{ fontVariantNumeric: "tabular-nums" }}>{secondsLeft}s</strong>
            </div>
            <div className="dtr-bar" aria-hidden="true">
              <div className="dtr-bar__fill" style={{ width: `${Math.max(0, Math.min(100, (secondsLeft / limit) * 100))}%` }} />
            </div>
            <p className="dtr-sr" role="status" aria-live="polite">{srTime}</p>
            <h2 className="t-h2" style={{ margin: 0 }}>{state.prompt}</h2>

            {state.type === "multiple_choice" ? (
              <div className="dtr-choices" role="group" aria-label="Choices">
                {(state.choices ?? []).map((c, i) => (
                  <button key={i} type="button" className={`dtr-choice${picked === i ? " dtr-choice--on" : ""}`} aria-pressed={picked === i}
                    onClick={() => lockChoice(i)} disabled={busy || secondsLeft === 0}>
                    <span className="dtr-choice__letter" aria-hidden="true">{"ABCDEF"[i]}</span> {c}
                  </button>
                ))}
              </div>
            ) : (
              <div className="field">
                <label htmlFor="dtr-answer">Your answer</label>
                <input id="dtr-answer" type="text" value={text} maxLength={200} autoComplete="off" autoCapitalize="off" spellCheck={false}
                  onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") submitText(); }} enterKeyHint="go" aria-describedby="dtr-answer-hint"
                  disabled={busy || secondsLeft === 0} />
                <p id="dtr-answer-hint" className="text-muted t-body-sm" style={{ margin: 0 }}>Press Enter to lock in your answer. It's final.</p>
              </div>
            )}

            {secondsLeft === 0 && <p className="text-muted" role="status" style={{ margin: 0 }}>Time's up. Checking…</p>}
          </div>
        )}

        {finished && state && (
          <div className="dt-card" ref={resultRef} tabIndex={-1} aria-live="polite">
            <h2 className="t-h2" style={{ margin: 0 }}>{RESULT_TITLE[status as keyof typeof RESULT_TITLE]}</h2>
            <p style={{ margin: 0 }}>{state.prompt}</p>
            {state.type === "multiple_choice" && state.your_choice != null && state.choices && (
              <p className="text-muted" style={{ margin: 0 }}>Your answer: {state.choices[state.your_choice]}</p>
            )}
            {state.type === "typed" && state.your_answer && (
              <p className="text-muted" style={{ margin: 0 }}>Your answer: {state.your_answer}</p>
            )}
            {status === "timed_out" && <p className="text-muted" style={{ margin: 0 }}>You didn't answer in time.</p>}
            <p style={{ margin: 0 }}>The answer was <strong>{state.correct_answer}</strong>.</p>
            {reward && <p className="dt-notice" style={{ margin: 0 }}>{reward}</p>}
            <p className="text-muted t-body-sm" style={{ margin: 0 }}>A new question arrives at midnight, Manila time.</p>
          </div>
        )}
        </DailyGameFrame>
      </main>
      {showRules && <DailyTriviaRulesModal onClose={() => setShowRules(false)} />}
    </div>
  );
}

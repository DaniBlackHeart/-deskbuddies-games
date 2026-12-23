import { useState } from "react";
import { Link } from "react-router-dom";
import AppHeader from "../components/AppHeader";
import DailyCheckInCard from "../components/DailyCheckInCard";
import PixelIcon from "../components/PixelIcon";
import ComingUpPanel from "../components/ComingUpPanel";
import HomeTodayPanel from "../components/HomeTodayPanel";
import WhosAroundPanel from "../components/WhosAroundPanel";
import { useAuth } from "../contexts/AuthContext";
import { invokeFunction } from "../lib/supabaseClient";
import { gameInfo, type GameKey } from "../lib/gameCatalog";
import { useLiveGames } from "../lib/useLiveGames";
import { useDailyCheckIn } from "../lib/useDailyCheckIn";
import { useMyDesk } from "../lib/useMyDesk";
import { buddyName } from "../lib/deskCatalog";
import PaperPalSays, { type CompanionMood } from "../components/PaperPalSays";
import AroundDebbiePanel from "../components/AroundDebbiePanel";
import WhatsNewPopup from "../components/WhatsNewPopup";
import { useMemberProgress } from "../lib/useMemberProgress";
import { useBeyondTheDesk } from "../lib/useBeyondTheDesk";
import { useFocusBlock } from "../lib/useFocusBlock";

// Home answers three questions in about ten seconds: how am I doing, what can I
// do today, and who else is here. Layout follows the Debbie Home concept (board 01,
// settled 14 Dec 2026): a greeting with your streak, level and week, a Paper Pal line and
// the Pull Up a Chair check-in; then Today, Who's around and Reality Break on the left,
// and Around Debbie and Coming up on the right. My Desk is a link, not a card on Home. Only real data is shown: the check-in and streak come from the
// server; Today runs a real Focus Block and opens today's Five Tiles
// (Brain Break shows if it is done); Who's around shows real Focus Block presence and
// Find a member. The six live games stay one tap away.
const GAMES: { key: GameKey; to: string; icon: "game-trivia" | "game-family-feud" | "game-uno" | "game-impostor-who" | "game-wheel-of-fortune" | "game-type-what-you-see" | "game-in-between" | "game-bomb-party"; name: string }[] = [
  { key: "trivia", to: "/trivia", icon: "game-trivia" as const, name: "Trivia Night" },
  { key: "feud", to: "/feud/lobby", icon: "game-family-feud" as const, name: "Family Feud" },
  { key: "uno", to: "/uno/lobby", icon: "game-uno" as const, name: "UNO" },
  { key: "impostor", to: "/impostor/lobby", icon: "game-impostor-who" as const, name: "Impostor WHO?" },
  { key: "wheel", to: "/wheel/lobby", icon: "game-wheel-of-fortune" as const, name: "Wheel of Fortune" },
  { key: "rebus", to: "/rebus/lobby", icon: "game-type-what-you-see" as const, name: "Type What You See" },
  { key: "in_between", to: "/in-between/lobby", icon: "game-in-between" as const, name: "In Between" },
  { key: "bomb_party", to: "/bomb-party/lobby", icon: "game-bomb-party" as const, name: "Bomb Party" },
];

function timeOfDayGreeting(): string {
  const h = new Date().getHours();
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

export default function HomePage() {
  const { profile } = useAuth();
  const { status, busy, error, claim } = useDailyCheckIn();
  const name = profile?.username ?? "";
  const { games: live, refresh } = useLiveGames();
  const [liveMessage, setLiveMessage] = useState<string | null>(null);
  const progress = useMemberProgress();
  const { data: beyond } = useBeyondTheDesk();
  const { block: focusBlock } = useFocusBlock();
  const { saved } = useMyDesk();

  async function stopWatching() {
    setLiveMessage(null);
    const { error } = await invokeFunction("my-game-slots", { action: "release_spectate" });
    if (error) setLiveMessage(error);
    refresh();
  }

  // Came back after a gap: the streak reset, but nothing earned is lost.
  const returning = !!status && !status.checked_in_today && status.current_streak === 0 && status.total_checkins > 0;
  const streak = status?.current_streak ?? 0;

  const firstDay = !!status && status.total_checkins === 0;
  const buddy = saved.companions[0];
  const title = firstDay
    ? `Welcome to your desk${name ? `, ${name}` : ""}.`
    : returning
      ? "Your Seat's Still Here."
      : `${timeOfDayGreeting()}${name ? `, ${name}` : ""}.`;
  const body = firstDay
    ? "Everything here is yours to set up at your own pace. Take a look around."
    : returning
      ? `Welcome back${name ? `, ${name}` : ""}. Nothing you've earned was taken away while you were out.`
      : buddy
        ? `${buddyName(buddy)} kept your seat warm. Pick up wherever feels right.`
        : "Pick up wherever feels right.";
  const streakText = !status
    ? "…"
    : streak > 0
      ? `${streak} ${streak === 1 ? "day" : "days"}`
      : status.total_checkins === 0
        ? "starts today"
        : "fresh start";

  const weekly = beyond?.weekly.visible ? beyond.weekly : null;
  const levelLine = !progress.loaded
    ? null
    : progress.xpSpan > 0
      ? `Level ${progress.level} · ${Math.round(progress.levelProgress * 100)}% to ${progress.level + 1}`
      : `Level ${progress.level}`;
  const mood: CompanionMood = returning ? "back" : focusBlock ? "focus" : status?.checked_in_today ? "here" : "general";

  return (
    <div className="app-shell">
      <AppHeader />
      <main className="container db-page db-home">
        <section className="db-panel db-greeting" aria-labelledby="greeting">
          <div className="db-greeting__main">
            <h1 id="greeting" className="t-h1" style={{ margin: 0 }}>
              {title}
            </h1>
            <p className="t-subtitle text-muted" style={{ margin: 0 }}>
              {body}
            </p>
            <div className="db-chips" role="group" aria-label="Your progress">
              <Link to="/pull-up-a-chair" className="db-chip" aria-label={`Buddy Streak, ${streakText}`}>
                <PixelIcon name="buddy-streak" size={32} />
                {streakText}
              </Link>
              {levelLine && (
                <>
                  <span className="db-chip__sep" aria-hidden="true">
                    |
                  </span>
                  <Link to="/profile" className="db-chip">
                    <PixelIcon name="buddy-level" size={32} />
                    <span>{levelLine}</span>
                  </Link>
                </>
              )}
              {weekly && (
                <>
                  <span className="db-chip__sep" aria-hidden="true">
                    |
                  </span>
                  <Link to="/beyond-the-desk" className="db-chip">
                    {weekly.done_count} of {weekly.goals.length} goals this week
                  </Link>
                </>
              )}
            </div>
            <PaperPalSays companion={buddy} mood={mood} />
            {returning && (
              <p className="t-body-sm text-muted" style={{ margin: 0 }}>
                Your streak starts fresh. Your XP, items, stamps and access are all still here.
              </p>
            )}
          </div>
          <DailyCheckInCard status={status} busy={busy} error={error} onClaim={claim} />
        </section>

        <div className="db-home-cols">
          <div className="db-home-main">
            <HomeTodayPanel className="db-home__today" />
            <WhosAroundPanel className="db-home__who" />
            <section className="db-panel db-home__rb" id="reality-break" aria-labelledby="rb">
              <div className="row-between" style={{ alignItems: "baseline", gap: "var(--space-3)" }}>
                <div>
                  <h2 id="rb" className="t-h2" style={{ margin: 0 }}>
                    Reality Break
                  </h2>
                  <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>
                    Your game nights, all in one place.
                  </p>
                </div>
                <Link to="/games" className="db-link">
                  See all games
                </Link>
              </div>
              <div className="db-games">
                {GAMES.map((g) => {
                  const row = live?.find((l) => l.game === g.key);
                  const info = gameInfo(g.key);
                  return (
                    <div key={g.to} className="db-game-wrap">
                      <Link to={g.to} className={"db-game" + (row ? " db-game--live" : "")}>
                        <span className="db-game__tile" aria-hidden="true">
                          <PixelIcon name={g.icon} size={32} />
                        </span>
                        <span className="t-body-sm" style={{ fontWeight: 700 }}>
                          {g.name}
                        </span>
                        {row && <span className="badge badge-live db-game__live">LIVE</span>}
                      </Link>
                      {row && info && (
                        <div className="db-game__actions">
                          {row.my_role === "host" ? (
                            <Link to={info.hostPath(row.session_id)} className="btn btn-primary btn-sm" aria-label={`Host controls for ${g.name}`}>
                              Host controls
                            </Link>
                          ) : (
                            <>
                              <Link to={info.lobbyPath} className="btn btn-primary btn-sm" aria-label={`${row.my_role === "player" ? "Back to" : "Join"} ${g.name}`}>
                                {row.my_role === "player" ? "Back to game" : "Join"}
                              </Link>
                              {row.my_role !== "player" && (
                                <Link to={info.spectatePath(row.session_id)} className="btn btn-secondary btn-sm" aria-label={`${row.i_am_spectating ? "Keep watching" : "Spectate"} ${g.name}`}>
                                  {row.i_am_spectating ? "Keep watching" : "Spectate"}
                                </Link>
                              )}
                              {row.i_am_spectating && (
                                <button type="button" className="btn btn-ghost btn-sm" onClick={stopWatching}>
                                  Stop watching
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              {liveMessage && (
                <p className="hint" role="alert" style={{ margin: "8px 0 0" }}>
                  {liveMessage}
                </p>
              )}
            </section>
          </div>

          <div className="db-home-side">
            <AroundDebbiePanel className="db-home__feed" />
            <ComingUpPanel />
          </div>
        </div>
      </main>
      <WhatsNewPopup checkedIn={!!status?.checked_in_today} />
    </div>
  );
}

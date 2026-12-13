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
import DeskScene from "../components/DeskScene";

// Home answers three questions in about ten seconds: where am I (my desk),
// what can I do today, and who else is here. Layout follows the Debbie Home
// concept. Only real data is shown: the check-in and streak come from the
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

function HomeDeskCard() {
  const { saved, loading } = useMyDesk();
  const names = saved.companions.map(buddyName);
  const scene = `/desk/scene-${saved.companions[0] ?? "none"}.png`;
  const line =
    names.length > 1
      ? `${names.join(" and ")} are keeping your seat.`
      : names.length === 1
        ? `${names[0]} is keeping your seat.`
        : "Your companion spot is waiting for your first buddy. Your first one is earned, not handed out.";
  return (
    <section className="db-panel db-home__desk md-home" aria-labelledby="home-desk">
      <div className="row-between" style={{ alignItems: "center", gap: "var(--space-3)", flexWrap: "wrap" }}>
        <div>
          <h2 id="home-desk" className="t-h2" style={{ margin: 0 }}>
            My Desk
          </h2>
          <p className="t-body-sm text-muted" style={{ margin: "4px 0 0" }}>
            Your own little corner of DeskBuddies.
          </p>
        </div>
        <div className="md-actions">
          <Link to="/my-desk?decorate=1" className="btn btn-secondary">
            Decorate
          </Link>
          <Link to="/my-desk" className="btn btn-primary">
            Open My Desk
          </Link>
        </div>
      </div>
      <div className="md-scene">
        <DeskScene
          src={scene}
          alt={loading ? "" : names.length ? `Your desk with ${names.join(" and ")} on the companion mat` : "Your desk with an empty spot for a companion"}
          decor={saved.decor} looks={saved.looks}
          buddy={saved.companions[0]}
          wardrobe={saved.wardrobe}
          className="md-scene__img"
        />
      </div>
      <div className="md-stage__bar">
        <p className="t-body-sm" style={{ margin: 0, flex: "1 1 320px", minWidth: 0 }}>
          {line}
        </p>
        <div role="group" aria-label="Change View" className="md-views__row">
          <button type="button" aria-pressed="true" className="md-seg md-seg--on">Desktop</button>
          <button type="button" aria-disabled="true" aria-label="Workspace, locked" className="md-seg md-seg--locked">🔒 Workspace</button>
          <button type="button" aria-disabled="true" aria-label="Room, locked" className="md-seg md-seg--locked">🔒 Room</button>
        </div>
      </div>
    </section>
  );
}

export default function HomePage() {
  const { profile } = useAuth();
  const { status, busy, error, claim } = useDailyCheckIn();
  const name = profile?.username ?? "";
  const { games: live, refresh } = useLiveGames();
  const [liveMessage, setLiveMessage] = useState<string | null>(null);

  async function stopWatching() {
    setLiveMessage(null);
    const { error } = await invokeFunction("my-game-slots", { action: "release_spectate" });
    if (error) setLiveMessage(error);
    refresh();
  }

  // Came back after a gap: the streak reset, but nothing earned is lost.
  const returning = !!status && !status.checked_in_today && status.current_streak === 0 && status.total_checkins > 0;
  const streak = status?.current_streak ?? 0;

  const title = returning ? "Your Seat's Still Here." : `${timeOfDayGreeting()}${name ? `, ${name}` : ""}.`;
  const body = returning
    ? `Welcome back${name ? `, ${name}` : ""}. Nothing you've earned was taken away while you were out.`
    : "Pick up wherever feels right.";
  const streakText = !status
    ? "…"
    : streak > 0
      ? `${streak} ${streak === 1 ? "day" : "days"}`
      : status.total_checkins === 0
        ? "starts today"
        : "fresh start";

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
            <div className="db-chips">
              <span className="db-chip" role="img" aria-label={`Buddy Streak, ${streakText}`}>
                <PixelIcon name="buddy-streak" size={32} />
                {streakText}
              </span>
            </div>
          </div>
          <DailyCheckInCard status={status} busy={busy} error={error} onClaim={claim} />
        </section>

        <div className="db-home-cols">
          <div className="db-home-main">
            <HomeDeskCard />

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
            <HomeTodayPanel className="db-home__today" />
            <WhosAroundPanel className="db-home__who" />
            <ComingUpPanel />
          </div>
        </div>
      </main>
    </div>
  );
}

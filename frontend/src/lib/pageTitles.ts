import { matchPath } from "react-router-dom";

// One place that decides the browser tab title for every route. RouteTitle (components/RouteTitle.tsx)
// applies it on each navigation, so a page can never keep the title of the page before it. This replaces
// the old per-page document.title lines that only existed on some admin pages and were never reset.
// First match wins, so list specific routes before general ones. A route not listed falls back to the app name.

const APP = "DeskBuddies";

const TITLES: [path: string, title: string][] = [
  ["/login", "Sign in"],
  ["/not-a-member", "Membership needed"],
  ["/about", "About Debbie"],
  ["/about/help", "Help and FAQ"],
  ["/about/rules", "Community Rules"],
  ["/privacy", "Privacy"],
  ["/terms", "Terms of use"],
  ["/", "Home"],
  ["/games", "Games"],
  ["/boards", "Buddy Boards"],
  ["/events", "Events"],
  ["/deskfinds", "Desk Finds"],
  ["/common-room", "The Common Room"],
  ["/desk-time", "Desk Time"],
  ["/beyond-the-desk", "Beyond the Desk"],
  ["/my-desk", "My Desk"],
  ["/my-desk/visitor-preview", "My Desk (visitor view)"],
  ["/members/:id", "A member’s desk"],
  ["/buddybook", "Buddybook"],
  ["/buddy-collection", "Buddy Collection"],
  ["/keep-the-desk-lit", "Keep the Desk Lit"],
  ["/thank-you-board", "The Thank-You Board"],
  ["/pull-up-a-chair", "Pull Up a Chair"],
  ["/notifications", "Notifications"],
  ["/whats-new", "What’s new"],
  ["/settings", "Settings"],
  ["/note-for-debbie", "A Note for Debbie"],
  ["/my-avatar", "My Avatar"],
  ["/nameplate", "Nameplate"],
  ["/desk-log", "Desk Log"],
  ["/profile", "Buddy Profile"],

  ["/trivia", "Trivia Night"],
  ["/trivia/play/:sessionId", "Trivia Night"],
  ["/feud/lobby", "Family Feud"],
  ["/feud/play/:sessionId", "Family Feud"],
  ["/uno/lobby", "UNO"],
  ["/uno/play/:sessionId", "UNO"],
  ["/in-between/lobby", "In Between"],
  ["/in-between/play/:sessionId", "In Between"],
  ["/bomb-party/lobby", "Bomb Party"],
  ["/bomb-party/play/:sessionId", "Bomb Party"],
  ["/impostor/lobby", "Impostor WHO?"],
  ["/impostor/play/:sessionId", "Impostor WHO?"],
  ["/wheel/lobby", "Wheel of Fortune"],
  ["/wheel/play/:sessionId", "Wheel of Fortune"],
  ["/rebus/lobby", "Type What You See"],
  ["/rebus/play/:sessionId", "Type What You See"],
  ["/games/daily-puzzle", "Daily Puzzle"],
  ["/games/daily-trivia", "Daily Trivia"],
  ["/games/daily-anagram", "Daily Anagram"],
  ["/games/daily-sudoku", "Daily Sudoku"],
  ["/games/daily-word-search", "Daily Word Search"],

  // Admin
  ["/admin", "Admin"],
  ["/admin/reports", "Reports"],
  ["/admin/notes", "A Note for Debbie (staff)"],
  ["/admin/game-reports", "Game reports"],
  ["/admin/members", "Member records"],
  ["/admin/economy", "Economy settings"],
  ["/admin/side-quests", "Side Quests config"],
  ["/admin/log", "Admin log"],

  // Moderator game tools
  ["/mod", "Moderator tools"],
  ["/mod/sets", "Trivia sets"],
  ["/mod/sets/:setId", "Edit trivia set"],
  ["/mod/host/:sessionId", "Hosting Trivia Night"],
  ["/mod/spectate/:sessionId", "Watching Trivia Night"],
  ["/mod/feud-sets", "Family Feud sets"],
  ["/mod/feud-sets/:setId", "Edit Family Feud set"],
  ["/mod/feud-host/:sessionId", "Hosting Family Feud"],
  ["/mod/feud-spectate/:sessionId", "Watching Family Feud"],
  ["/mod/uno-host/:sessionId", "Hosting UNO"],
  ["/mod/uno-spectate/:sessionId", "Watching UNO"],
  ["/mod/impostor-categories", "Impostor WHO? categories"],
  ["/mod/impostor-categories/:categoryId", "Edit Impostor WHO? category"],
  ["/mod/impostor-host/:sessionId", "Hosting Impostor WHO?"],
  ["/mod/impostor-spectate/:sessionId", "Watching Impostor WHO?"],
  ["/mod/wheel-categories", "Wheel of Fortune categories"],
  ["/mod/wheel-categories/:categoryId", "Edit Wheel of Fortune category"],
  ["/mod/wheel-host/:sessionId", "Hosting Wheel of Fortune"],
  ["/mod/wheel-spectate/:sessionId", "Watching Wheel of Fortune"],
  ["/mod/rebus-sets", "Type What You See sets"],
  ["/mod/rebus-sets/:setId", "Edit Type What You See set"],
  ["/mod/rebus-host/:sessionId", "Hosting Type What You See"],
  ["/mod/rebus-spectate/:sessionId", "Watching Type What You See"],
];

export function titleForPath(pathname: string): string {
  for (const [path, title] of TITLES) {
    if (matchPath({ path, end: true }, pathname)) return `${title} · ${APP}`;
  }
  return APP;
}

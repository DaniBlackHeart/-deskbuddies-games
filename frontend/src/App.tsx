import { lazy, Suspense } from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider } from "./contexts/AuthContext";
import { FocusBlockProvider } from "./contexts/FocusBlockProvider";
import FocusTimerLayer from "./components/FocusTimerLayer";
import RewardPopups from "./components/RewardPopups";
import RouteTitle from "./components/RouteTitle";
import { RouteErrorBoundary } from "./components/AppErrorBoundary";
import { ProtectedRoute, ModRoute, AdminRoute } from "./components/ProtectedRoute";
import SoundToggle from "./components/SoundToggle";
import AppFooter from "./components/AppFooter";
import RouteLoadingFallback from "./components/RouteLoadingFallback";

// Kept as static imports: this is the "shell" every visitor hits before
// they've even reached a game (or ever, if they're not a member) — no
// reason to make login/first-paint wait on a chunk fetch for it.
import LoginPage from "./pages/LoginPage";
import NotAMemberPage from "./pages/NotAMemberPage";
import DashboardPage from "./pages/DashboardPage";
import HomePage from "./pages/HomePage";
import ProfilePage from "./pages/ProfilePage";
import EditShelfPage from "./pages/EditShelfPage";
import MyDeskPage from "./pages/MyDeskPage";
import MyDeskVisitorPreviewPage from "./pages/MyDeskVisitorPreviewPage";
import MemberProfilePage from "./pages/MemberProfilePage";
import CommonRoomPage from "./pages/CommonRoomPage";
import DeskTimePage from "./pages/DeskTimePage";
import BeyondTheDeskPage from "./pages/BeyondTheDeskPage";
import BuddyBoardsPage from "./pages/BuddyBoardsPage";
import BuddyCalendarPage from "./pages/BuddyCalendarPage";
import KeepTheDeskLitPage from "./pages/KeepTheDeskLitPage";
import ThankYouBoardPage from "./pages/ThankYouBoardPage";
import NoteForDebbiePage from "./pages/NoteForDebbiePage";
import SettingsPage from "./pages/SettingsPage";
import NotificationsPage from "./pages/NotificationsPage";
import WhatsNewPage from "./pages/WhatsNewPage";
import DeskLogPage from "./pages/DeskLogPage";
import MyAvatarPage from "./pages/MyAvatarPage";
import PullUpAChairPage from "./pages/PullUpAChairPage";
import BuddybookPage from "./pages/BuddybookPage";
import BuddyCollectionPage from "./pages/BuddyCollectionPage";
import DeskFindsPage from "./pages/DeskFindsPage";
import ComingSoonPage from "./components/ComingSoonPage";
import AboutDebbiePage from "./pages/AboutDebbiePage";
import PrivacyTermsPage from "./pages/PrivacyTermsPage";

// Everything below is lazy-loaded, grouped into one chunk per game. Each
// game's pages (lobby, play, and its mod pages, which live flat in
// pages/mod/ rather than their own folder — a naming leftover from Trivia
// being first) are re-exported from one pages/<game>/<game>.bundle.ts
// barrel file. Every lazy() below for a given game calls the SAME
// `import("...<game>.bundle")` specifier, and the module loader dedupes
// that automatically — it fetches
// that one chunk once, on first navigation into the game, and reuses it for
// every other page in that game for the rest of the session. A player only
// ever downloads the one game they're playing; a MOD moving between that
// game's lobby/host/spectator/editor screens gets it all from that single
// already-cached chunk instead of several separate fetches.
//
// This relies on plain JS import() caching rather than any custom bundler
// chunking config — deliberately: the obvious alternative (a custom
// manualChunks/codeSplitting rule to merge each game's separately-lazy-
// loaded pages into one chunk) hit real bugs in the current Vite/Rolldown
// version, where a component shared by two games (Timer, Buzzer, sounds.ts,
// etc.) would get welded entirely inside one game's chunk instead of its
// own, making a supposedly-unrelated game silently fetch that whole other
// game's bundle just to get the shared piece. Barrel-file caching sidesteps
// that entirely and needs no bundler-version-specific configuration.
//
// Adding game #7: put its pages in their own pages/<game>/ folder as usual,
// add a pages/<game>/<game>.bundle.ts re-exporting them (mirror an existing
// one), and add its lazy() + Route entries below. It automatically gets its own
// chunk — no other game's bundle grows, and nothing here needs to know
// which components or lib files it happens to share with existing games.

const ModDashboardPage = lazy(() => import("./pages/mod/ModDashboardPage"));
const StaffReportsPage = lazy(() => import("./pages/mod/StaffReportsPage"));
const AdminMembersPage = lazy(() => import("./pages/mod/AdminMembersPage"));
const AdminRewardsPage = lazy(() => import("./pages/mod/AdminRewardsPage"));
const AdminMilestonesPage = lazy(() => import("./pages/mod/AdminMilestonesPage"));
const AdminCalendarEventsPage = lazy(() => import("./pages/mod/AdminCalendarEventsPage"));
const AdminGrantsOverviewPage = lazy(() => import("./pages/mod/AdminGrantsOverviewPage"));
const AdminFoundiePlacesPage = lazy(() => import("./pages/mod/AdminFoundiePlacesPage"));
const AdminTrophiesPage = lazy(() => import("./pages/mod/AdminTrophiesPage"));
const AdminNoctalyPage = lazy(() => import("./pages/mod/AdminNoctalyPage"));
const AdminWhatsNewPage = lazy(() => import("./pages/mod/AdminWhatsNewPage"));
const AdminAvatarPartsPage = lazy(() => import("./pages/mod/AdminAvatarPartsPage"));
const AdminDeskFindsPage = lazy(() => import("./pages/mod/AdminDeskFindsPage"));
const AdminEconomyPage = lazy(() => import("./pages/mod/AdminEconomyPage"));
const AdminSideQuestsPage = lazy(() => import("./pages/mod/AdminSideQuestsPage"));
const AdminShell = lazy(() => import("./pages/mod/AdminShell"));
const AdminOverviewPage = lazy(() => import("./pages/mod/AdminOverviewPage"));
const AdminClaimFlagsPage = lazy(() => import("./pages/mod/AdminClaimFlagsPage"));
const AdminLogPage = lazy(() => import("./pages/mod/AdminLogPage"));
const AdminSupportPage = lazy(() => import("./pages/mod/AdminSupportPage"));
const AdminNotesPage = lazy(() => import("./pages/mod/AdminNotesPage"));
const AdminGameReportsPage = lazy(() => import("./pages/mod/AdminGameReportsPage"));

// Trivia
const loadTrivia = () => import("./pages/trivia/trivia.bundle");
const TriviaLobbyPage = lazy(() => loadTrivia().then((m) => ({ default: m.TriviaLobbyPage })));
const TriviaPlayPage = lazy(() => loadTrivia().then((m) => ({ default: m.TriviaPlayPage })));
const QuestionSetsPage = lazy(() => loadTrivia().then((m) => ({ default: m.QuestionSetsPage })));
const QuestionSetEditorPage = lazy(() => loadTrivia().then((m) => ({ default: m.QuestionSetEditorPage })));
const HostSessionPage = lazy(() => loadTrivia().then((m) => ({ default: m.HostSessionPage })));
const SpectatorPage = lazy(() => loadTrivia().then((m) => ({ default: m.SpectatorPage })));

// Family Feud
const loadFeud = () => import("./pages/feud/feud.bundle");
const FeudLobbyPage = lazy(() => loadFeud().then((m) => ({ default: m.FeudLobbyPage })));
const FeudPlayPage = lazy(() => loadFeud().then((m) => ({ default: m.FeudPlayPage })));
const FeudSetsPage = lazy(() => loadFeud().then((m) => ({ default: m.FeudSetsPage })));
const FeudSetEditorPage = lazy(() => loadFeud().then((m) => ({ default: m.FeudSetEditorPage })));
const HostFeudSessionPage = lazy(() => loadFeud().then((m) => ({ default: m.HostFeudSessionPage })));
const FeudSpectatorPage = lazy(() => loadFeud().then((m) => ({ default: m.FeudSpectatorPage })));

// UNO
const loadUno = () => import("./pages/uno/uno.bundle");
const UnoLobbyPage = lazy(() => loadUno().then((m) => ({ default: m.UnoLobbyPage })));
const UnoPlayPage = lazy(() => loadUno().then((m) => ({ default: m.UnoPlayPage })));
const HostUnoSessionPage = lazy(() => loadUno().then((m) => ({ default: m.HostUnoSessionPage })));
const UnoSpectatorPage = lazy(() => loadUno().then((m) => ({ default: m.UnoSpectatorPage })));
const loadInBetween = () => import("./pages/in-between/in-between.bundle");
const InBetweenLobbyPage = lazy(() => loadInBetween().then((m) => ({ default: m.InBetweenLobbyPage })));
const InBetweenPlayPage = lazy(() => loadInBetween().then((m) => ({ default: m.InBetweenPlayPage })));
const loadBombParty = () => import("./pages/bomb-party/bomb-party.bundle");
const BombPartyLobbyPage = lazy(() => loadBombParty().then((m) => ({ default: m.BombPartyLobbyPage })));
const BombPartyPlayPage = lazy(() => loadBombParty().then((m) => ({ default: m.BombPartyPlayPage })));

// Impostor WHO?
const loadImpostor = () => import("./pages/impostor/impostor.bundle");
const ImpostorLobbyPage = lazy(() => loadImpostor().then((m) => ({ default: m.ImpostorLobbyPage })));
const ImpostorPlayPage = lazy(() => loadImpostor().then((m) => ({ default: m.ImpostorPlayPage })));
const ImpostorCategoriesPage = lazy(() => loadImpostor().then((m) => ({ default: m.ImpostorCategoriesPage })));
const ImpostorCategoryEditorPage = lazy(() =>
  loadImpostor().then((m) => ({ default: m.ImpostorCategoryEditorPage }))
);
const HostImpostorSessionPage = lazy(() => loadImpostor().then((m) => ({ default: m.HostImpostorSessionPage })));
const ImpostorSpectatorPage = lazy(() => loadImpostor().then((m) => ({ default: m.ImpostorSpectatorPage })));

// Wheel of Fortune
const loadWheel = () => import("./pages/wheel/wheel.bundle");
const WheelLobbyPage = lazy(() => loadWheel().then((m) => ({ default: m.WheelLobbyPage })));
const WheelPlayPage = lazy(() => loadWheel().then((m) => ({ default: m.WheelPlayPage })));
const WheelCategoriesPage = lazy(() => loadWheel().then((m) => ({ default: m.WheelCategoriesPage })));
const WheelCategoryEditorPage = lazy(() => loadWheel().then((m) => ({ default: m.WheelCategoryEditorPage })));
const HostWheelSessionPage = lazy(() => loadWheel().then((m) => ({ default: m.HostWheelSessionPage })));
const WheelSpectatorPage = lazy(() => loadWheel().then((m) => ({ default: m.WheelSpectatorPage })));

// Type What You See (rebus)
const loadRebus = () => import("./pages/rebus/rebus.bundle");
const RebusLobbyPage = lazy(() => loadRebus().then((m) => ({ default: m.RebusLobbyPage })));
const RebusPlayPage = lazy(() => loadRebus().then((m) => ({ default: m.RebusPlayPage })));
const RebusSetsPage = lazy(() => loadRebus().then((m) => ({ default: m.RebusSetsPage })));
const RebusSetEditorPage = lazy(() => loadRebus().then((m) => ({ default: m.RebusSetEditorPage })));
const HostRebusSessionPage = lazy(() => loadRebus().then((m) => ({ default: m.HostRebusSessionPage })));
const RebusSpectatorPage = lazy(() => loadRebus().then((m) => ({ default: m.RebusSpectatorPage })));

// Daily Puzzle
const loadDailyPuzzle = () => import("./pages/daily-puzzle/daily-puzzle.bundle");
const DailyPuzzlePage = lazy(() => loadDailyPuzzle().then((m) => ({ default: m.DailyPuzzlePage })));

// Daily Trivia
const loadDailyTrivia = () => import("./pages/daily-trivia/daily-trivia.bundle");
const DailyTriviaPage = lazy(() => loadDailyTrivia().then((m) => ({ default: m.DailyTriviaPage })));

// Daily Anagram (Letter Shuffle)
const loadDailyAnagram = () => import("./pages/daily-anagram/daily-anagram.bundle");
const DailyAnagramPage = lazy(() => loadDailyAnagram().then((m) => ({ default: m.DailyAnagramPage })));

// Daily Sudoku (Number Nook)
const loadDailySudoku = () => import("./pages/daily-sudoku/daily-sudoku.bundle");
const DailySudokuPage = lazy(() => loadDailySudoku().then((m) => ({ default: m.DailySudokuPage })));

// Daily Word Search (Word Hunt)
const loadDailyWordSearch = () => import("./pages/daily-word-search/daily-word-search.bundle");
const DailyWordSearchPage = lazy(() => loadDailyWordSearch().then((m) => ({ default: m.DailyWordSearchPage })));

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <FocusBlockProvider>
        <SoundToggle />
        <FocusTimerLayer />
        <RouteErrorBoundary quiet><RewardPopups /></RouteErrorBoundary>
        <RouteTitle />
        <RouteErrorBoundary>
        <Suspense fallback={<RouteLoadingFallback />}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/not-a-member" element={<NotAMemberPage />} />
            {/* Footer pages: public on purpose, so Privacy and Terms can be read before signing in. */}
            <Route path="/about" element={<AboutDebbiePage tab="about" />} />
            <Route path="/about/help" element={<AboutDebbiePage tab="help" />} />
            <Route path="/about/rules" element={<AboutDebbiePage tab="rules" />} />
            <Route path="/privacy" element={<PrivacyTermsPage tab="privacy" />} />
            <Route path="/terms" element={<PrivacyTermsPage tab="terms" />} />

            <Route
              path="/"
              element={
                <ProtectedRoute>
                  <HomePage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/games"
              element={
                <ProtectedRoute>
                  <DashboardPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/boards"
              element={
                <ProtectedRoute>
                  <BuddyBoardsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/events"
              element={
                <ProtectedRoute>
                  <BuddyCalendarPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/deskfinds"
              element={
                <ProtectedRoute>
                  <DeskFindsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/common-room"
              element={
                <ProtectedRoute>
                  <CommonRoomPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/desk-time"
              element={
                <ProtectedRoute>
                  <DeskTimePage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/beyond-the-desk"
              element={
                <ProtectedRoute>
                  <BeyondTheDeskPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/my-desk"
              element={
                <ProtectedRoute>
                  <MyDeskPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/members/:id"
              element={
                <ProtectedRoute>
                  <MemberProfilePage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/my-desk/visitor-preview"
              element={
                <ProtectedRoute>
                  <MyDeskVisitorPreviewPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/buddybook"
              element={
                <ProtectedRoute>
                  <BuddybookPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/buddy-collection"
              element={
                <ProtectedRoute>
                  <BuddyCollectionPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/keep-the-desk-lit"
              element={
                <ProtectedRoute>
                  <KeepTheDeskLitPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/thank-you-board"
              element={
                <ProtectedRoute>
                  <ThankYouBoardPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/pull-up-a-chair"
              element={
                <ProtectedRoute>
                  <PullUpAChairPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/notifications"
              element={
                <ProtectedRoute>
                  <NotificationsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/whats-new"
              element={
                <ProtectedRoute>
                  <WhatsNewPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/settings"
              element={
                <ProtectedRoute>
                  <SettingsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/note-for-debbie"
              element={
                <ProtectedRoute>
                  <NoteForDebbiePage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/my-avatar"
              element={
                <ProtectedRoute>
                  <MyAvatarPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/nameplate"
              element={
                <ProtectedRoute>
                  <ComingSoonPage title="Nameplate" blurb="Your nameplate will show under your name. Nameplates are coming soon." />
                </ProtectedRoute>
              }
            />
            <Route
              path="/desk-log"
              element={
                <ProtectedRoute>
                  <DeskLogPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/profile"
              element={
                <ProtectedRoute>
                  <ProfilePage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/profile/shelf"
              element={
                <ProtectedRoute>
                  <EditShelfPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/trivia"
              element={
                <ProtectedRoute>
                  <TriviaLobbyPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/trivia/play/:sessionId"
              element={
                <ProtectedRoute>
                  <TriviaPlayPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/feud/lobby"
              element={
                <ProtectedRoute>
                  <FeudLobbyPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/feud/play/:sessionId"
              element={
                <ProtectedRoute>
                  <FeudPlayPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/uno/lobby"
              element={
                <ProtectedRoute>
                  <UnoLobbyPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/uno/play/:sessionId"
              element={
                <ProtectedRoute>
                  <UnoPlayPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/in-between/lobby"
              element={
                <ProtectedRoute>
                  <InBetweenLobbyPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/in-between/play/:sessionId"
              element={
                <ProtectedRoute>
                  <InBetweenPlayPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/bomb-party/lobby"
              element={
                <ProtectedRoute>
                  <BombPartyLobbyPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/bomb-party/play/:sessionId"
              element={
                <ProtectedRoute>
                  <BombPartyPlayPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/impostor/lobby"
              element={
                <ProtectedRoute>
                  <ImpostorLobbyPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/impostor/play/:sessionId"
              element={
                <ProtectedRoute>
                  <ImpostorPlayPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/wheel/lobby"
              element={
                <ProtectedRoute>
                  <WheelLobbyPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/wheel/play/:sessionId"
              element={
                <ProtectedRoute>
                  <WheelPlayPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/games/daily-puzzle"
              element={
                <ProtectedRoute>
                  <DailyPuzzlePage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/games/daily-trivia"
              element={
                <ProtectedRoute>
                  <DailyTriviaPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/games/daily-anagram"
              element={
                <ProtectedRoute>
                  <DailyAnagramPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/games/daily-sudoku"
              element={
                <ProtectedRoute>
                  <DailySudokuPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/games/daily-word-search"
              element={
                <ProtectedRoute>
                  <DailyWordSearchPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/rebus/lobby"
              element={
                <ProtectedRoute>
                  <RebusLobbyPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/rebus/play/:sessionId"
              element={
                <ProtectedRoute>
                  <RebusPlayPage />
                </ProtectedRoute>
              }
            />

            <Route
              path="/admin"
              element={
                <AdminRoute>
                  <AdminShell />
                </AdminRoute>
              }
            >
              <Route index element={<AdminOverviewPage />} />
              <Route path="reports" element={<StaffReportsPage />} />
              <Route path="notes" element={<AdminNotesPage />} />
              <Route path="game-reports" element={<AdminGameReportsPage />} />
              <Route path="members" element={<AdminRoute><AdminMembersPage /></AdminRoute>} />
              <Route path="rewards" element={<AdminRoute><AdminRewardsPage /></AdminRoute>} />
              <Route path="milestones" element={<AdminRoute><AdminMilestonesPage /></AdminRoute>} />
              <Route path="calendar-events" element={<AdminCalendarEventsPage />} />
              <Route path="grants" element={<AdminRoute><AdminGrantsOverviewPage /></AdminRoute>} />
              <Route path="founding-members" element={<AdminRoute><AdminFoundiePlacesPage /></AdminRoute>} />
              <Route path="trophies" element={<AdminRoute><AdminTrophiesPage /></AdminRoute>} />
              <Route path="noctaly" element={<AdminRoute><AdminNoctalyPage /></AdminRoute>} />
              <Route path="whats-new" element={<AdminRoute><AdminWhatsNewPage /></AdminRoute>} />
              <Route path="avatar-parts" element={<AdminRoute><AdminAvatarPartsPage /></AdminRoute>} />
              <Route path="desk-finds" element={<AdminRoute><AdminDeskFindsPage /></AdminRoute>} />
              <Route path="economy" element={<AdminRoute><AdminEconomyPage /></AdminRoute>} />
              <Route path="side-quests" element={<AdminRoute><AdminSideQuestsPage /></AdminRoute>} />
              <Route path="support" element={<AdminRoute><AdminSupportPage /></AdminRoute>} />
              <Route path="claim-flags" element={<AdminRoute><AdminClaimFlagsPage /></AdminRoute>} />
              <Route path="log" element={<AdminRoute><AdminLogPage /></AdminRoute>} />
            </Route>
            {/* Earlier addresses, kept so saved links still work */}
            <Route path="/mod/reports" element={<Navigate to="/admin/reports" replace />} />
            <Route path="/mod/admin" element={<Navigate to="/admin/members" replace />} />
            <Route path="/mod/economy" element={<Navigate to="/admin/economy" replace />} />
            <Route
              path="/mod"
              element={
                <ModRoute>
                  <ModDashboardPage />
                </ModRoute>
              }
            />
            <Route
              path="/mod/sets"
              element={
                <ProtectedRoute>
                  <QuestionSetsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/mod/sets/:setId"
              element={
                <ModRoute>
                  <QuestionSetEditorPage />
                </ModRoute>
              }
            />
            <Route
              path="/mod/host/:sessionId"
              element={
                <ProtectedRoute>
                  <HostSessionPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/mod/spectate/:sessionId"
              element={
                <ProtectedRoute>
                  <SpectatorPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/mod/feud-sets"
              element={
                <ProtectedRoute>
                  <FeudSetsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/mod/feud-sets/:setId"
              element={
                <ModRoute>
                  <FeudSetEditorPage />
                </ModRoute>
              }
            />
            <Route
              path="/mod/feud-host/:sessionId"
              element={
                <ProtectedRoute>
                  <HostFeudSessionPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/mod/feud-spectate/:sessionId"
              element={
                <ProtectedRoute>
                  <FeudSpectatorPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/mod/uno-host/:sessionId"
              element={
                <ProtectedRoute>
                  <HostUnoSessionPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/mod/uno-spectate/:sessionId"
              element={
                <ProtectedRoute>
                  <UnoSpectatorPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/mod/impostor-categories"
              element={
                <ProtectedRoute>
                  <ImpostorCategoriesPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/mod/impostor-categories/:categoryId"
              element={
                <ModRoute>
                  <ImpostorCategoryEditorPage />
                </ModRoute>
              }
            />
            <Route
              path="/mod/impostor-host/:sessionId"
              element={
                <ProtectedRoute>
                  <HostImpostorSessionPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/mod/impostor-spectate/:sessionId"
              element={
                <ProtectedRoute>
                  <ImpostorSpectatorPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/mod/wheel-categories"
              element={
                <ProtectedRoute>
                  <WheelCategoriesPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/mod/wheel-categories/:categoryId"
              element={
                <ModRoute>
                  <WheelCategoryEditorPage />
                </ModRoute>
              }
            />
            <Route
              path="/mod/wheel-host/:sessionId"
              element={
                <ProtectedRoute>
                  <HostWheelSessionPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/mod/wheel-spectate/:sessionId"
              element={
                <ProtectedRoute>
                  <WheelSpectatorPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/mod/rebus-sets"
              element={
                <ProtectedRoute>
                  <RebusSetsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/mod/rebus-sets/:setId"
              element={
                <ModRoute>
                  <RebusSetEditorPage />
                </ModRoute>
              }
            />
            <Route
              path="/mod/rebus-host/:sessionId"
              element={
                <ProtectedRoute>
                  <HostRebusSessionPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/mod/rebus-spectate/:sessionId"
              element={
                <ProtectedRoute>
                  <RebusSpectatorPage />
                </ProtectedRoute>
              }
            />
          </Routes>
        </Suspense>
        </RouteErrorBoundary>
        <AppFooter />
        </FocusBlockProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}

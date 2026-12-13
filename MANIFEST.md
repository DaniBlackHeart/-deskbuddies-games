# Bomb Party delta (applies on top of the In Between build)

Unzip over the repo root. Nothing is deleted.

New: bomb-party-play + get-bomb-party-state edge functions, _shared/bombParty.ts (+ tests),
migrations 0129 (tables, RLS, room-kit hooks) and 0130 (word list + prompts, ~780KB),
seed/bomb-party/ (generator, word lists, README), frontend/src/pages/bomb-party/*,
BombPartyRulesModal, useBombPartyPacer.
Edited: utils.ts, gameRewards.ts, room-chat, report-player, App.tsx, gameCatalog/gameRoutes/pageTitles,
HomePage, DashboardPage, GameHallOfFame, ReportPlayerButton, RoomChat, MemberHostPage, ModDashboardPage,
types/index.ts, global.css (appended .bp-* block).

All gameplay values are PROVISIONAL (see claude/Debbie_Bomb_Party_Mechanics_Draft_v0.md).
Not run by me: SQL migrations, edge-function deploys, browser/realtime tests.

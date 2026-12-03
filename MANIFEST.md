# Fix: stale browser tab title ("Admin" showing on non-admin pages) (3 Dec 2026)
New:     frontend/src/lib/pageTitles.ts            (route -> title table, covers every route in App.tsx)
New:     frontend/src/components/RouteTitle.tsx    (sets the tab title on every navigation)
Changed: frontend/src/App.tsx                      (mounts RouteTitle; also contains RewardPopups from the pop-ups zip)
Changed: frontend/src/pages/mod/Admin{Overview,Notes,GameReports,Money,Economy,SideQuests,Log}Page.tsx  (old per-page document.title lines removed)
Frontend only: no migration, no function deploy.

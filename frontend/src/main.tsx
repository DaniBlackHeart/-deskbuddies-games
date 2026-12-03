import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles/global.css";
import { initTheme } from "./lib/theme";
import { initMotion } from "./lib/motion";
import { reloadOnceForNewVersion } from "./lib/chunkReload";

initTheme();
initMotion();

// A page file failed to load (usually: Debbie was updated while this tab was open). Fetch the new version.
window.addEventListener("vite:preloadError", (event) => {
  if (reloadOnceForNewVersion()) event.preventDefault();
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);

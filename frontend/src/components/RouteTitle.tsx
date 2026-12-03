import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { titleForPath } from "../lib/pageTitles";

// Sets the browser tab title from the current route, on every navigation (see lib/pageTitles.ts).
export default function RouteTitle() {
  const { pathname } = useLocation();
  useEffect(() => { document.title = titleForPath(pathname); }, [pathname]);
  return null;
}

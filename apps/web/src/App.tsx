import { lazy, Suspense, useEffect, useState } from "react";
import { Login } from "./console/Login";
import { Console, Ticker } from "./console/Panels";
import { SidePanel } from "./console/Drawer";
import { Alerts } from "./console/Alerts";
import { Settings } from "./console/Settings";
import { Search } from "./console/Search";
import { StopButton } from "./console/StopButton";
import { useTown } from "./store";

// The 3D town is loaded only after login, so the login page stays tiny.
const Town = lazy(() => import("./town/Town").then((m) => ({ default: m.Town })));

function hasWebGL(): boolean {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
}

/** Brings the projects and ideas into view; the panel may still be loading. */
function showProjects(tries = 20) {
  const el = document.querySelector(".console .projects");
  if (el) el.scrollIntoView({ block: "start" });
  else if (tries) setTimeout(() => showProjects(tries - 1), 100);
}

export function App() {
  const { me, checked, init, logout, approvals, error, setError } = useTown();
  const [view, setView] = useState<"town" | "console" | "settings">(() => (hasWebGL() ? "town" : "console"));
  useEffect(() => { void init(); }, [init]);

  if (!checked) return <main className="login"><p>Loading…</p></main>;
  if (!me) return <Login />;
  return (
    <div className="app">
      <header className="top">
        <h1>Rowjow City</h1>
        <nav>
          <button aria-pressed={view === "town"} onClick={() => setView("town")}>Town</button>
          <button aria-pressed={view === "console"} onClick={() => setView("console")}>Console{approvals.length ? <b className="badge">{approvals.length}</b> : null}</button>
          <button aria-pressed={view === "settings"} onClick={() => setView("settings")}>Settings</button>
        </nav>
        <Alerts onView={(v) => { if (v === "settings") setView("settings"); else { setView("console"); showProjects(); } }} />
        <Search onProjects={() => { setView("console"); showProjects(); }} />
        <StopButton />
        <button className="small" onClick={() => void logout()}>Log out</button>
      </header>
      {error ? <div role="alert" className="toast" onClick={() => setError(null)}>{error} <small>(click to dismiss)</small></div> : null}
      <div className="stage">
        {view === "town" ? (
          <div className="town">
            <Suspense fallback={<p className="muted center">Building the town…</p>}><Town /></Suspense>
          </div>
        ) : view === "settings" ? <Settings /> : (
          <Console />
        )}
        <SidePanel />
      </div>
      <Ticker />
    </div>
  );
}

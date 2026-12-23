import { useCallback, useEffect, useRef, useState } from "react";
import { api, type TownAlert } from "../api";
import { useTown } from "../store";

const KEY = "rowjow.alerts.seen";
const savedSeen = (): string[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? "[]") as string[]; } catch { return []; } };

/** A bell with what needs the owner or went wrong. The number counts only what he hasn't looked at yet. */
export function Alerts({ onView }: { onView: (v: "projects" | "settings") => void }) {
  const select = useTown((s) => s.select);
  const [list, setList] = useState<TownAlert[] | null>(null);
  const [seen, setSeen] = useState<string[]>(savedSeen);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const load = useCallback(() => api.alerts().then((l) => { if (Array.isArray(l)) setList(l); }, () => undefined), []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 30_000);
    return () => clearInterval(timer);
  }, [load]);
  // While the list is open, what is in it counts as seen. Solved ones are forgotten, so the store stays small.
  useEffect(() => {
    if (!open || !list) return;
    const ids = list.map((a) => a.id);
    setSeen(ids);
    try { localStorage.setItem(KEY, JSON.stringify(ids)); } catch { /* private mode */ }
  }, [open, list]);
  useEffect(() => {
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("pointerdown", away);
    return () => window.removeEventListener("pointerdown", away);
  }, []);

  if (!list) return null;
  const fresh = list.filter((a) => !seen.includes(a.id)).length;
  const go = (a: TownAlert) => {
    setOpen(false);
    if (a.open.kind === "projects" || a.open.kind === "settings") onView(a.open.kind);
    else select(a.open);
  };
  return (
    <div className="alerts" ref={box} onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}>
      <button aria-label={fresh ? `Alerts, ${fresh} new` : "Alerts"} aria-expanded={open} title="Alerts" onClick={() => { setOpen(!open); void load(); }}>
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" shapeRendering="crispEdges" fill="currentColor"><path d="M6 0h2v1h2v1h1v6h1v2H2V8h1V2h1V1h2zM5 11h4v1H8v1H6v-1H5z" /></svg>
        {fresh ? <b className="badge">{fresh}</b> : null}
      </button>
      {open ? (
        <div className="alerts-list" aria-live="polite">
          {list.length ? (
            <ul>{list.map((a) => (
              <li key={a.id}><button className={a.level} onClick={() => go(a)}><strong>{a.title}</strong>{a.detail ? <small className="muted">{a.detail}</small> : null}</button></li>
            ))}</ul>
          ) : <p className="muted">Nothing needs you, and nothing is wrong.</p>}
        </div>
      ) : null}
    </div>
  );
}

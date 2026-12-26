import { useEffect, useRef, useState } from "react";
import { api, type SearchHit } from "../api";
import { useTown } from "../store";

const KIND: Record<SearchHit["kind"], string> = { task: "Tasks", report: "Reports", source: "Pages read", project: "Projects", idea: "Ideas", decision: "Townhall decisions", lesson: "Lessons", memory: "What agents remember", knowledge: "What the Town knows", comment: "Your comments", file: "Your files" };
const DAY = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });

/** One box over everything the Town wrote down. Results appear as you type; a click opens the thing itself. */
export function Search({ onProjects, onKnowledge }: { onProjects: () => void; onKnowledge: () => void }) {
  const select = useTown((s) => s.select);
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState<{ q: string; hits: SearchHit[]; failed: boolean } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const q = text.trim();

  useEffect(() => {
    if (q.length < 2) { setFound(null); return; }
    let live = true;
    const timer = setTimeout(() => {
      api.search(q).then((hits) => { if (live) setFound({ q, hits, failed: false }); }, () => { if (live) setFound({ q, hits: [], failed: true }); });
    }, 250);
    return () => { live = false; clearTimeout(timer); };
  }, [q]);
  useEffect(() => {
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("pointerdown", away);
    return () => window.removeEventListener("pointerdown", away);
  }, []);

  const go = (h: SearchHit) => {
    setOpen(false);
    if (h.open.kind === "projects") onProjects();
    else if (h.open.kind === "knowledge") onKnowledge();
    else select(h.open);
  };
  const kinds = found ? (Object.keys(KIND) as SearchHit["kind"][]).filter((k) => found.hits.some((h) => h.kind === k)) : [];
  return (
    <div className="search" role="search" ref={box} onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}>
      <input type="search" placeholder="Search the Town…" aria-label="Search the Town" maxLength={200} value={text} onFocus={() => setOpen(true)} onChange={(e) => { setText(e.target.value); setOpen(true); }} />
      {open && found ? (
        <div className="search-results" aria-live="polite">
          {found.failed ? <p className="error">The search didn't work. Is the Town running?</p> : null}
          {!found.failed && !found.hits.length ? <p className="muted">Nothing found for "{found.q}".</p> : null}
          {kinds.map((k) => (
            <section key={k}>
              <h3>{KIND[k]}</h3>
              <ul>
                {found.hits.filter((h) => h.kind === k).map((h) => (
                  <li key={h.id}>
                    <button onClick={() => go(h)}>
                      <strong>{h.title}</strong> <small className="muted">{[h.status.replace(/_/g, " "), DAY.format(new Date(h.at))].filter(Boolean).join(" · ")}</small>
                      {h.snippet && h.snippet !== h.title ? <small className="search-snippet">{h.snippet}</small> : null}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      ) : null}
    </div>
  );
}

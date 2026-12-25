import { useCallback, useEffect, useState } from "react";
import { api, type KnowledgeView, type KnownFact, type Project } from "../api";
import { useTown } from "../store";

const DAY = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });
const MAX = 400;
const isWeb = (url: string) => /^https?:\/\//i.test(url);

/** One note or fact, with a box to reword it. */
function Entry({ text, children, pill, onSave, buttons }: { text: string; children?: React.ReactNode; pill?: React.ReactNode; onSave: (text: string) => Promise<boolean>; buttons: React.ReactNode }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <li className="card">
      {draft === null ? <><strong>{text}</strong> {pill}</> : (
        <form onSubmit={(e) => { e.preventDefault(); void onSave(draft).then((ok) => { if (ok) setDraft(null); }); }}>
          <textarea aria-label="Corrected text" rows={3} maxLength={MAX} value={draft} autoFocus onChange={(e) => setDraft(e.target.value)} />
          <div className="row"><button type="submit" disabled={draft.trim().length < 3 || draft.trim() === text}>Save</button><button type="button" onClick={() => setDraft(null)}>Cancel</button></div>
        </form>
      )}
      {children}
      {draft === null ? <div className="row"><button className="small" aria-label={`Correct: ${text}`} onClick={() => setDraft(text)}>Correct</button>{buttons}</div> : null}
    </li>
  );
}

/** What the Town knows: the owner's notes, which agents work by, and facts the Auditor confirmed in a page. */
export function Knowledge() {
  const { departments, select, setError } = useTown();
  const [v, setV] = useState<KnowledgeView | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [text, setText] = useState("");
  const [where, setWhere] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api.knowledge().then(setV), []);
  const say = useCallback((e: unknown) => setError((e as Error).message.replace(/_/g, " ")), [setError]);
  useEffect(() => { load().catch(say); api.projects().then(setProjects, () => {}); }, [load, say]);

  const run = async (fn: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    try { await fn(); await load(); return true; } catch (e) { say(e); return false; } finally { setBusy(false); }
  };
  const act = (id: string, what: "confirm" | "remove" | "restore") => () => void run(() => api.knowledgeAction(id, what));
  const add = async () => {
    const [kind, id] = [where.slice(0, 1), where.slice(2)];
    if (await run(() => api.addNote({ text, departmentId: kind === "d" ? id : null, projectId: kind === "p" ? id : null }))) setText("");
  };
  const source = (f: KnownFact) => {
    const name = f.sourceTitle || f.sourceUrl;
    return isWeb(f.sourceUrl) ? <a href={f.sourceUrl} target="_blank" rel="noreferrer noopener">{name}</a> : <span>{name}</span>;
  };

  if (!v) return <main className="console settings knowledge"><p className="muted">Loading…</p></main>;
  const open = projects.filter((p) => ["proposed", "active", "paused"].includes(p.status));
  return (
    <main className="console settings knowledge">
      <section>
        <h2>Your notes</h2>
        <p className="muted">How you want things done. Every agent the note is for reads it with each step of its work.</p>
        <form onSubmit={(e) => { e.preventDefault(); void add(); }}>
          <textarea aria-label="New note" rows={2} maxLength={MAX} placeholder="For example: write prices in euros." value={text} onChange={(e) => setText(e.target.value)} />
          <div className="row">
            <select aria-label="Where it holds" value={where} onChange={(e) => setWhere(e.target.value)}>
              <option value="">The whole Town</option>
              <optgroup label="One department">{departments.map((d) => <option key={d.id} value={`d:${d.id}`}>{d.name}</option>)}</optgroup>
              {open.length ? <optgroup label="One project">{open.map((p) => <option key={p.id} value={`p:${p.id}`}>{p.name}</option>)}</optgroup> : null}
            </select>
            <button type="submit" disabled={busy || text.trim().length < 3}>Add note</button>
            <small className="muted">{v.notes.length} of {v.maxNotes}</small>
          </div>
        </form>
        {v.notes.length ? (
          <ul className="plain">{v.notes.map((n) => (
            <Entry key={n.id} text={n.text} onSave={(t) => run(() => api.editKnowledge(n.id, t))}
              pill={<span className="pill">{n.department ?? n.project ?? "The whole Town"}</span>}
              buttons={<button className="small" disabled={busy} aria-label={`Remove: ${n.text}`} onClick={act(n.id, "remove")}>Remove</button>} />
          ))}</ul>
        ) : <p className="muted">No notes yet.</p>}
      </section>
      <section>
        <h2>Checked facts</h2>
        <p className="muted">When the Auditor accepts a report, it keeps up to 3 findings it saw in the pages. New research and the Townhall start from them for 90 days, then they wait for your word.</p>
        {v.facts.length ? (
          <ul className="plain">{v.facts.map((f) => (
            <Entry key={f.id} text={f.text} onSave={(t) => run(() => api.editKnowledge(f.id, t))}
              pill={f.stale ? <span className="pill warn">May be out of date</span> : f.corrected ? <span className="pill info">Corrected by you</span> : null}
              buttons={<>
                {f.stale ? <button className="small ok" disabled={busy} aria-label={`Still true: ${f.text}`} onClick={act(f.id, "confirm")}>Still true</button> : null}
                <button className="small" disabled={busy} aria-label={`Remove: ${f.text}`} onClick={act(f.id, "remove")}>Remove</button>
              </>}>
              <p><small className="muted">Checked {DAY.format(new Date(f.checkedAt))} in {source(f)}, for <button className="link" onClick={() => select({ kind: "task", id: f.sourceTaskId })}>{f.sourceTask}</button></small></p>
            </Entry>
          ))}</ul>
        ) : <p className="muted">No facts yet. They come with the next accepted research report.</p>}
      </section>
      {v.removed.length ? (
        <section>
          <details>
            <summary>Removed <span className="muted">{v.removed.length}</span></summary>
            <ul className="plain">{v.removed.map((r) => (
              <li key={r.id} className="card">{r.text}
                <p><small className="muted">{r.why} {DAY.format(new Date(r.removedAt))}</small></p>
                <button className="small" disabled={busy} aria-label={`Bring back: ${r.text}`} onClick={act(r.id, "restore")}>Bring back</button>
              </li>
            ))}</ul>
          </details>
        </section>
      ) : null}
    </main>
  );
}

import { useCallback, useEffect, useState } from "react";
import { api, type Repeat } from "../api";
import { useTown } from "../store";

const DAY = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const day = (d: string) => DAY.format(new Date(`${d}T00:00:00Z`));
const EVERY: Array<[Repeat["every"], string]> = [["day", "Every day"], ["week", "Every week"], ["month", "Every month"]];
const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

/** Tasks that come back by themselves, for one department or (without an id) the whole Town. */
export function Repeats({ departmentId }: { departmentId?: string }) {
  const { departments, agents, tasks, select, setError } = useTown();
  const [list, setList] = useState<Repeat[] | null>(null);
  const [title, setTitle] = useState("");
  const [purpose, setPurpose] = useState("");
  const [every, setEvery] = useState<Repeat["every"]>("week");
  const [firstOn, setFirstOn] = useState(tomorrow);
  const [picked, setPicked] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api.repeats().then(setList), []);
  // A run that starts or ends shows up as a change in the tasks.
  const runs = (list ?? []).map((r) => tasks.find((t) => t.id === r.lastTaskId)?.status ?? "").join();
  const made = tasks.length;
  useEffect(() => { load().catch(() => setList([])); }, [load, runs, made]);

  const run = async (fn: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    try { await fn(); await load(); return true; } catch (e) { setError((e as Error).message.replace(/_/g, " ")); return false; } finally { setBusy(false); }
  };
  // Start on a department that has someone to do the work.
  const staffed = departments.find((d) => agents.some((a) => a.department_id === d.id && a.status === "active" && a.role === "specialist"));
  const dept = departmentId ?? (picked || staffed?.id || departments[0]?.id || "");
  const add = async () => {
    if (await run(() => api.addRepeat({ title: title.trim(), purpose: purpose.trim(), departmentId: dept, every, firstOn }))) { setTitle(""); setPurpose(""); }
  };
  const shown = (list ?? []).filter((r) => !departmentId || r.departmentId === departmentId);
  const name = (id: string) => departments.find((d) => d.id === id)?.name ?? "";

  return (
    <details className="group repeats" open={shown.length > 0 || undefined}>
      <summary><h3>Repeating tasks <span className="muted">{shown.length || ""}</span></h3></summary>
      {shown.length ? (
        <ul className="plain">{shown.map((r) => (
          <li key={r.id} className="card">
            <strong>{r.title}</strong> {r.active ? null : <span className="pill dim">Paused</span>}
            <p><small className="muted">
              {departmentId ? "" : `${name(r.departmentId)}, `}{r.project ? `project ${r.project}, ` : ""}every {r.every}{r.active ? `, next on ${day(r.nextOn)}` : ""}
              {r.lastTaskId ? <>. <button className="link" onClick={() => select({ kind: "task", id: r.lastTaskId! })}>Last run</button></> : null}
            </small></p>
            {r.waits ? <p className="muted">It is due, but waits: {r.waits}.</p> : null}
            <div className="row">
              <button className="small" disabled={busy} aria-label={`${r.active ? "Pause" : "Resume"}: ${r.title}`} onClick={() => void run(() => api.changeRepeat(r.id, { active: !r.active }))}>{r.active ? "Pause" : "Resume"}</button>
              <button className="small" disabled={busy} aria-label={`Remove: ${r.title}`} onClick={() => void run(() => api.removeRepeat(r.id))}>Remove</button>
            </div>
          </li>
        ))}</ul>
      ) : null}
      <form onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <input aria-label="Repeating task" placeholder="For example: check competitor prices" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
        <textarea aria-label="What exactly" placeholder="What exactly, if the title doesn't say it (optional)" rows={2} maxLength={4000} value={purpose} onChange={(e) => setPurpose(e.target.value)} />
        <div className="row">
          {departmentId ? null : (
            <select aria-label="Department for the repeating task" value={dept} onChange={(e) => setPicked(e.target.value)}>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          )}
          <select aria-label="How often" value={every} onChange={(e) => setEvery(e.target.value as Repeat["every"])}>
            {EVERY.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
          </select>
          <label>from <input type="date" aria-label="First on" required value={firstOn} onChange={(e) => setFirstOn(e.target.value)} /></label>
          <button type="submit" disabled={busy || title.trim().length < 3 || !dept}>Plan it</button>
        </div>
      </form>
      <p className="muted">Each run is a normal task that starts by itself and counts towards the model budget. The next one waits until the last one is finished.</p>
    </details>
  );
}

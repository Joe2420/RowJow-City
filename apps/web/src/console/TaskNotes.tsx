import { useCallback, useEffect, useState } from "react";
import { api, type TaskNotesView } from "../api";
import { useTown } from "../store";

const DAY = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const MAX_BYTES = 5_000_000;
const size = (n: number) => (n < 1000 ? `${n} B` : n < 1_000_000 ? `${Math.round(n / 1000)} KB` : `${(n / 1_000_000).toFixed(1)} MB`);

/** When the comments and files are read, in the owner's words. */
function whenRead(status: string): string {
  if (["proposed", "awaiting_approval", "ready", "assigned", "blocked"].includes(status)) return "The agent and the Auditor read these when they work on the task.";
  if (["in_progress", "review"].includes(status)) return "The Auditor reads these, and so does the agent if the work is sent back. An agent that is already writing won't see a new one.";
  return "This task is finished, so nobody reads a new comment by itself. Send the answer back to have it redone with your comments.";
}

function Remove({ what, onRemove }: { what: string; onRemove: () => void }) {
  const [sure, setSure] = useState(false);
  return sure
    ? <button className="small danger" onClick={onRemove} onBlur={() => setSure(false)}>Really remove?</button>
    : <button className="small" aria-label={`Remove this ${what}`} title={`Remove this ${what}`} onClick={() => setSure(true)}>×</button>;
}

/** The owner's comments and files on one task. */
export function TaskNotes({ taskId, status }: { taskId: string; status: string }) {
  const setError = useTown((s) => s.setError);
  const [notes, setNotes] = useState<TaskNotesView | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api.taskNotes(taskId).then(setNotes, () => undefined), [taskId]);
  useEffect(() => { void load(); }, [load]);
  if (!notes) return null;

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try { await fn(); } catch (e) { setError((e as Error).message.replace(/_/g, " ")); } finally { await load(); setBusy(false); }
  };
  const addFiles = (list: File[]) => run(async () => {
    for (const f of list) {
      if (f.size > MAX_BYTES) throw new Error(`"${f.name}" is too big: a file can be 5 MB at most.`);
      await api.addTaskFile(taskId, f);
    }
  });
  return (
    <section className="task-notes" aria-label="Your comments and files">
      <h3>Your comments and files</h3>
      <p className="muted">{whenRead(status)}</p>
      <ul>
        {notes.comments.map((c) => (
          <li key={c.id}>
            <span><span className="note-body">{c.body}</span> <small className="muted">{DAY.format(new Date(c.created_at))}</small></span>
            <Remove what="comment" onRemove={() => void run(() => api.removeTaskNote(taskId, "comments", c.id))} />
          </li>
        ))}
        {notes.files.map((f) => (
          <li key={f.id}>
            <span><a href={`/api/tasks/${taskId}/files/${f.id}`} download={f.name}>{f.name}</a> <small className="muted">{size(f.bytes)}{f.readable ? "" : " · agents can't read this one"}</small></span>
            <Remove what="file" onRemove={() => void run(() => api.removeTaskNote(taskId, "files", f.id))} />
          </li>
        ))}
      </ul>
      <form onSubmit={(e) => { e.preventDefault(); const body = text.trim(); if (body) void run(async () => { await api.addTaskComment(taskId, body); setText(""); }); }}>
        <textarea aria-label="New comment" rows={2} maxLength={2000} placeholder="Say what matters, or what to change…" value={text} onChange={(e) => setText(e.target.value)} />
        <div className="row">
          <button type="submit" disabled={busy || !text.trim()}>Add comment</button>
          <label className="file-pick">Add files <input type="file" multiple aria-label="Add files" disabled={busy} onChange={(e) => { const l = [...(e.target.files ?? [])]; e.target.value = ""; if (l.length) void addFiles(l); }} /></label>
        </div>
      </form>
    </section>
  );
}

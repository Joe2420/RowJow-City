import { useCallback, useEffect, useState } from "react";
import { api, type ChannelPlatform, type ChannelPost, type ChannelView } from "../api";
import { useTown } from "../store";

/**
 * The channel: which video goes out when, and the switches. The Town makes the videos, writes their words
 * and posts them by itself (joe, 26 Dec 2026); here the owner sees what is coming and can step in.
 */
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const NAME: Record<ChannelPlatform, string> = { tiktok: "TikTok", youtube: "YouTube Shorts" };
const when = (d: string, timeZone: string) => new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone }).format(new Date(d));
/** For a date field, in this PC's own time. */
const field = (d: string) => { const t = new Date(d); return new Date(t.getTime() - t.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };
const n = (v: number | string | null) => (v === null ? "" : Number(v).toLocaleString());

/** One line: what the owner has to do, or that nothing is needed. */
export function channelStatus(v: ChannelView): string {
  const s = v.settings;
  const next = v.posts.find((p) => p.mayGoOut && new Date(p.goesAt) > new Date());
  if (!v.connected) return "Next: put your Buffer key in .env as BUFFER_API_KEY and restart the Town. Until then nothing is posted.";
  if (!s.platforms.length) return "Posting is off: no platform is chosen below.";
  if (v.service?.error) return `Videos can't be posted: ${v.service.error}`;
  const missing = v.service ? s.platforms.filter((p) => !v.service!.accounts.some((a) => a.platform === p && a.ok)) : [];
  if (missing.length) return `Next: connect ${missing.map((p) => NAME[p]).join(" and ")} in Buffer, then press "Check the connection".`;
  if (next) return `Next video: "${next.title}", ${when(next.goesAt, s.timezone)}. Nothing for you to do.`;
  return s.autoMake ? "No video is planned yet. The Town makes one when this PC is free in the morning hours." : "No video is planned. Make one below, or let the Town make them by itself.";
}

export function deliveryText(p: ChannelPost, timezone: string): string[] {
  return p.deliveries.filter((d) => d.status !== "waiting" || d.error).map((d) => {
    const on = NAME[d.platform];
    if (d.status === "posted") return `Posted on ${on} ${when(d.postedAt ?? d.dueAt!, timezone)}`;
    if (d.status === "failed") return `Not posted on ${on}: ${d.error ?? "no reason given"}`;
    if (d.status === "scheduled") return d.error ?? `Ready at Buffer for ${on}`;
    if (d.status === "sending") return `Being handed to Buffer for ${on}`;
    return `${on} didn't work yet, the Town tries again: ${d.error}`;
  });
}

function PostCard({ p, timezone, busy, run }: { p: ChannelPost; timezone: string; busy: boolean; run: (f: () => Promise<unknown>) => Promise<boolean> }) {
  const [edit, setEdit] = useState<{ title: string; caption: string; tags: string; at: string } | null>(null);
  const [watch, setWatch] = useState(false);
  const out = p.deliveries.some((d) => d.status === "posted");
  const failed = p.deliveries.some((d) => d.status === "failed");
  const start = () => setEdit({ title: p.title, caption: p.caption, tags: p.hashtags.join(" "), at: field(p.goesAt) });
  const save = async () => {
    const e = edit!;
    if (await run(() => api.changePost(p.id, { title: e.title.trim(), caption: e.caption.trim(), hashtags: e.tags.split(/[\s,#]+/).filter(Boolean), ...(e.at !== field(p.goesAt) ? { goesAt: new Date(e.at).toISOString() } : {}) }))) setEdit(null);
  };
  return (
    <li className="card">
      <strong>{p.title}</strong> {out ? null : p.mayGoOut ? null : <span className="pill warn">Needs your OK</span>}
      <p><small className="muted">{out ? "" : `${when(p.goesAt, timezone)} · `}{p.voice === "koda" ? "Koda" : "Rex"} · {p.hashtags.map((t) => `#${t}`).join(" ")}</small></p>
      {edit ? (
        <form className="channel-edit" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <input aria-label="Title" required maxLength={100} value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} />
          <textarea aria-label="Text under the video" rows={2} maxLength={1000} value={edit.caption} onChange={(e) => setEdit({ ...edit, caption: e.target.value })} />
          <input aria-label="Hashtags" value={edit.tags} onChange={(e) => setEdit({ ...edit, tags: e.target.value })} />
          <label>Goes out <input type="datetime-local" aria-label="Goes out" required value={edit.at} onChange={(e) => setEdit({ ...edit, at: e.target.value })} /></label>
          <div className="row"><button className="small" disabled={busy}>Save</button><button type="button" className="small" onClick={() => setEdit(null)}>Close</button></div>
        </form>
      ) : <p>{p.caption}</p>}
      {p.lookFirst && !p.approved && !out ? <p>Please watch this one first: {p.lookFirst}.</p> : null}
      {deliveryText(p, timezone).map((t) => <p key={t} className="muted">{t}</p>)}
      {p.deliveries.filter((d) => d.url && /^https:\/\//.test(d.url)).map((d) => <p key={d.platform}><a href={d.url!} target="_blank" rel="noreferrer">Open on {NAME[d.platform]}</a></p>)}
      {p.results.length ? <p>{p.results.map((r) => `${n(r.views)} views${r.likes !== null ? `, ${n(r.likes)} likes` : ""}${r.comments !== null ? `, ${n(r.comments)} comments` : ""} on ${NAME[r.platform as ChannelPlatform] ?? r.platform}`).join("; ")}</p> : null}
      {watch ? <video controls autoPlay style={{ maxHeight: 420, maxWidth: "100%" }} src={`/api/tasks/${encodeURIComponent(p.taskId)}/media/${p.version}/video`} /> : null}
      <div className="row">
        <button className="small" aria-label={`${watch ? "Hide" : "Watch"}: ${p.title}`} onClick={() => setWatch(!watch)}>{watch ? "Hide video" : "Watch"}</button>
        {!out && !p.mayGoOut ? <button className="small primary" disabled={busy} aria-label={`Approve: ${p.title}`} onClick={() => void run(() => api.postAction(p.id, "approve"))}>Approve</button> : null}
        {failed ? <button className="small" disabled={busy} aria-label={`Try again: ${p.title}`} onClick={() => void run(() => api.postAction(p.id, "retry"))}>Try again</button> : null}
        {!out && !edit ? <button className="small" disabled={busy} aria-label={`Change: ${p.title}`} onClick={start}>Change</button> : null}
        {!out ? <button className="small" disabled={busy} aria-label={`Cancel: ${p.title}`} onClick={() => void run(() => api.postAction(p.id, "cancel"))}>Cancel</button> : null}
      </div>
    </li>
  );
}

export function Channel() {
  const [v, setV] = useState<ChannelView | null>(null);
  const [busy, setBusy] = useState(false);
  const [topic, setTopic] = useState("");
  const [note, setNote] = useState("");
  const setError = useTown((s) => s.setError);
  const select = useTown((s) => s.select);
  const load = useCallback(() => api.channel().then(setV, () => undefined), []);
  useEffect(() => { void load(); const t = setInterval(() => void load(), 30_000); return () => clearInterval(t); }, [load]);
  if (!v) return null;
  const s = v.settings;
  const run = async (f: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true); setNote("");
    try {
      const r = await f() as { warning?: string; notTakenBack?: number } | null;
      if (r?.warning) setNote(r.warning);
      else if (r?.notTakenBack) setNote("One or more videos could not be taken back from Buffer yet. The Town keeps trying; to be sure, delete them in Buffer.");
      await load();
      return true;
    } catch (e) { setError((e as Error).message.replace(/_/g, " ")); return false; } finally { setBusy(false); }
  };
  const planned = v.posts.filter((p) => !p.deliveries.some((d) => d.status === "posted"));
  const posted = v.posts.filter((p) => !planned.includes(p)).reverse();
  const flip = <T,>(list: T[], x: T) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);
  return (
    <div className="card" aria-label="Channel">
      <strong>Channel</strong>
      <p><strong>{channelStatus(v)}</strong></p>
      {note ? <p>{note}</p> : null}
      <label><input type="checkbox" checked={s.autoPublish} disabled={busy} onChange={(e) => void run(() => api.setChannel({ autoPublish: e.target.checked }))} /> Post by itself</label>
      <p className="muted">{s.autoPublish ? "Every video goes public on its date without asking you. The Town still asks first when a video looks risky." : "Only videos you approve go out."}</p>
      <label><input type="checkbox" checked={s.autoMake} disabled={busy} onChange={(e) => void run(() => api.setChannel({ autoMake: e.target.checked }))} /> Make new videos by itself</label>
      <p className="muted">When fewer than {s.keepReady} are ready, between {s.makeFrom}:00 and {s.makeTo}:00, and only while nothing else uses the graphics card.</p>
      <div className="row">
        <button className="small" disabled={busy || v.making || !v.canMake} title={v.canMake ? "" : "The studio is not set up on this PC"} onClick={() => void run(async () => { const r = await api.makeForChannel(); setTopic(""); select({ kind: "task", id: r.taskId }); return null; })}>{v.making ? "A video is being made" : "Make the next video now"}</button>
        {v.connected ? <button className="small" disabled={busy} onClick={() => void run(() => api.checkChannel())}>Check the connection</button> : null}
      </div>

      <h3>Coming up</h3>
      {planned.length ? <ul className="plain">{planned.map((p) => <PostCard key={p.id} p={p} timezone={s.timezone} busy={busy} run={run} />)}</ul> : <p className="muted">Nothing is planned.</p>}
      {v.ready.length ? (
        <details><summary>Finished videos that are not planned ({v.ready.length})</summary>
          <ul className="plain">{v.ready.map((r) => (
            <li key={r.taskId}>{r.title} <span className="row">{r.versions.map((x) => <button key={x.version} className="small" disabled={busy} aria-label={`Plan ${r.title}, ${x.voice}`} onClick={() => void run(() => api.addToChannel(r.taskId, x.version))}>Plan {x.voice === "koda" ? "Koda" : "Rex"}{r.pick === x.voice ? " (your pick)" : ""}</button>)}</span></li>
          ))}</ul>
        </details>
      ) : null}

      <h3>Next topics</h3>
      {v.topics.length ? <ul className="plain">{v.topics.map((t) => <li key={t.id}>{t.topic} {t.madeBy === "town" ? <small className="muted">(the Town's idea)</small> : null} <button className="small" disabled={busy} aria-label={`Remove: ${t.topic}`} onClick={() => void run(() => api.removeTopic(t.id))}>Remove</button></li>)}</ul> : <p className="muted">None waiting. The Town thinks of its own.</p>}
      <form className="row" onSubmit={(e) => { e.preventDefault(); void run(() => api.addTopic(topic.trim())).then((ok) => { if (ok) setTopic(""); }); }}>
        <input aria-label="New topic" placeholder="Your own topic goes first" minLength={3} maxLength={300} required value={topic} onChange={(e) => setTopic(e.target.value)} />
        <button className="small" disabled={busy}>Add</button>
      </form>

      <h3>Where and when</h3>
      <div className="row">{(Object.keys(NAME) as ChannelPlatform[]).map((p) => <label key={p}><input type="checkbox" checked={s.platforms.includes(p)} disabled={busy} onChange={() => void run(() => api.setChannel({ platforms: flip(s.platforms, p) }))} /> {NAME[p]}</label>)}</div>
      <div className="row">{DAYS.map((d, i) => <label key={d}><input type="checkbox" checked={s.days.includes(i + 1)} disabled={busy || (s.days.length === 1 && s.days[0] === i + 1)} onChange={() => void run(() => api.setChannel({ days: flip(s.days, i + 1) }))} /> {d}</label>)}</div>
      <label>at <input key={s.postTime} type="time" aria-label="Posting time" defaultValue={s.postTime} disabled={busy} onBlur={(e) => { if (e.target.value && e.target.value !== s.postTime) void run(() => api.setChannel({ postTime: e.target.value })); }} /> <small className="muted">{s.timezone}</small></label>

      {posted.length ? <details><summary>Posted ({posted.length})</summary><ul className="plain">{posted.map((p) => <PostCard key={p.id} p={p} timezone={s.timezone} busy={busy} run={run} />)}</ul></details> : null}
    </div>
  );
}

import { useEffect, useState } from "react";
import { api, type VideoLabView } from "../api";
import { useTown } from "../store";

/**
 * The Video Lab: what's trending in joe's topics and why, the video playbook
 * (rules kept, being tested, dropped), and joe's real numbers per posted video.
 * The Town never posts; joe types in what the apps show him.
 */
const STATUS: Record<string, string> = { keep: "Keep", testing: "Testing", dump: "Dropped" };

export function VideoLab() {
  const [v, setV] = useState<VideoLabView | null>(null);
  const [busy, setBusy] = useState(false);
  const [topics, setTopics] = useState("");
  const [entry, setEntry] = useState<Record<string, { platform: string; views: string; pct: string }>>({});
  const [note, setNote] = useState("");
  const setError = useTown((s) => s.setError);
  const load = () => api.videoLab().then((x) => { setV(x); setTopics(x.topics.join(", ")); }, () => setV(null));
  useEffect(() => { void load(); }, []);
  if (!v) return null;
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try { await fn(); await load(); } catch (e) { setError((e as Error).message.replace(/_/g, " ")); } finally { setBusy(false); }
  };
  return (
    <div className="card" aria-label="Video Lab">
      <strong>Video Lab</strong>
      <p className="muted">Finds what works in Shorts on your topics, tries it in our videos, and keeps only what your real numbers prove. Studies public stats only; nothing is downloaded or posted.</p>
      <div className="row">
        <input aria-label="Topics to study" value={topics} onChange={(e) => setTopics(e.target.value)} />
        <button className="small" disabled={busy} onClick={() => act(() => api.setVideoTopics(topics.split(",").map((t) => t.trim()).filter(Boolean)))}>Save topics</button>
        <button className="small" disabled={busy || !v.youtubeKey} title={v.youtubeKey ? "" : "Add YOUTUBE_API_KEY to .env first"} onClick={() => act(() => api.studyTrends())}>Study trends now</button>
      </div>
      {!v.youtubeKey ? <p className="muted">Add a free YOUTUBE_API_KEY to .env to study trends (it runs weekly by itself after that).</p> : null}
      {v.study ? <p className="muted">Last study {new Date(v.study.created_at).toLocaleDateString()}: {v.study.videos} shorts.</p> : null}
      {v.winners.length ? (
        <details><summary>Trending winners ({v.winners.length})</summary>
          <ul>{v.winners.map((w) => <li key={w.video_id}>{w.title} <small className="muted">({w.duration_s} s, {Math.round(Number(w.views_per_day)).toLocaleString()} views a day)</small></li>)}</ul>
        </details>
      ) : null}
      <h3>Video playbook</h3>
      <table>
        <thead><tr><th>Rule</th><th>Status</th><th className="num">Trend</th><th>Our results</th></tr></thead>
        <tbody>{v.rules.map((r) => (
          <tr key={r.key}><td>{r.label}</td><td><strong>{STATUS[r.status]}</strong></td><td className="num">{r.trend_lift ? `${Number(r.trend_lift).toFixed(1)}x` : ""}</td><td><small>{r.reason || r.score?.reason || ""}</small></td></tr>
        ))}</tbody>
      </table>
      <h3>Results of our videos</h3>
      <p className="muted">After posting, type in what each app shows: views and average percentage watched. The Lab updates the playbook straight away.</p>
      {v.videos.length ? (
        <ul>{v.videos.map((x) => {
          const k = `${x.task_id}|${x.version}`;
          const e = entry[k] ?? { platform: "youtube", views: "", pct: "" };
          const set = (p: Partial<typeof e>) => setEntry({ ...entry, [k]: { ...e, ...p } });
          return (
            <li key={k}>
              {x.title} v{x.version} <small className="muted">({Math.round(x.duration_ms / 1000)} s; rules: {x.rules.join(", ") || "none"})</small>
              {x.results.length ? <small> · {x.results.map((r) => `${r.platform}: ${Number(r.views).toLocaleString()} views${r.avg_view_pct !== null ? `, ${r.avg_view_pct}% watched` : ""}`).join("; ")}</small> : null}
              <div className="row">
                <select aria-label={`Platform for ${x.title}`} value={e.platform} onChange={(ev) => set({ platform: ev.target.value })}>
                  {["youtube", "tiktok", "instagram", "x"].map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
                <input className="small" aria-label={`Views for ${x.title}`} placeholder="views" value={e.views} onChange={(ev) => set({ views: ev.target.value })} />
                <input className="small" aria-label={`Watched % for ${x.title}`} placeholder="% watched" value={e.pct} onChange={(ev) => set({ pct: ev.target.value })} />
                <button className="small" disabled={busy || !e.views} onClick={() => act(async () => {
                  const out = await api.videoResult(x.task_id, x.version, { platform: e.platform, views: Number(e.views), avgViewPct: e.pct ? Number(e.pct) : null });
                  setNote(out.ruleChanges.length ? `Playbook changed: ${out.ruleChanges.join("; ")}` : "Saved. No rule has enough evidence to change yet.");
                  setEntry({ ...entry, [k]: { platform: e.platform, views: "", pct: "" } });
                })}>Save</button>
              </div>
            </li>
          );
        })}</ul>
      ) : <p className="muted">No finished videos yet.</p>}
      {note ? <p>{note}</p> : null}
    </div>
  );
}

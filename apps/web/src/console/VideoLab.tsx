import { useEffect, useState } from "react";
import { api, type VideoLabView } from "../api";
import { useTown } from "../store";

/**
 * The Video Lab: what's trending in joe's topics and why, the video playbook
 * (rules kept, being tested, dropped), and joe's real numbers per posted video.
 * The channel desk reads the views of what it posted; joe can add the part watched.
 */
const STATUS: Record<string, string> = { keep: "Proven: use it", testing: "Trying it out", dump: "Dropped: avoid" };
const NEED = 3;
type Rule = VideoLabView["rules"][number];

/** "In trending shorts": how much more often hits use this than flops. */
export function trendText(lift: string | null): string {
  if (lift === null) return "not studied yet";
  const n = Number(lift);
  if (n >= 1.2) return `hits use it ${n.toFixed(1)}x more than flops`;
  if (n <= 0.8) return `flops use it more (${n.toFixed(1)}x)`;
  return "no real difference";
}

/** "On our videos", in words: what the own results say so far. */
export function ownText(r: Rule): string {
  const s = r.score;
  if (r.status !== "testing" && r.reason) return r.reason;
  if (!s) return "no results yet";
  if (s.by === "views") return s.reason;
  if (s.withVideos < NEED || s.withoutVideos < NEED) {
    return `needs results from ${NEED} of our videos with it and ${NEED} without (has ${s.withVideos} and ${s.withoutVideos})`;
  }
  return s.withScore !== null && s.withoutScore !== null ? `${Math.round(s.withScore)}% watched with it, ${Math.round(s.withoutScore)}% without: not clear yet` : s.reason;
}

/** One line: the single most useful thing to do now. */
export function nextStep(v: VideoLabView): string {
  if (!v.youtubeKey) return "Next: add a free YOUTUBE_API_KEY to .env so the Lab can study trending shorts.";
  if (!v.study) return "Next: press \"Study trends now\" to see what works in trending shorts.";
  if (!v.videos.length) return "Next: make a video, from your own script above (free) or by the Producer.";
  if (!v.videos.some((x) => x.results.length)) return "Next: wait for the first posted videos. Their views come in by themselves once a day; for a video you post yourself, type them in below.";
  return "Nothing to do: views come in by themselves. An idea is proven or dropped after a week of views from at least 5 videos with it and 5 without. Typing in the % watched is optional and gets there with 3 and 3.";
}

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
      <p className="muted">Finds what works in Shorts on your topics, tries it in our videos, and keeps only what your real numbers prove. Studies public stats only; nothing is downloaded.</p>
      <div className="row">
        <input aria-label="Topics to study" value={topics} onChange={(e) => setTopics(e.target.value)} />
        <button className="small" disabled={busy} onClick={() => act(() => api.setVideoTopics(topics.split(",").map((t) => t.trim()).filter(Boolean)))}>Save topics</button>
        <button className="small" disabled={busy || !v.youtubeKey} title={v.youtubeKey ? "" : "Add YOUTUBE_API_KEY to .env first"} onClick={() => act(() => api.studyTrends())}>Study trends now</button>
      </div>
      {!v.youtubeKey ? <p className="muted">Add a free YOUTUBE_API_KEY to .env to study trends (it runs weekly by itself after that).</p> : null}
      <p><strong>{nextStep(v)}</strong></p>
      {v.study ? <p className="muted">Last study {new Date(v.study.created_at).toLocaleDateString()}: {v.study.videos} shorts.</p> : null}
      {v.winners.length ? (
        <details><summary>Trending winners ({v.winners.length})</summary>
          <ul>{v.winners.map((w, i) => <li key={`${w.video_id}-${i}`}>{w.title} <small className="muted">({w.duration_s} s, {Math.round(Number(w.views_per_day)).toLocaleString()} views a day)</small></li>)}</ul>
        </details>
      ) : null}
      <h3>Video playbook</h3>
      <p className="muted">Each idea is checked twice: first in trending shorts (what hits do more than flops), then on our own videos. Only our own numbers make an idea proven or dropped.</p>
      <table>
        <thead><tr><th>Idea</th><th>Where it stands</th><th>In trending shorts</th><th>On our videos</th></tr></thead>
        <tbody>{v.rules.map((r) => (
          <tr key={r.key}><td>{r.label}</td><td><strong>{STATUS[r.status]}</strong></td><td><small>{trendText(r.trend_lift)}</small></td><td><small>{ownText(r)}</small></td></tr>
        ))}</tbody>
      </table>
      {v.hosts ? <p><strong>Rex or Koda?</strong> <span>{v.hosts.said}</span>. <small className="muted">They keep taking turns either way.</small></p> : null}
      <h3>Results of our videos</h3>
      <p className="muted">Videos made with the playbook. Views of videos the Town posted come in once a day. You can add the average % watched, which the app shows and the Town can't read.</p>
      {v.videos.length ? (
        <ul>{v.videos.map((x) => {
          const k = `${x.task_id}|${x.version}`;
          const e = entry[k] ?? { platform: "youtube", views: "", pct: "" };
          const set = (p: Partial<typeof e>) => setEntry({ ...entry, [k]: { ...e, ...p } });
          return (
            <li key={k}>
              {x.title} v{x.version} <small className="muted">({Math.round(x.duration_ms / 1000)} s; ideas used: {x.rules.map((k) => v.rules.find((r) => r.key === k)?.label ?? k).join(", ") || "none"})</small>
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
      ) : <p className="muted">No videos made with the playbook yet.</p>}
      {note ? <p>{note}</p> : null}
    </div>
  );
}

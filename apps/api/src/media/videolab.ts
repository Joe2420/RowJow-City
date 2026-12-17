import type pg from "pg";
import { recordAudit } from "../audit.js";
import type { Db } from "../db.js";
import { withTransaction } from "../db.js";
import { readStop } from "../stop.js";

/**
 * The Video Lab (joe, 16 Dec 2026): find what's working, learn why, try it,
 * measure, keep what wins, drop what doesn't, repeat. The same loop as the
 * Trading Lab, with no model calls:
 *
 *   trend study   public stats of Shorts in joe's topics (YouTube Data API v3,
 *                 metadata only, nothing downloaded) -> winners vs flops
 *   rules         what winners do more often than flops (the trend lift)
 *   each video    follows the kept rules and tests one or two new ones
 *   results       joe's real numbers per platform decide keep / testing / dump
 */

type Q = Db | pg.PoolClient;

/** Which rules a short's title and length show (the same keys as media_rules). */
export function titleFeatures(title: string, durationS: number | null): string[] {
  const t = title.replace(/#\S+/g, " ").replace(/\s+/g, " ").trim();
  const f: string[] = [];
  if (durationS !== null) {
    f.push(durationS < 15 ? "len_under_15" : durationS <= 30 ? "len_15_30" : durationS <= 45 ? "len_30_45" : "len_45_60");
  }
  if (/\d/.test(t)) f.push("hook_number");
  if (/\?/.test(t)) f.push("hook_question");
  else if (/\b(stop|never|mistakes?|wrong|don'?t|avoid|worst)\b/i.test(t)) f.push("hook_warning");
  else if (/^(how|why|what)\b/i.test(t) || /\b(how to|why you|why most)\b/i.test(t)) f.push("hook_how");
  if (/\b(you|your|you're)\b/i.test(t)) f.push("hook_you");
  if (t.length < 40) f.push("title_short");
  return f;
}

/** ISO 8601 duration from YouTube ("PT45S", "PT1M2S") in seconds. */
export function isoSeconds(d: string): number | null {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(d);
  if (!m) return null;
  return Number(m[1] ?? 0) * 86400 + Number(m[2] ?? 0) * 3600 + Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0);
}

export interface TrendVideo {
  videoId: string; topic: string; title: string; channel: string; publishedAt: string;
  durationS: number; views: number; likes: number | null; comments: number | null; viewsPerDay: number;
}

const YT = "https://www.googleapis.com/youtube/v3";
/** Shorts are up to 3 minutes now, but the Town makes 15-60 s videos, so it studies those. */
export const MAX_SHORT_S = 75;

/**
 * Most-viewed short videos per topic from the last 30 days. Quota: one search
 * (100 units) and one details call (1 unit) per topic, far under the free 10,000 a day.
 */
export async function fetchTrends(apiKey: string, topics: string[], now = new Date(), fetchImpl: typeof fetch = fetch): Promise<TrendVideo[]> {
  const out = new Map<string, TrendVideo>();
  const after = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  for (const topic of topics) {
    const s = new URL(`${YT}/search`);
    for (const [k, v] of Object.entries({ part: "snippet", type: "video", videoDuration: "short", order: "viewCount", publishedAfter: after, maxResults: "50", q: topic, relevanceLanguage: "en" })) s.searchParams.set(k, v);
    s.searchParams.set("key", apiKey);
    const sr = await fetchImpl(s, { signal: AbortSignal.timeout(20_000) });
    if (!sr.ok) throw new Error(`YouTube search answered ${sr.status}`);
    const ids = ((await sr.json()) as { items?: Array<{ id?: { videoId?: string } }> }).items?.map((i) => i.id?.videoId).filter((x): x is string => !!x && /^[A-Za-z0-9_-]{6,20}$/.test(x)) ?? [];
    if (!ids.length) continue;
    const d = new URL(`${YT}/videos`);
    d.searchParams.set("part", "snippet,statistics,contentDetails");
    d.searchParams.set("id", ids.join(","));
    d.searchParams.set("key", apiKey);
    const dr = await fetchImpl(d, { signal: AbortSignal.timeout(20_000) });
    if (!dr.ok) throw new Error(`YouTube videos answered ${dr.status}`);
    const items = ((await dr.json()) as { items?: Array<Record<string, any>> }).items ?? [];
    for (const it of items) {
      const durationS = isoSeconds(String(it.contentDetails?.duration ?? ""));
      const views = Number(it.statistics?.viewCount ?? NaN);
      const publishedAt = String(it.snippet?.publishedAt ?? "");
      if (durationS === null || durationS > MAX_SHORT_S || !Number.isFinite(views) || Number.isNaN(Date.parse(publishedAt)) || out.has(it.id)) continue;
      const days = Math.max(1, (now.getTime() - Date.parse(publishedAt)) / 86_400_000);
      out.set(it.id, {
        videoId: String(it.id), topic, title: String(it.snippet?.title ?? "").slice(0, 300), channel: String(it.snippet?.channelTitle ?? "").slice(0, 120), publishedAt,
        durationS, views, likes: it.statistics?.likeCount !== undefined ? Number(it.statistics.likeCount) : null,
        comments: it.statistics?.commentCount !== undefined ? Number(it.statistics.commentCount) : null, viewsPerDay: Math.round((views / days) * 100) / 100,
      });
    }
  }
  return [...out.values()];
}

export interface Lift { winners: number; flops: number; lift: number }

/**
 * Winners are the top 20% by views per day, flops the bottom 40%. For each
 * rule: how much more often winners show it (with +1 smoothing so a rule seen
 * once never looks like a sure thing).
 */
export function liftsFrom(videos: TrendVideo[]): { groups: Map<string, "winner" | "middle" | "flop">; lifts: Record<string, Lift>; features: Map<string, string[]> } {
  const sorted = [...videos].sort((a, b) => b.viewsPerDay - a.viewsPerDay);
  const nWin = Math.max(1, Math.round(sorted.length * 0.2));
  const nFlop = Math.max(1, Math.round(sorted.length * 0.4));
  const groups = new Map<string, "winner" | "middle" | "flop">();
  sorted.forEach((v, i) => groups.set(v.videoId, i < nWin ? "winner" : i >= sorted.length - nFlop ? "flop" : "middle"));
  const features = new Map(videos.map((v) => [v.videoId, titleFeatures(v.title, v.durationS)]));
  const win = sorted.filter((v) => groups.get(v.videoId) === "winner");
  const flop = sorted.filter((v) => groups.get(v.videoId) === "flop");
  const keys = new Set([...features.values()].flat());
  const lifts: Record<string, Lift> = {};
  for (const k of keys) {
    const w = win.filter((v) => features.get(v.videoId)!.includes(k)).length;
    const f = flop.filter((v) => features.get(v.videoId)!.includes(k)).length;
    const lift = ((w + 1) / (win.length + 2)) / ((f + 1) / (flop.length + 2));
    lifts[k] = { winners: w, flops: f, lift: Math.round(lift * 1000) / 1000 };
  }
  return { groups, lifts, features };
}

export interface StudyResult { ran: boolean; reason?: string; studyId?: string; videos?: number; top?: Array<{ rule: string; lift: number }> }

/** One trend study: fetch, group, store, and refresh each rule's trend lift. Obeys the emergency stop and the Video and Media kill switch. */
export async function runTrendStudy(db: Db, cfg: { apiKey: string; stopFile: string; calledBy: string; fetchImpl?: typeof fetch; now?: Date }): Promise<StudyResult> {
  const stop = await readStop(db, cfg.stopFile);
  if (stop.globalStop || stop.stopFile) return { ran: false, reason: "emergency stop is on" };
  const killed = await db.query(
    `SELECT 1 FROM kill_switches k JOIN departments d ON k.scope_type = 'department' AND k.scope_id = d.id::text
      WHERE k.active AND d.name = 'Video and Media' LIMIT 1`,
  );
  if (killed.rowCount) return { ran: false, reason: "Video and Media kill switch is on" };
  const topics = (await db.query<{ topics: string[] }>("SELECT topics FROM media_lab_settings WHERE id")).rows[0]?.topics ?? [];
  const videos = await fetchTrends(cfg.apiKey, topics, cfg.now ?? new Date(), cfg.fetchImpl);
  if (videos.length < 10) return { ran: false, reason: `only ${videos.length} short videos found; nothing to learn from yet` };
  const { groups, lifts, features } = liftsFrom(videos);
  return withTransaction(db, async (tx) => {
    const s = await tx.query<{ id: string }>("INSERT INTO media_trend_studies (topics, videos, lifts, called_by) VALUES ($1, $2, $3, $4) RETURNING id",
      [topics, videos.length, JSON.stringify(lifts), cfg.calledBy]);
    const studyId = s.rows[0]!.id;
    for (const v of videos) {
      await tx.query(
        `INSERT INTO media_trend_videos (study_id, video_id, topic, title, channel, published_at, duration_s, views, likes, comments, views_per_day, group_name, features)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [studyId, v.videoId, v.topic, v.title, v.channel, v.publishedAt, v.durationS, v.views, v.likes, v.comments, v.viewsPerDay, groups.get(v.videoId), features.get(v.videoId)],
      );
    }
    for (const [key, l] of Object.entries(lifts)) await tx.query("UPDATE media_rules SET trend_lift = $2, updated_at = now() WHERE key = $1", [key, l.lift]);
    const top = Object.entries(lifts).sort((a, b) => b[1].lift - a[1].lift).slice(0, 5).map(([rule, l]) => ({ rule, lift: l.lift }));
    await recordAudit(tx, { actorType: cfg.calledBy.startsWith("owner:") ? "owner" : "system", actorId: cfg.calledBy.startsWith("owner:") ? cfg.calledBy.slice(6) : null, action: "media.trend_study", targetType: "department", targetId: null, outcome: "succeeded", args: { videos: videos.length, topics, top } });
    return { ran: true, studyId, videos: videos.length, top };
  });
}

export interface RuleRow { key: string; label: string; kind: string; exclusive: string | null; status: "keep" | "testing" | "dump"; trend_lift: string | null; reason: string }

export interface RuleScore { key: string; withVideos: number; withoutVideos: number; withScore: number | null; withoutScore: number | null; status: "keep" | "testing" | "dump"; reason: string }

/** How many own videos a rule needs, with and without it, before the Lab judges it. */
export const MIN_VIDEOS = 3;
/** Difference in average watch percentage (points) that counts. */
export const MIN_GAIN_PTS = 5;

/**
 * Judges each rule on joe's own results. The score of a video is its average
 * watch percentage (the number every platform's algorithm weighs most), taken
 * from the newest reading per platform and averaged over platforms.
 */
export async function scoreRules(q: Q): Promise<RuleScore[]> {
  const vids = (await q.query<{ task_id: string; version: number; score: string }>(
    `SELECT r.task_id, r.version, avg(r.avg_view_pct) AS score FROM (
       SELECT DISTINCT ON (task_id, version, platform) task_id, version, platform, avg_view_pct
         FROM media_results WHERE avg_view_pct IS NOT NULL ORDER BY task_id, version, platform, created_at DESC
     ) r GROUP BY r.task_id, r.version`,
  )).rows;
  const tags = (await q.query<{ task_id: string; version: number; rule_key: string }>("SELECT task_id, version, rule_key FROM media_render_rules")).rows;
  const rules = (await q.query<RuleRow>("SELECT key, label, kind, exclusive, status, trend_lift, reason FROM media_rules ORDER BY key")).rows;
  const has = new Set(tags.map((t) => `${t.task_id}|${t.version}|${t.rule_key}`));
  const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((s, x) => s + x, 0) / xs.length) * 10) / 10 : null);
  return rules.map((r) => {
    const w = vids.filter((v) => has.has(`${v.task_id}|${v.version}|${r.key}`)).map((v) => Number(v.score));
    const wo = vids.filter((v) => !has.has(`${v.task_id}|${v.version}|${r.key}`)).map((v) => Number(v.score));
    const ws = avg(w), wos = avg(wo);
    let status: RuleScore["status"] = "testing";
    let reason = `${w.length} of ${MIN_VIDEOS} videos with it, ${wo.length} of ${MIN_VIDEOS} without, have results`;
    if (w.length >= MIN_VIDEOS && wo.length >= MIN_VIDEOS && ws !== null && wos !== null) {
      const d = Math.round((ws - wos) * 10) / 10;
      if (d >= MIN_GAIN_PTS) { status = "keep"; reason = `watched ${d} points longer with it (${ws}% vs ${wos}%)`; }
      else if (d <= -MIN_GAIN_PTS) { status = "dump"; reason = `watched ${-d} points less with it (${ws}% vs ${wos}%)`; }
      else reason = `no clear difference yet (${ws}% vs ${wos}%)`;
    }
    return { key: r.key, withVideos: w.length, withoutVideos: wo.length, withScore: ws, withoutScore: wos, status, reason };
  });
}

/** Re-scores every rule and stores status changes, each in the audit log. Returns the changes in plain words. */
export async function updateRules(db: Db): Promise<string[]> {
  return withTransaction(db, async (tx) => {
    const now = (await tx.query<RuleRow>("SELECT key, label, kind, exclusive, status, trend_lift, reason FROM media_rules")).rows;
    const scores = await scoreRules(tx);
    const changes: string[] = [];
    for (const s of scores) {
      const r = now.find((x) => x.key === s.key)!;
      if (r.status === s.status && r.reason === s.reason) continue;
      await tx.query("UPDATE media_rules SET status = $2, reason = $3, updated_at = now() WHERE key = $1", [s.key, s.status, s.reason]);
      if (r.status !== s.status) changes.push(`${r.label}: ${r.status} -> ${s.status} (${s.reason})`);
    }
    if (changes.length) await recordAudit(tx, { actorType: "system", action: "media.rules_update", targetType: "department", targetId: null, outcome: "succeeded", args: { changes } });
    return changes;
  });
}

export interface RulePick { follow: RuleRow[]; test: RuleRow[] }

/**
 * What the next video does: every kept rule, plus up to two rules under test,
 * the ones winners use most first, the least-tested first on a tie. Rules in
 * the same group (one length, one hook style) never go together. Dumped rules
 * are left out, and remembered as dumped.
 */
export async function pickRules(q: Q, maxTests = 2): Promise<RulePick> {
  // Editing rules are the Town's job, not the script's: every footage edit applies them, and the
  // results judge them through the tags on each render. The Producer only gets script rules.
  const rules = (await q.query<RuleRow>("SELECT key, label, kind, exclusive, status, trend_lift, reason FROM media_rules")).rows
    .filter((r) => r.kind !== "edit");
  const tested = new Map((await q.query<{ rule_key: string; n: string }>("SELECT rule_key, count(*) AS n FROM media_render_rules GROUP BY rule_key")).rows.map((r) => [r.rule_key, Number(r.n)]));
  const taken = new Set<string>();
  const follow: RuleRow[] = [];
  for (const r of rules.filter((x) => x.status === "keep").sort((a, b) => Number(b.trend_lift ?? 0) - Number(a.trend_lift ?? 0))) {
    if (r.exclusive && taken.has(r.exclusive)) continue;
    if (r.exclusive) taken.add(r.exclusive);
    follow.push(r);
  }
  const test: RuleRow[] = [];
  const candidates = rules.filter((x) => x.status === "testing")
    .sort((a, b) => Number(b.trend_lift ?? 1) - Number(a.trend_lift ?? 1) || (tested.get(a.key) ?? 0) - (tested.get(b.key) ?? 0) || a.key.localeCompare(b.key));
  for (const r of candidates) {
    if (test.length >= maxTests) break;
    if (r.exclusive && taken.has(r.exclusive)) continue;
    if (r.exclusive) taken.add(r.exclusive);
    test.push(r);
  }
  return { follow, test };
}

/** The rules as the Producer reads them. */
export function rulesText(p: RulePick): string {
  const line = (r: RuleRow) => `- ${r.label}${r.trend_lift ? ` (winners use this ${Number(r.trend_lift).toFixed(1)}x as often as flops)` : ""}`;
  return [
    "Video playbook (from the Video Lab):",
    p.follow.length ? "Follow these, they won on our own videos:" : "Nothing has won on our own videos yet.",
    ...p.follow.map(line),
    p.test.length ? "Test these in this video, so we learn whether they work for us:" : "",
    ...p.test.map(line),
  ].filter(Boolean).join("\n");
}

/** Editing rules the footage edit applies (media/edit.ts); a render is tagged with them only when it really used footage. */
export const EDITS_SUPPORTED = new Set<string>(["edit_fast_cuts", "edit_zoom_punch", "edit_big_captions"]);

/**
 * Tags a finished render with the rules it really has: length and hook rules
 * read from the video itself (its length and its first scene's hook), editing
 * rules that the renderer applied. "follow" for kept rules, "test" for the rest.
 * Results then judge what the video did, not what it was asked to do.
 */
export async function tagRender(q: Q, taskId: string, version: number, hook: string, durationMs: number, edits: string[] = []): Promise<string[]> {
  const keys = [...new Set([...titleFeatures(hook, Math.round(durationMs / 1000)), ...edits.filter((e) => EDITS_SUPPORTED.has(e))])];
  const status = new Map((await q.query<{ key: string; status: string }>("SELECT key, status FROM media_rules WHERE key = ANY($1)", [keys])).rows.map((r) => [r.key, r.status]));
  for (const k of keys) {
    if (!status.has(k)) continue;
    await q.query("INSERT INTO media_render_rules (task_id, version, rule_key, role) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING", [taskId, version, k, status.get(k) === "keep" ? "follow" : "test"]);
  }
  return keys.filter((k) => status.has(k));
}

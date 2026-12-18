import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * Real moving footage for each scene (joe, 16 Dec 2026: "free stock clips
 * first", "real quality"). Pexels videos are free to use, also commercially,
 * with no credit required (Pexels License); the Town still keeps who made each
 * clip and where it came from. Only portrait clips at least 1080 wide are
 * used, so nothing gets blown up and blurry.
 *
 * The Town API downloads clips on joe's PC into videos/footage (a cache) and
 * copies them into the render job. The renderer itself never has network.
 */

export interface Clip { id: string; url: string; file: string; width: number; height: number; durationS: number; author: string; page: string; source: "pexels" | "pixabay"; query?: string; match?: number }
export interface Footage { scenes: Clip[][]; credits: Array<{ id: string; author: string; page: string; source: string; licence: string }> }

export const LICENCES = {
  pexels: "Pexels License: free to use, commercial use allowed, no attribution required (https://www.pexels.com/license/).",
  pixabay: "Pixabay Content License: free to use, commercial use allowed, no attribution required (https://pixabay.com/service/license-summary/).",
} as const;
/** For the hand-in report, which may mix both sources. */
export const FOOTAGE_LICENCE = "Stock clips from Pixabay (Pixabay Content License) and/or Pexels (Pexels License): free to use, commercial use allowed, no attribution required.";
const PEXELS = "https://api.pexels.com/videos/search";
const MAX_BYTES = 60 * 1024 * 1024;
const MIN_W = 1080;

/** A short stock-search query from what the scene should show. */
export function footageQuery(s: { footage?: string; visual?: string; heading: string }): string {
  const src = (s.footage || s.visual || s.heading).toLowerCase();
  const words = src.replace(/https?:\/\/\S+/g, " ").replace(/[^a-z0-9 ]+/g, " ").split(/\s+/)
    .filter((w) => w.length > 2 && !STOP.has(w));
  return [...new Set(words)].slice(0, s.footage ? 6 : 4).join(" ") || "city night";
}
/**
 * Abstract words people say in trading and money shorts, turned into things a camera can film.
 * Stock sites are searched for what is visible, so "risk one percent" becomes "dice".
 */
export const VISUALS: Record<string, string> = {
  account: "trading screen", accounts: "trading screen", trader: "trader screens", traders: "trader screens", trade: "stock trading", trades: "stock trading", trading: "stock trading",
  lose: "stressed man", loses: "stressed man", losing: "stressed man", loss: "stressed man", losses: "stressed man", lost: "frustrated man", blow: "explosion", blowing: "explosion",
  win: "celebration", wins: "celebration", winning: "celebration", profit: "money", profits: "money", money: "money cash", cash: "money cash", rich: "luxury", wealth: "luxury",
  risk: "dice", risks: "dice", gamble: "casino", gambling: "casino", percent: "calculator", rule: "checklist", rules: "checklist", plan: "notebook planning", discipline: "focus",
  stop: "stop sign", never: "stop sign", always: "clock", wait: "clock waiting", patience: "clock waiting", tomorrow: "sunrise", today: "morning city", week: "calendar", month: "calendar", year: "calendar",
  chart: "stock chart", charts: "stock chart", market: "stock market", markets: "stock market", crypto: "bitcoin", bitcoin: "bitcoin", stocks: "stock market", price: "stock chart",
  fear: "fear", greed: "greed money", emotion: "stressed man", emotions: "stressed man", calm: "calm lake", focus: "focus", mistake: "frustrated man", mistakes: "frustrated man",
  breakout: "rocket launch", crash: "falling", drop: "falling", pump: "rocket launch", bull: "bull", bear: "bear", entry: "door", exit: "door exit", target: "target", goal: "target",
};
const LOW = new Set(["calendar", "clock", "morning city", "clock waiting"]);
const ABSTRACT = new Set(["most", "only", "every", "single", "more", "less", "here", "there", "what", "when", "then", "than", "your", "you", "them", "they", "will", "just", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "row", "still", "leave", "follow", "need", "make", "makes", "take", "takes", "like", "know", "want", "get", "gets", "keep", "start", "thing", "things", "really", "about", "because", "before", "after", "being", "been", "does", "dont", "cant", "wont", "isnt", "lets", "also", "even", "much", "many", "some", "same", "other", "should", "would", "could", "all", "bad", "good", "big", "small", "new", "old", "way", "time", "times", "lot", "day", "now", "how", "why", "who", "can", "not", "our", "out", "off", "too", "within", "without", "here", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety", "hundred", "thousand", "first", "last", "next"]);

/**
 * Search words for one part of a scene, in the order they help: the owner's own footage words for that
 * part first, then filmable things from the narration (VISUALS), then concrete nouns from it.
 */
export function shotQueries(s: { footage?: string; visual?: string; heading: string; narration?: string }, parts: number): string[] {
  let own = (s.footage ?? "").split(/[,;|]/).map((x) => footageQuery({ footage: x, heading: "" })).filter((q) => q && q !== "city night");
  if (!own.length && s.visual) own = [footageQuery({ visual: s.visual, heading: "" })].filter((q) => q !== "city night");
  const said = (s.narration ?? s.heading).replace(/\*/g, "").split(/\s+/);
  const out: string[] = [];
  for (let k = 0; k < parts; k++) {
    if (own[k]) { out.push(own[k]!); continue; }
    const piece = said.slice(Math.floor((k / parts) * said.length), Math.ceil(((k + 1) / parts) * said.length)).join(" ").toLowerCase().replace(/[^a-z0-9 ]+/g, " ");
    const words = piece.split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w) && !ABSTRACT.has(w));
    const look = (w: string) => VISUALS[w] ?? VISUALS[w.replace(/(es|s)$/, "")];
    // Time words ("week", "today") only when nothing else filmable is said.
    const seen = words.map(look).filter((v): v is string => !!v).sort((a, b) => Number(LOW.has(a)) - Number(LOW.has(b)));
    // A filmable thing said now beats the scene's own footage words, which beat the bare words said.
    const q = seen[0] ?? own[0] ?? words.filter((w) => !look(w)).slice(0, 2).join(" ");
    out.push(q || footageQuery(s));
  }
  return out;
}

/** How well a clip's tags fit the search words (0 to 1). Words match on their first 4 letters, so "trader" fits "trading". */
export function tagMatch(query: string, tags: string): number {
  const stem = (w: string) => w.slice(0, 4);
  const q = [...new Set(query.toLowerCase().split(/\s+/).filter((w) => w.length > 2).map(stem))];
  if (!q.length) return 0;
  const t = new Set(tags.toLowerCase().split(/[\s,]+/).filter(Boolean).map(stem));
  return q.filter((w) => t.has(w)).length / q.length;
}

/** Shorter fallbacks for a search with no good match: all words, then the first two, then the first. */
export function widerQueries(q: string): string[] {
  const w = q.split(/\s+/).filter(Boolean);
  return [...new Set([w.join(" "), w.slice(0, 2).join(" "), w[0] ?? ""])].filter(Boolean);
}

const STOP = new Set(["the", "and", "with", "for", "that", "this", "from", "into", "onto", "over", "under", "its", "their", "his", "her", "are", "was", "were", "has", "have", "very", "some", "light", "lighting", "mood", "scene", "shot", "glowing", "soft", "dark", "bright", "background", "close", "view", "blue", "warm", "cool"]);

/** Picks the best portrait file of a Pexels video: at least 1080 wide, the smallest that is, to keep downloads light. */
export function bestFile(files: Array<{ link?: string; width?: number; height?: number; file_type?: string }>): { link: string; width: number; height: number } | null {
  const ok = files.filter((f) => f.link && f.file_type === "video/mp4" && (f.width ?? 0) >= MIN_W && (f.height ?? 0) > (f.width ?? 0) && /^https:\/\/[a-z0-9.-]*pexels\.com\//.test(f.link))
    .sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
  const f = ok[0];
  return f ? { link: f.link!, width: f.width!, height: f.height! } : null;
}

export interface FootageSource {
  readonly enabled: boolean;
  /** Up to `n` clips for a query, downloaded into the cache, best match first. With minMatch, clips whose tags fit less are left out. */
  find(query: string, n: number, avoid: Set<string>, opts?: { minMatch?: number }): Promise<Clip[]>;
}

export class PexelsFootage implements FootageSource {
  readonly enabled = true;
  constructor(private readonly apiKey: string, private readonly cacheDir: string, private readonly fetchImpl: typeof fetch = fetch) {}
  async find(query: string, n: number, avoid: Set<string>): Promise<Clip[]> {
    const u = new URL(PEXELS);
    u.searchParams.set("query", query);
    u.searchParams.set("orientation", "portrait");
    u.searchParams.set("size", "medium");
    u.searchParams.set("per_page", "15");
    const r = await this.fetchImpl(u, { headers: { authorization: this.apiKey }, signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new Error(`Pexels answered ${r.status}`);
    const body = (await r.json()) as { videos?: Array<{ id: number; url?: string; duration?: number; user?: { name?: string }; video_files?: Array<{ link?: string; width?: number; height?: number; file_type?: string }> }> };
    mkdirSync(this.cacheDir, { recursive: true });
    const out: Clip[] = [];
    for (const v of body.videos ?? []) {
      if (out.length >= n) break;
      const id = `pexels_${v.id}`;
      if (avoid.has(id) || !(v.duration && v.duration >= 3)) continue;
      const f = bestFile(v.video_files ?? []);
      if (!f) continue;
      const file = path.join(this.cacheDir, `${id}.mp4`);
      if (!existsSync(file)) {
        const d = await this.fetchImpl(new URL(f.link), { signal: AbortSignal.timeout(120_000) });
        const len = Number(d.headers.get("content-length") ?? 0);
        if (!d.ok || len > MAX_BYTES) continue;
        const buf = Buffer.from(await d.arrayBuffer());
        if (buf.length > MAX_BYTES || buf.length < 10_000) continue;
        writeFileSync(file, buf);
      }
      out.push({ id, url: f.link, file, width: f.width, height: f.height, durationS: v.duration, author: (v.user?.name ?? "").slice(0, 80), page: String(v.url ?? "").slice(0, 200), source: "pexels" });
    }
    return out;
  }
}

/**
 * Pixabay videos (joe, 17 Dec 2026: Pexels paused new API keys). Free key at
 * pixabay.com/api/docs after signing up. The video search has no orientation
 * filter, so the Town asks for originals at least 1080x1920 and then takes
 * the smallest rendition that still fills a 1080x1920 frame without blowing
 * up: a portrait 1080x1920 or a 4K landscape (cropped). Searches are cached
 * for 24 hours, as Pixabay asks.
 */
const PIXABAY = "https://pixabay.com/api/videos/";
type PixabayFile = { url?: string; width?: number; height?: number; size?: number };
export function pixabayFile(videos: Record<string, PixabayFile | undefined>): { link: string; width: number; height: number } | null {
  const ok = Object.values(videos).filter((f): f is PixabayFile => !!f && !!f.url && (f.width ?? 0) >= MIN_W && (f.height ?? 0) >= 1920
      && /^https:\/\/cdn\.pixabay\.com\//.test(f.url) && (f.size ?? 0) <= MAX_BYTES)
    .sort((a, b) => (a.width ?? 0) * (a.height ?? 0) - (b.width ?? 0) * (b.height ?? 0));
  const f = ok[0];
  return f ? { link: f.url!, width: f.width!, height: f.height! } : null;
}

export class PixabayFootage implements FootageSource {
  readonly enabled = true;
  constructor(private readonly apiKey: string, private readonly cacheDir: string, private readonly fetchImpl: typeof fetch = fetch, private readonly now: () => number = Date.now) {}
  private async search(query: string): Promise<Array<{ id: number; pageURL?: string; duration?: number; user?: string; tags?: string; videos?: Record<string, PixabayFile> }>> {
    mkdirSync(this.cacheDir, { recursive: true });
    const cache = path.join(this.cacheDir, `search_pixabay_${createHash("sha256").update(query).digest("hex").slice(0, 16)}.json`);
    try {
      const c = JSON.parse(readFileSync(cache, "utf8")) as { at: number; hits: [] };
      if (this.now() - c.at < 24 * 3_600_000) return c.hits;
    } catch { /* not cached */ }
    const u = new URL(PIXABAY);
    u.searchParams.set("key", this.apiKey);
    u.searchParams.set("q", query.slice(0, 100));
    u.searchParams.set("video_type", "film");
    u.searchParams.set("min_width", String(MIN_W));
    u.searchParams.set("min_height", "1920");
    u.searchParams.set("safesearch", "true");
    u.searchParams.set("per_page", "20");
    const r = await this.fetchImpl(u, { signal: AbortSignal.timeout(20_000) });
    // Never echo the URL: it carries the key.
    if (!r.ok) throw new Error(`Pixabay answered ${r.status}`);
    const hits = ((await r.json()) as { hits?: [] }).hits ?? [];
    writeFileSync(cache, JSON.stringify({ at: this.now(), hits }));
    return hits;
  }
  async find(query: string, n: number, avoid: Set<string>, opts: { minMatch?: number } = {}): Promise<Clip[]> {
    const out: Clip[] = [];
    // Best tag match first (Pixabay's own order breaks ties), so the clip shows what the words say.
    const hits = (await this.search(query)).map((v, i) => ({ v, i, m: tagMatch(query, v.tags ?? "") }))
      .filter((h) => h.m >= (opts.minMatch ?? 0)).sort((a, b) => b.m - a.m || a.i - b.i);
    for (const { v, m } of hits) {
      if (out.length >= n) break;
      const id = `pixabay_${v.id}`;
      if (avoid.has(id) || !(v.duration && v.duration >= 3)) continue;
      const f = pixabayFile(v.videos ?? {});
      if (!f) continue;
      const file = path.join(this.cacheDir, `${id}.mp4`);
      if (!existsSync(file)) {
        const d = await this.fetchImpl(new URL(f.link), { signal: AbortSignal.timeout(120_000) });
        const len = Number(d.headers.get("content-length") ?? 0);
        if (!d.ok || len > MAX_BYTES) continue;
        const buf = Buffer.from(await d.arrayBuffer());
        if (buf.length > MAX_BYTES || buf.length < 10_000) continue;
        writeFileSync(file, buf);
      }
      out.push({ id, url: f.link, file, width: f.width, height: f.height, durationS: v.duration, author: String(v.user ?? "").slice(0, 80), page: String(v.pageURL ?? "").slice(0, 200), source: "pixabay", query, match: m });
    }
    return out;
  }
}

export const noFootage: FootageSource = { enabled: false, find: async () => [] };

/**
 * Finds one clip for each part of a scene (perScene parts, in the order they are spoken), searched from
 * the words said in that part, and copies them into the job as clip_<scene>_<k>.mp4 with footage.json.
 * Each part tries its own words, then shorter versions, wanting a tag match first, then the scene's
 * own footage words, and only then anything. Returns null when a scene has no clip at all, so the
 * video falls back to the picture style rather than going out half-finished.
 */
export async function stageFootage(jobDir: string, source: FootageSource, scenes: Array<{ footage?: string; visual?: string; heading: string; narration?: string }>, perScene = 3): Promise<Footage | null> {
  if (!source.enabled) return null;
  const used = new Set<string>();
  const all: Clip[][] = [];
  for (const s of scenes) {
    const clips: Clip[] = [];
    for (const q of shotQueries(s, perScene)) {
      let got: Clip | undefined;
      const tries = [...widerQueries(q).map((x) => ({ q: x, min: 0.5 })), { q: footageQuery(s), min: 0.34 }, { q, min: 0 }, { q: footageQuery(s), min: 0 }];
      for (const t of tries) {
        got = (await source.find(t.q, 1, used, { minMatch: t.min }))[0];
        if (got) break;
      }
      if (got) { used.add(got.id); clips.push(got); }
    }
    if (!clips.length) {
      const any = await source.find(footageQuery({ heading: s.heading }), perScene, used);
      if (!any.length) return null;
      any.forEach((c) => used.add(c.id));
      clips.push(...any);
    }
    all.push(clips);
  }
  all.forEach((clips, i) => clips.forEach((c, k) => {
    if (statSync(c.file).size > 0) copyFileSync(c.file, path.join(jobDir, `clip_${i + 1}_${k + 1}.mp4`));
  }));
  const footage: Footage = {
    scenes: all,
    credits: all.flat().map((c) => ({ id: c.id, author: c.author, page: c.page, source: c.source, licence: LICENCES[c.source] })),
  };
  writeFileSync(path.join(jobDir, "footage.json"), JSON.stringify({ scenes: all.map((cl) => cl.map((c) => ({ id: c.id, durationS: c.durationS, query: c.query ?? null, match: c.match ?? null }))) }));
  writeFileSync(path.join(jobDir, "credits.json"), JSON.stringify(footage.credits, null, 1));
  return footage;
}

import { copyFileSync, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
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

export interface Clip { id: string; url: string; file: string; width: number; height: number; durationS: number; author: string; page: string; source: "pexels" }
export interface Footage { scenes: Clip[][]; credits: Array<{ id: string; author: string; page: string; source: string; licence: string }> }

export const FOOTAGE_LICENCE = "Pexels License: free to use, commercial use allowed, no attribution required (https://www.pexels.com/license/).";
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
  /** Up to `n` clips for a query, downloaded into the cache. */
  find(query: string, n: number, avoid: Set<string>): Promise<Clip[]>;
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

export const noFootage: FootageSource = { enabled: false, find: async () => [] };

/**
 * Finds 2 to 3 different clips per scene and copies them into the job as
 * clip_<scene>_<k>.mp4, with footage.json describing them. Returns null when
 * any scene has no clip, so the video falls back to the picture style rather
 * than going out half-finished.
 */
export async function stageFootage(jobDir: string, source: FootageSource, scenes: Array<{ footage?: string; visual?: string; heading: string }>, perScene = 3): Promise<Footage | null> {
  if (!source.enabled) return null;
  const used = new Set<string>();
  const all: Clip[][] = [];
  for (const s of scenes) {
    let clips = await source.find(footageQuery(s), perScene, used);
    if (!clips.length) clips = await source.find(footageQuery({ heading: s.heading }), perScene, used);
    if (!clips.length) return null;
    clips.forEach((c) => used.add(c.id));
    all.push(clips);
  }
  all.forEach((clips, i) => clips.forEach((c, k) => {
    if (statSync(c.file).size > 0) copyFileSync(c.file, path.join(jobDir, `clip_${i + 1}_${k + 1}.mp4`));
  }));
  const footage: Footage = {
    scenes: all,
    credits: all.flat().map((c) => ({ id: c.id, author: c.author, page: c.page, source: c.source, licence: FOOTAGE_LICENCE })),
  };
  writeFileSync(path.join(jobDir, "footage.json"), JSON.stringify({ scenes: all.map((cl) => cl.map((c) => ({ id: c.id, durationS: c.durationS }))) }));
  writeFileSync(path.join(jobDir, "credits.json"), JSON.stringify(footage.credits, null, 1));
  return footage;
}

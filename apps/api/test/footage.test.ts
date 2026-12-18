import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EDIT, EDIT_RULES, parseQualityLog, planShots, qualityGate, writeEditJob, type Shot } from "../src/media/edit.js";
import { bestFile, footageQuery, PexelsFootage, PixabayFootage, pixabayFile, shotQueries, stageFootage, tagMatch, widerQueries, type Clip, type FootageSource } from "../src/media/footage.js";
import type { Renderer, Scene } from "../src/media/render.js";
import { silentWav, type Voice } from "../src/media/voice.js";
import { setupResearchDepartment, type StaffResult } from "../src/setup-research.js";
import { townClient } from "../../worker/src/town.js";
import { login, setup, type TestCtx } from "./helpers.js";

/**
 * Video part 2 (joe, 16 Dec 2026: "real quality", "edits need to be crazy"):
 * real stock footage, fast beat-cut edits, a quality gate, and a voice-only
 * copy for trending sounds. Pexels is faked here (the cloud can't reach it);
 * FFmpeg runs for real when it is installed.
 */

const QUALITY_LOG = `[Parsed_blackdetect_0 @ 0x1] black_start:0 black_end:0.5 black_duration:0.5
[Parsed_freezedetect_1 @ 0x2] lavfi.freezedetect.freeze_duration: 1.3
[Parsed_ebur128_0 @ 0x3] Summary:

  Integrated loudness:
    I:         -14.2 LUFS
    Threshold: -24.3 LUFS

  True peak:
    Peak:       -1.6 dBFS`;

describe("shot planning", () => {
  const clips = [[{ durationS: 8 }, { durationS: 8 }], [{ durationS: 5 }], [{ durationS: 8 }, { durationS: 8 }, { durationS: 8 }]];
  const scenes = [3200, 5100, 4300];

  it("cuts fast, first cut inside 1.5 s, covers every scene exactly", () => {
    const shots = planShots(scenes, clips);
    expect(shots[1]!.startMs).toBeLessThanOrEqual(EDIT.firstCutMs);
    // Only a scene's last shot may run a little long, so no sliver of a shot is left over.
    shots.forEach((s, i) => expect(s.durMs).toBeLessThanOrEqual(shots[i + 1]?.scene === s.scene ? EDIT.maxShotMs : EDIT.maxShotMs + EDIT.minShotMs * 0.6));
    for (const s of shots) expect(s.durMs).toBeGreaterThan(EDIT.minShotMs * 0.6);
    scenes.forEach((ms, i) => expect(shots.filter((s) => s.scene === i + 1).reduce((n, s) => n + s.durMs, 0)).toBe(ms));
    // Shots follow each other with no gap.
    shots.forEach((s, i) => { if (i) expect(s.startMs).toBe(shots[i - 1]!.startMs + shots[i - 1]!.durMs); });
  });

  it("punches in on every other shot, rotates clips, and never reads past a clip's end", () => {
    const shots = planShots(scenes, clips);
    expect(shots.map((s) => s.zoom)).toEqual(shots.map((_, i) => (i % 2 ? EDIT.punch : 1)));
    const s3 = shots.filter((s) => s.scene === 3).map((s) => s.clip);
    expect(new Set(s3).size).toBeGreaterThan(1);
    for (const s of shots) expect(s.offsetMs + s.durMs).toBeLessThanOrEqual(clips[s.scene - 1]![s.clip - 1]!.durationS * 1000);
  });

  it("cuts on the music's beat where one fits", () => {
    const beats = Array.from({ length: 40 }, (_, i) => 250 + i * 500);
    const shots = planShots([9000], [[{ durationS: 10 }]], beats);
    for (const s of shots.slice(1)) expect(beats).toContain(s.startMs);
  });
});

describe("quality gate", () => {
  const shots = planShots([4000, 6000, 6000], [[{ durationS: 8 }], [{ durationS: 8 }], [{ durationS: 8 }]]);
  const clean = QUALITY_LOG.replace("black_duration:0.5", "").replace("freeze_duration: 1.3", "");

  it("reads loudness, black and frozen frames from FFmpeg", () => {
    expect(parseQualityLog(QUALITY_LOG)).toEqual({ lufs: -14.2, truePeak: -1.6, blackS: 0.5, frozenS: 1.3 });
  });

  it("passes a fast, loud-enough, clean full HD short", () => {
    const q = qualityGate({ shots, durationMs: 16000, hook: "Most traders quit in 90 days", log: clean, width: 1080, height: 1920 });
    expect(q.checks.filter((c) => !c.ok)).toEqual([]);
    expect(q).toMatchObject({ score: 100, pass: true });
  });

  it("fails slow, unmeasured or sloppy videos", () => {
    const slow: Shot[] = [{ scene: 1, clip: 1, startMs: 0, durMs: 6000, offsetMs: 0, zoom: 1 }, { scene: 1, clip: 1, startMs: 6000, durMs: 6000, offsetMs: 0, zoom: 1 }];
    const q = qualityGate({ shots: slow, durationMs: 12000, hook: "A very long hook that nobody will read before scrolling away", log: "", width: 720, height: 1280 });
    expect(q.pass).toBe(false);
    expect(q.checks.filter((c) => !c.ok).map((c) => c.name)).toEqual(["first cut", "pace", "no long shot", "hook", "full HD vertical", "loudness", "no black frames", "no frozen picture"]);
    const dirty = qualityGate({ shots, durationMs: 16000, hook: "Hook", log: QUALITY_LOG, width: 1080, height: 1920 });
    expect(dirty.checks.filter((c) => !c.ok).map((c) => c.name)).toEqual(["no black frames", "no frozen picture"]);
    expect(dirty.score).toBe(85);
  });
});

/** A fake Pexels: two portrait HD videos per query, one landscape one, one too small. */
function fakePexels(calls: string[], empty = new Set<string>()): typeof fetch {
  return (async (input: URL | string, init?: RequestInit) => {
    const u = new URL(String(input));
    calls.push(u.hostname === "api.pexels.com" ? `search:${u.searchParams.get("query")}:${(init?.headers as Record<string, string>)?.authorization}` : `download:${u.pathname}`);
    if (u.hostname === "api.pexels.com") {
      const q = u.searchParams.get("query") ?? "";
      if (empty.has(q)) return new Response(JSON.stringify({ videos: [] }));
      const base = q.length * 100;
      const vid = (id: number, w: number, h: number) => ({ id, url: `https://www.pexels.com/video/${id}/`, duration: 9, user: { name: `Maker ${id}` }, video_files: [
        { link: `https://videos.pexels.com/video-files/${id}/sd.mp4`, width: Math.round(w / 2), height: Math.round(h / 2), file_type: "video/mp4" },
        { link: `https://videos.pexels.com/video-files/${id}/hd.mp4`, width: w, height: h, file_type: "video/mp4" },
        { link: `https://evil.example/${id}.mp4`, width: w, height: h, file_type: "video/mp4" },
      ] });
      return new Response(JSON.stringify({ videos: [vid(base + 1, 1920, 1080), vid(base + 2, 1080, 1920), vid(base + 3, 1440, 2560), vid(base + 4, 1080, 1920)] }));
    }
    return new Response(Buffer.alloc(20_000, 7), { headers: { "content-length": "20000" } });
  }) as typeof fetch;
}

describe("stock footage (Pexels)", () => {
  let dir: string;
  beforeAll(() => { dir = mkdtempSync(path.join(tmpdir(), "rowjow-footage-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("searches with the scene's footage words, else its picture or heading", () => {
    expect(footageQuery({ footage: "Trader watching screens at night!", heading: "x" })).toBe("trader watching screens night");
    expect(footageQuery({ visual: "a glowing candlestick chart on a dark desk", heading: "x" })).toBe("candlestick chart desk");
    expect(footageQuery({ heading: "No plan" })).toBe("plan");
  });

  it("only takes portrait mp4 files at least 1080 wide, from Pexels itself", () => {
    expect(bestFile([{ link: "https://videos.pexels.com/a.mp4", width: 1920, height: 1080, file_type: "video/mp4" }])).toBeNull();
    expect(bestFile([{ link: "https://videos.pexels.com/a.mp4", width: 720, height: 1280, file_type: "video/mp4" }])).toBeNull();
    expect(bestFile([{ link: "https://evil.example/a.mp4", width: 1080, height: 1920, file_type: "video/mp4" }])).toBeNull();
    expect(bestFile([
      { link: "https://videos.pexels.com/b.mp4", width: 1440, height: 2560, file_type: "video/mp4" },
      { link: "https://videos.pexels.com/a.mp4", width: 1080, height: 1920, file_type: "video/mp4" },
    ])).toEqual({ link: "https://videos.pexels.com/a.mp4", width: 1080, height: 1920 });
  });

  it("stages different clips per scene with credits, and caches downloads", async () => {
    const calls: string[] = [];
    const src = new PexelsFootage("key-123", path.join(dir, "cache"), fakePexels(calls));
    const job = path.join(dir, "job");
    mkdirSync(job);
    const f = await stageFootage(job, src, [{ heading: "One", footage: "trader desk" }, { heading: "Two", footage: "city night" }], 2);
    expect(f!.scenes.map((c) => c.map((x) => x.id))).toEqual([["pexels_1102", "pexels_1103"], ["pexels_1002", "pexels_1003"]]);
    // One search per part of each scene (Pexels has no tags to rank, so the first fit is taken).
    expect(calls.filter((c) => c.startsWith("search"))).toEqual(["search:trader desk:key-123", "search:trader desk:key-123", "search:city night:key-123", "search:city night:key-123"]);
    expect(calls.filter((c) => c.startsWith("download")).every((c) => c.endsWith("/hd.mp4"))).toBe(true);
    for (const n of ["clip_1_1.mp4", "clip_1_2.mp4", "clip_2_1.mp4", "clip_2_2.mp4", "footage.json", "credits.json"]) expect(existsSync(path.join(job, n))).toBe(true);
    const credits = JSON.parse(readFileSync(path.join(job, "credits.json"), "utf8")) as Array<{ author: string; licence: string }>;
    expect(credits[0]).toMatchObject({ author: "Maker 1102" });
    expect(credits[0]!.licence).toContain("Pexels License");
    // Second time, the clips come from the cache: searches only.
    const before = calls.length;
    await stageFootage(job, src, [{ heading: "One", footage: "trader desk" }], 2);
    expect(calls.slice(before).every((c) => c.startsWith("search"))).toBe(true);
  });

  it("gives up (picture style) when a scene finds nothing", async () => {
    const src = new PexelsFootage("k", path.join(dir, "cache"), fakePexels([], new Set(["nothing here", "nothing", "two"])));
    const job = path.join(dir, "job2");
    mkdirSync(job);
    expect(await stageFootage(job, src, [{ heading: "One", footage: "trader desk" }, { heading: "Two", footage: "nothing here" }])).toBeNull();
    expect(existsSync(path.join(job, "footage.json"))).toBe(false);
  });
});

describe("stock footage (Pixabay)", () => {
  let dir: string;
  beforeAll(() => { dir = mkdtempSync(path.join(tmpdir(), "rowjow-pixabay-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const r = (w: number, h: number, url = `https://cdn.pixabay.com/video/x_${w}x${h}.mp4`) => ({ url, width: w, height: h, size: 5_000_000 });

  it("takes the smallest rendition that fills 1080x1920: portrait HD or 4K landscape, from Pixabay's CDN only", () => {
    expect(pixabayFile({ large: r(1920, 1080), medium: r(1280, 720) })).toBeNull();
    expect(pixabayFile({ large: r(3840, 2160), medium: r(1920, 1080) })).toEqual({ link: "https://cdn.pixabay.com/video/x_3840x2160.mp4", width: 3840, height: 2160 });
    expect(pixabayFile({ large: r(2160, 3840), medium: r(1080, 1920) })!.width).toBe(1080);
    expect(pixabayFile({ large: r(1080, 1920, "https://evil.example/a.mp4") })).toBeNull();
  });

  it("searches once a day per query, keeps the key out of errors, and stages clips with credits", async () => {
    const calls: string[] = [];
    let now = 1_000_000;
    const fake = (async (input: URL | string) => {
      const u = new URL(String(input));
      if (u.hostname === "pixabay.com") {
        calls.push(`search:${u.searchParams.get("q")}:${u.searchParams.get("min_height")}`);
        if (u.searchParams.get("q") === "broken") return new Response("bad key", { status: 400 });
        const hit = (id: number, w: number, h: number) => ({ id, pageURL: `https://pixabay.com/videos/id-${id}/`, duration: 12, user: `Maker${id}`, videos: { large: r(w, h), small: r(640, 360) } });
        return new Response(JSON.stringify({ hits: [hit(1, 1920, 1080), hit(2, 1080, 1920), hit(3, 3840, 2160), hit(4, 2160, 3840)] }));
      }
      calls.push(`download:${u.pathname}`);
      return new Response(Buffer.alloc(20_000, 1), { headers: { "content-length": "20000" } });
    }) as typeof fetch;
    const src = new PixabayFootage("secret-key", path.join(dir, "cache"), fake, () => now);
    const job = path.join(dir, "job");
    mkdirSync(job);
    const f = await stageFootage(job, src, [{ heading: "One", footage: "trader desk" }], 3);
    expect(f!.scenes[0]!.map((c) => c.id)).toEqual(["pixabay_2", "pixabay_3", "pixabay_4"]);
    expect(f!.credits[0]).toMatchObject({ author: "Maker2", source: "pixabay" });
    expect(f!.credits[0]!.licence).toContain("Pixabay Content License");
    expect(calls[0]).toBe("search:trader desk:1920");
    const searches = () => calls.filter((c) => c.startsWith("search")).length;
    const n = searches();
    await src.find("trader desk", 3, new Set());
    expect(searches()).toBe(n); // cached
    now += 25 * 3_600_000;
    await src.find("trader desk", 3, new Set());
    expect(searches()).toBe(n + 1); // a day later, asked again
    const err = await src.find("broken", 1, new Set()).catch((e: Error) => e.message);
    expect(err).toBe("Pixabay answered 400");
  });
});

describe("footage that follows the words", () => {
  it("searches each part of a scene from what is said then, turning money words into things a camera can film", () => {
    expect(shotQueries({ heading: "Risk one percent", narration: "Never risk more than one percent of your account on a single trade." }, 3)).toEqual(["stop sign", "calculator", "trading screen"]);
    // The owner's own footage words come first, one per part when several are given.
    expect(shotQueries({ heading: "x", narration: "Ten losses in a row still leave you money.", footage: "rain window, sad man" }, 3)).toEqual(["rain window", "sad man", "money cash"]);
  });

  it("ranks Pixabay clips by how well their tags fit, and skips clips that don't fit when asked", async () => {
    expect(tagMatch("stressed man", "man, stress, worried")).toBe(1);
    expect(tagMatch("stop sign", "bitcoin, coin")).toBe(0);
    expect(widerQueries("stock trading screen")).toEqual(["stock trading screen", "stock trading", "stock"]);
    const dir = mkdtempSync(path.join(tmpdir(), "rowjow-rank-"));
    const r = (w: number, h: number) => ({ url: `https://cdn.pixabay.com/video/x_${w}x${h}.mp4`, width: w, height: h, size: 5_000_000 });
    const fake = (async (input: URL | string) => {
      const u = new URL(String(input));
      if (u.hostname === "pixabay.com") return new Response(JSON.stringify({ hits: [
        { id: 1, duration: 9, tags: "bitcoin, coin, gold", videos: { large: r(1080, 1920) } },
        { id: 2, duration: 9, tags: "stop, sign, road", videos: { large: r(1080, 1920) } },
      ] }));
      return new Response(Buffer.alloc(20_000, 1), { headers: { "content-length": "20000" } });
    }) as typeof fetch;
    const src = new PixabayFootage("k", path.join(dir, "cache"), fake);
    expect((await src.find("stop sign", 2, new Set())).map((c) => [c.id, c.match])).toEqual([["pixabay_2", 1], ["pixabay_1", 0]]);
    expect((await src.find("stop sign", 2, new Set(), { minMatch: 0.5 })).map((c) => c.id)).toEqual(["pixabay_2"]);
    rmSync(dir, { recursive: true, force: true });
  });
});

const hasFfmpeg = spawnSync("ffmpeg", ["-hide_banner", "-filters"], { encoding: "utf8" }).stdout?.includes(" ass ") ?? false;

describe.skipIf(!hasFfmpeg)("the footage edit, rendered with FFmpeg", () => {
  let job: string;
  beforeAll(() => {
    job = mkdtempSync(path.join(tmpdir(), "rowjow-edit-"));
    const ff = (args: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args], { cwd: job });
    for (const s of [1, 2]) {
      for (const k of [1, 2]) ff(["-f", "lavfi", "-i", "testsrc2=s=540x960:r=30:d=5", "-vf", `hue=h=${s * 90 + k * 30}`, "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", `clip_${s}_${k}.mp4`]);
      ff(["-f", "lavfi", "-i", `sine=f=${200 + s * 150}:d=${4 + s}:sample_rate=24000`, "-af", "volume=0.5", "-ac", "1", `scene_${s}.wav`]);
    }
    ff(["-f", "lavfi", "-i", "sine=f=90:d=20:sample_rate=44100", "-f", "wav", "music.audio"]);
    writeFileSync(path.join(job, "footage.json"), JSON.stringify({ scenes: [[{ id: "a", durationS: 5 }, { id: "b", durationS: 5 }], [{ id: "c", durationS: 5 }, { id: "d", durationS: 5 }]] }));
    writeFileSync(path.join(job, "beats.json"), JSON.stringify({ beats: Array.from({ length: 40 }, (_, i) => i * 0.5) }));
  });
  afterAll(() => rmSync(job, { recursive: true, force: true }));

  it("makes a full HD vertical cut, a voice-only copy, and passes its own quality gate", () => {
    const scenes: Scene[] = [
      { heading: "Most traders quit in 90 days", bullets: [], narration: "Most traders quit within ninety days. Here is why." },
      { heading: "Test on demo", bullets: [], narration: "Test your setup on demo first. Follow for more." },
    ];
    const j = writeEditJob(job, scenes, "vertical", "night");
    const script = readFileSync(path.join(job, "render.sh"), "utf8");
    expect(script).not.toMatch(/Most traders/); // text goes through files, never the command line
    writeFileSync(path.join(job, "local.sh"), script.replace("cd /job", `cd '${job}'`));
    execFileSync("sh", [path.join(job, "local.sh")], { timeout: 110_000 });
    const probe = (f: string) => execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,width,height", "-of", "csv=p=0", f], { cwd: job, encoding: "utf8" }).trim().split("\n");
    expect(probe("video.mp4")).toEqual(["video,1080,1920", "audio"]);
    expect(probe("video_voice_only.mp4")).toHaveLength(2);
    expect(existsSync(path.join(job, "shot_1.mp4"))).toBe(false); // working files cleaned up
    const q = qualityGate({ shots: j.shots, durationMs: j.durationMs, hook: scenes[0]!.heading, log: readFileSync(path.join(job, "quality.log"), "utf8"), width: 1080, height: 1920 });
    expect(q.checks.filter((c) => !c.ok)).toEqual([]);
    expect(q.score).toBe(100);
  }, 120_000);
});

describe("footage renders through the Town", () => {
  let ctx: TestCtx;
  let staff: StaffResult;
  let api: string;
  let mediaDir: string;
  let empty = false;
  const searches: string[] = [];
  const footage: FootageSource = {
    enabled: true,
    find: async (q, n, avoid) => {
      searches.push(q);
      if (empty) return [];
      const file = path.join(mediaDir, "cache", `${q.replace(/\W/g, "_")}.mp4`);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, "clip");
      return Array.from({ length: n }, (_, k): Clip => ({ id: `pexels_${q.length}${k}`, url: "https://videos.pexels.com/x.mp4", file, width: 1080, height: 1920, durationS: 8, author: "Maker", page: "https://www.pexels.com/video/1/", source: "pexels" })).filter((c) => !avoid.has(c.id));
    },
  };
  const voice: Voice = { enabled: true, speak: async (t) => silentWav(4000 + t.length * 50) };
  /** Writes the real edit job, then stands in for FFmpeg with a passing quality pass. */
  const renderer: Renderer = {
    enabled: true,
    render: async (dir, scenes, format = "vertical") => {
      writeFileSync(path.join(dir, "video.mp4"), "x".repeat(2000));
      if (!existsSync(path.join(dir, "footage.json"))) return { exitCode: 0, timedOut: false, output: "slides", runtimeMs: 1, durationMs: 9000, file: path.join(dir, "video.mp4") };
      const j = writeEditJob(dir, scenes, format, "night");
      writeFileSync(path.join(dir, "video_voice_only.mp4"), "y");
      const quality = qualityGate({ shots: j.shots, durationMs: j.durationMs, hook: scenes[0]!.heading, log: QUALITY_LOG.replace("black_duration:0.5", ""), width: 1080, height: 1920 });
      return { exitCode: 0, timedOut: false, output: "rendered", runtimeMs: 1, durationMs: j.durationMs, file: path.join(dir, "video.mp4"), quality, edits: [...EDIT_RULES] };
    },
  };

  beforeAll(async () => {
    mediaDir = mkdtempSync(path.join(tmpdir(), "rowjow-footage-town-"));
    ctx = await setup(`/tmp/rowjow-test-stop-footage-${process.pid}`, { voice, renderer, mediaDir, footage });
    await login(ctx.app);
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    api = `http://127.0.0.1:${(ctx.app.server.address() as AddressInfo).port}`;
    staff = await setupResearchDepartment(ctx.ownerDb);
  });
  afterAll(async () => {
    await ctx.close();
    rmSync(mediaDir, { recursive: true, force: true });
  });

  async function task() {
    return (await ctx.ownerDb.query<{ id: string }>("INSERT INTO tasks (title, requested_by, department_id, status, assignees) VALUES ('Short', 'owner', $1, 'in_progress', $2) RETURNING id", [staff.mediaId, [staff.agents.producer.id]])).rows[0]!.id;
  }
  const script = {
    title: "Why traders quit", voice: "am_michael", format: "vertical" as const, music: "none",
    scenes: [
      { heading: "Most traders quit in 90 days", bullets: [], narration: "Most traders quit within ninety days. Here is why.", footage: "stressed trader screens" },
      { heading: "Test on demo", bullets: [], narration: "Test your setup on demo first. Follow for more.", footage: "laptop chart night" },
    ],
  };

  it("cuts real footage, keeps the quality verdict and credits, and tags the editing rules", async () => {
    const id = await task();
    const p = townClient(api, staff.agents.producer.token);
    const r = await p.renderMedia(id, script) as Awaited<ReturnType<typeof p.renderMedia>> & { footageClips: number; quality: { score: number; pass: boolean } };
    expect(r).toMatchObject({ ok: true, footageClips: 6, quality: { score: 95, pass: true } });
    // Each scene's own footage words lead its search; later parts search what is said then.
    expect(searches[0]).toBe("stressed trader screens");
    expect(searches).toContain("laptop chart night");
    const row = (await ctx.ownerDb.query("SELECT footage_clips, quality_score, voice_only FROM task_media_renders WHERE task_id = $1", [id])).rows[0];
    expect(row).toEqual({ footage_clips: 6, quality_score: 95, voice_only: true });
    const dir = path.join(mediaDir, id, "v1");
    expect(existsSync(path.join(dir, "clip_1_1.mp4"))).toBe(false); // the clips are inputs, not kept per video
    expect(existsSync(path.join(dir, "credits.json"))).toBe(true);
    const tags = (await ctx.ownerDb.query<{ rule_key: string }>("SELECT rule_key FROM media_render_rules WHERE task_id = $1 ORDER BY rule_key", [id])).rows.map((x) => x.rule_key);
    expect(tags).toEqual(expect.arrayContaining(["edit_big_captions", "edit_fast_cuts", "edit_zoom_punch"]));

    const rep = await p.submitMedia(id, "# Why traders quit\n\nA short for the owner.");
    expect(rep.checks.ok).toBe(true);
    const body = (await ctx.ownerDb.query<{ body_md: string }>("SELECT body_md FROM task_reports WHERE task_id = $1", [id])).rows[0]!.body_md;
    expect(body).toContain("## Quality check: 95/100 (passes)");
    expect(body).toContain("Not OK: no frozen picture");
    expect(body).toContain("voice-only copy");
    expect(body).toContain("Pexels License");

    // The owner can download the voice-only copy.
    const cookie = await login(ctx.app);
    const v = await ctx.app.inject({ method: "GET", url: `/api/tasks/${id}/media/1/video?variant=voice_only`, headers: { cookie } });
    expect(v.statusCode).toBe(200);
    expect(v.body).toBe("y");
  });

  it("falls back to the picture style when footage can't be found, and says so", async () => {
    empty = true;
    const id = await task();
    const r = await townClient(api, staff.agents.producer.token).renderMedia(id, script) as { ok: boolean; output: string; footageClips: number; quality: unknown };
    expect(r).toMatchObject({ ok: true, footageClips: 0, quality: null });
    expect(r.output).toContain("picture style");
    empty = false;
  });

  it("does not use footage for landscape videos", async () => {
    const id = await task();
    const before = searches.length;
    const r = await townClient(api, staff.agents.producer.token).renderMedia(id, { ...script, format: "landscape" }) as { footageClips: number };
    expect(r.footageClips).toBe(0);
    expect(searches.length).toBe(before);
  });
});

describe("the Producer and the quality gate", () => {
  it("keeps footage words clean and rewrites only for problems the script can fix", async () => {
    const { fitScript, scriptProblems } = await import("../../worker/src/producer.js");
    expect(fitScript([{ heading: "H", bullets: [], narration: "Long enough narration for one scene here.", footage: "trader <b>screens</b> https://x.y/z at night!" }])[0]!.footage).toBe("trader b screens b at night");
    const q = (fails: string[]) => ({ version: 1, ok: true, durationMs: 1, bytes: 1, output: "", quality: { score: 60, pass: false, checks: ["length", "hook", "pace", "loudness"].map((name) => ({ name, ok: !fails.includes(name), detail: `${name} detail`, weight: 10 })) } });
    expect(scriptProblems(q(["length", "pace"]))).toEqual(["length: length detail"]);
    expect(scriptProblems(q(["pace", "loudness"]))).toEqual([]);
    expect(scriptProblems({ version: 1, ok: true, durationMs: 1, bytes: 1, output: "" })).toEqual([]);
  });
});

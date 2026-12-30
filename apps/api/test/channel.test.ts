import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { townAlerts } from "../src/alerts.js";
import { bufferPublisher, Refused, type NewPost, type Publisher, type ServicePost } from "../src/channel/buffer.js";
import { channelPass, makeNext, type DeskDeps } from "../src/channel/desk.js";
import { freeSwap, swapVideo } from "../src/channel/swap.js";
import { READY_SCRIPTS } from "../src/channel/ready-scripts.js";
import { atLocal, mp4Ms, nextSlot } from "../src/channel/plan.js";
import { bodyFor, checkedTexts, checkedTopics, lookFirst, writeTexts, type ChannelWriter } from "../src/channel/texts.js";
import type { MotionStudio } from "../src/media/motion.js";
import { looseEnding, madeUpStats, repeatedLines, wordCount, type ScriptWriter } from "../src/media/writer.js";
import { ownRenders } from "../src/routes/media.js";
import { setupResearchDepartment } from "../src/setup-research.js";
import { login, setup, type TestCtx } from "./helpers.js";

/** The smallest file that has an mp4's length in it. */
function mp4(ms: number, salt = ""): Buffer {
  const box = (name: string, body: Buffer) => { const h = Buffer.alloc(8); h.writeUInt32BE(body.length + 8); h.write(name, 4, "latin1"); return Buffer.concat([h, body]); };
  const mvhd = Buffer.alloc(100);
  mvhd.writeUInt32BE(1000, 12); mvhd.writeUInt32BE(ms, 16);
  return Buffer.concat([box("ftyp", Buffer.from("isom")), box("mdat", Buffer.from(`video ${salt}`)), box("moov", box("mvhd", mvhd))]);
}

describe("dates, lengths and words", () => {
  const s = { days: [1, 3, 5], post_time: "18:00", timezone: "Europe/Luxembourg" };
  it("finds the next free posting date, also over the change to summer time", () => {
    const first = nextSlot(s, new Date("2026-12-26T01:00:00Z"), []);
    expect(first.toISOString()).toBe("2026-12-28T17:00:00.000Z");
    expect(nextSlot(s, new Date("2026-12-26T01:00:00Z"), [first]).toISOString()).toBe("2026-12-30T17:00:00.000Z");
    expect(nextSlot(s, first, []).toISOString()).toBe("2026-12-30T17:00:00.000Z");
    expect(atLocal("2027-03-29", "18:00", "Europe/Luxembourg").toISOString()).toBe("2027-03-29T16:00:00.000Z");
  });
  it("reads an mp4's length, and 0 from anything else", () => {
    expect(mp4Ms(mp4(23_400))).toBe(23_400);
    for (const junk of [Buffer.from("fake video"), Buffer.alloc(0), Buffer.alloc(64), Buffer.from("0000000cmoov")]) expect(mp4Ms(junk)).toBe(0);
  });
  const scenes = [{ heading: "Hook", narration: "Stressed? Try *three* breaths." }, { heading: "How", narration: "In for four. Out for six. The message can wait." }];
  const good = { title: "Do this before you reply", caption: "The message can wait. What did you almost send?", hashtags: ["#Calm", "self control", "calm", "Rex"] };
  it("takes the model's words only when they follow the rules", async () => {
    expect(checkedTexts(good, "Three breaths", scenes)).toEqual({ ...good, hashtags: ["calm", "selfcontrol"] });
    for (const bad of [{ title: "Rex says breathe" }, { title: "See www.example.com now" }, { title: "Cuts stress by 40%" }, { title: "x".repeat(80) }, { caption: "Follow @someone today" }, { hashtags: [] }]) expect(checkedTexts({ ...good, ...bad }, "Three breaths", scenes), JSON.stringify(bad)).toBeNull();
    const w: ChannelWriter = { enabled: true, texts: async () => { throw new Error("down"); }, topics: async () => null };
    expect(await writeTexts(w, "Three breaths", scenes)).toEqual({ title: "Three breaths", caption: "The message can wait.", hashtags: ["habits", "mindset"] });
  });
  it("holds back what the owner should see first", () => {
    const t = checkedTexts(good, "", scenes)!;
    expect(lookFirst(t, scenes, 23_000)).toBeNull();
    expect(lookFirst(t, [{ narration: "This cures cancer." }], 23_000)).toMatch(/sensitive/);
    expect(lookFirst(t, [{ narration: "Hi, I'm Koda." }], 23_000)).toMatch(/name/);
    expect(lookFirst(t, scenes, 0)).toMatch(/length/);
    expect(lookFirst(t, scenes, 200_000)).toMatch(/200 seconds/);
  });
  it("writes the post for each platform, and drops topics that were used or are risky", () => {
    const t = { title: "Title", caption: "Line.", hashtags: ["shorts", "calm"] };
    expect(bodyFor("tiktok", t)).toBe("Title\n\nLine.\n\n#calm");
    expect(bodyFor("youtube", t)).toBe("Line.\n\n#shorts #calm");
    expect(checkedTopics({ topics: ["Why Monday feels heavy!", "Get rich with crypto today", "Why you never finish books", "why you never finish books."] }, ["why monday feels heavy"])).toEqual(["Why you never finish books"]);
  });
});

describe("talking to Buffer", () => {
  type Call = { url: string; method: string; headers: Record<string, string>; body: any };
  const calls: Call[] = [];
  const fake = (answer: (c: Call) => Response) => (async (url: string | URL, init: RequestInit = {}) => {
    const c: Call = { url: String(url), method: init.method ?? "GET", headers: init.headers as Record<string, string>, body: typeof init.body === "string" ? JSON.parse(init.body) : init.body };
    calls.push(c);
    return answer(c);
  }) as unknown as typeof fetch;
  const data = (d: unknown) => new Response(JSON.stringify({ data: d }), { status: 200 });
  const account = data.bind(null, { account: { id: "a", organizations: [{ id: "org1" }] } });
  const post: NewPost = { accountId: "c1", platform: "tiktok", assetId: "v1", text: "Hi", title: "T", dueAt: new Date("2027-01-04T17:00:00Z") };
  beforeEach(() => { calls.length = 0; });

  it("sends the file in parts and gives the key only to Buffer", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "rowjow-buffer-"));
    const file = path.join(dir, "video.mp4"), size = 8 * 1024 * 1024 + 5;
    writeFileSync(file, Buffer.alloc(size, 7));
    let where = "/uploads/abc";
    const p = () => bufferPublisher("k1", fake((c) => {
      if (c.url.includes("graphql")) return account();
      if (c.method === "POST") return new Response(null, { status: 201, headers: { location: where, "upload-offset": String(c.body.length) } });
      return new Response(JSON.stringify({ id: "asset9", type: "video" }), { status: 200, headers: { "upload-offset": String(size) } });
    }));
    try {
      expect(await p().upload(file)).toBe("asset9");
      const [, first, second] = calls;
      expect(first!.headers).toMatchObject({ "upload-length": String(size), "tus-resumable": "1.0.0" });
      expect(Buffer.from(first!.headers["upload-metadata"]!.split("organizationId ")[1]!, "base64").toString()).toBe("org1");
      expect(second).toMatchObject({ url: "https://uploads.buffer.com/uploads/abc", method: "PATCH", headers: { "upload-offset": String(8 * 1024 * 1024) } });
      expect(second!.body.length).toBe(5);
      where = "https://elsewhere.example/steal";
      await expect(p().upload(file)).rejects.toThrow(/unexpected upload address/);
      expect(calls.some((c) => c.url.includes("elsewhere"))).toBe(false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("schedules a public post that is marked as made with AI", async () => {
    const p = bufferPublisher("k1", fake(() => data({ createPost: { __typename: "PostActionSuccess", post: { id: "p1" } } })));
    expect(await p.schedule(post)).toBe("p1");
    expect(calls[0]!.body.variables.input).toMatchObject({ channelId: "c1", mode: "customScheduled", schedulingType: "automatic", dueAt: "2027-01-04T17:00:00.000Z", assets: [{ video: { id: "v1" } }], metadata: { tiktok: { isAiGenerated: true } } });
    await p.schedule({ ...post, platform: "youtube" });
    expect(calls[1]!.body.variables.input.metadata.youtube).toMatchObject({ title: "T", privacy: "public", type: "short", isAiGenerated: true, madeForKids: false });
  });

  it("tells a sure no from an answer that leaves it open, and never shows the key", async () => {
    const out = async (r: () => Response) => bufferPublisher("secret-key", fake(r)).schedule(post).then(() => null, (e: Error) => e);
    const sure = [() => data({ createPost: { __typename: "InvalidInputError", message: "Video too long" } }), () => new Response("", { status: 401 }), () => new Response("no", { status: 403 }), () => new Response("", { status: 429 })];
    const open = [() => data({ createPost: { __typename: "UnexpectedError", message: "oops" } }), () => new Response("", { status: 502 }), () => new Response(JSON.stringify({ errors: [{ message: "x" }] }), { status: 200 }), () => { throw new TypeError("fetch failed"); }];
    for (const r of sure) expect(await out(r)).toBeInstanceOf(Refused);
    for (const r of open) { const e = await out(r); expect(e).toBeInstanceOf(Error); expect(e).not.toBeInstanceOf(Refused); }
    for (const r of [...sure, ...open]) expect((await out(r))!.message).not.toContain("secret-key");
  });

  it("reads accounts and numbers", async () => {
    const p = bufferPublisher("k1", fake((c) => (c.body.query.includes("account {") ? account()
      : c.body.query.includes("channels(") ? data({ channels: [{ id: "1", service: "tiktok", name: "town" }, { id: "2", service: "youtube", name: "yt", isDisconnected: true }, { id: "3", service: "mastodon", name: "m" }] })
      : data({ post: { id: "p", text: "Hi", status: "sent", externalLink: "https://t", sentAt: "2027-01-04T17:00:10Z", metrics: [{ type: "views", value: 120 }, { type: "reactions", value: 9 }] } }))));
    expect(await p.accounts()).toMatchObject([{ id: "1", ok: true }, { id: "2", ok: false, problem: expect.stringMatching(/connect it again/) }]);
    expect(await p.get("p")).toMatchObject({ url: "https://t", metrics: { views: 120, likes: 9, comments: null } });
  });
});

// ---- the desk against a real database, with the service and the studio stood in for

let ctx: TestCtx, cookie: string, mediaDir: string, deps: DeskDeps, dept: string, agent: string;
const there = new Map<string, ServicePost & { account: string }>();
let uploads = 0, breakSchedule: null | "lost" | "never" | "refused" = null, during: null | (() => Promise<unknown>) = null, idle = true, away = false, wrote = 0, broken = false;
const service: Publisher = {
  enabled: true,
  accounts: async () => { if (broken) throw new Refused("Buffer doesn't accept the API key."); return [{ id: "tt", platform: "tiktok", name: "town", ok: true, problem: null }]; },
  upload: async () => { uploads++; await during?.(); return `asset${uploads}`; },
  schedule: async (p) => {
    if (breakSchedule === "refused") throw new Refused("Buffer refused the post: too long");
    if (breakSchedule === "never") throw new Error("fetch failed");
    const id = `p${there.size + 1}`;
    there.set(id, { id, account: p.accountId, text: p.text, dueAt: p.dueAt.toISOString(), status: "scheduled", url: null, sentAt: null, error: null, metrics: { views: null, likes: null, comments: null, shares: null } });
    if (breakSchedule === "lost") throw new Error("The operation timed out");
    return id;
  },
  get: async (id) => there.get(id) ?? null,
  since: async (account) => [...there.values()].filter((p) => p.account === account),
  remove: async (id) => { there.delete(id); },
};
const motion: MotionStudio = {
  enabled: true, remember: () => undefined,
  make: async (dir, name, who) => {
    mkdirSync(dir, { recursive: true });
    const f = path.join(dir, `${who}.mp4`);
    writeFileSync(f, mp4(22_000, `${name}${who}`));
    return { ok: true, videos: { [who]: f }, log: "" };
  },
};
const writer: ScriptWriter = { enabled: true, write: async (topic) => { wrote++; return { title: `About ${topic}`.slice(0, 60), music: "calm", scenes: [{ heading: "Hook", narration: "You know this feeling." }, { heading: "Fix", narration: "Put it down. Look up." }] }; } };
const channelWriter: ChannelWriter = { enabled: true, texts: async (title) => ({ title: `Post ${title}`.slice(0, 60), caption: "Look up once. When did you last?", hashtags: ["habits", "focus", "calm"] }), topics: async () => ({ topics: ["Why you never finish a book", "Why mornings feel rushed"] }) };

beforeAll(async () => {
  mediaDir = mkdtempSync(path.join(tmpdir(), "rowjow-channel-"));
  const parts = { motion, writer, mediaDir, publisher: service, channelWriter, gpuIdle: async () => idle, pcUnused: async () => away };
  ctx = await setup(`/tmp/rowjow-test-stop-channel-${process.pid}`, parts);
  deps = { ...parts, config: ctx.config, db: ctx.db, readyScripts: [] };
  await setupResearchDepartment(ctx.ownerDb);
  cookie = await login(ctx.app);
  const d = (await ctx.ownerDb.query("SELECT d.id, a.id AS agent FROM departments d JOIN agents a ON a.department_id = d.id WHERE d.name = 'Video and Media' LIMIT 1")).rows[0];
  dept = d.id; agent = d.agent;
});
afterAll(async () => { await ctx.close(); rmSync(mediaDir, { recursive: true, force: true }); rmSync(ctx.config.STOP_FILE, { force: true }); });
beforeEach(async () => {
  await ctx.ownerDb.query("DELETE FROM channel_deliveries; DELETE FROM channel_posts; DELETE FROM channel_topics; DELETE FROM kill_switches; UPDATE channel_settings SET auto_publish = true, auto_make = false, platforms = '{tiktok}', days = '{1,3,5}', post_time = '18:00', service = NULL; UPDATE tasks SET inputs = inputs - 'channel'");
  there.clear(); uploads = 0; breakSchedule = null; during = null; idle = true; away = false; wrote = 0; broken = false;
  rmSync(ctx.config.STOP_FILE, { force: true });
});
const owner = (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: Record<string, unknown>) => ctx.app.inject({ method, url: `/api/channel${url}`, headers: { cookie }, ...(payload ? { payload } : {}) });

async function video(title = "Three breaths", script = [{ heading: "Hook", narration: "Stressed? Breathe." }], voice = "rex"): Promise<string> {
  const id = (await ctx.ownerDb.query("INSERT INTO tasks (title, requested_by, status, department_id, inputs, reviewer_outcome) VALUES ($1, 'system:channel', 'completed', $2, '{\"studio\":true}', '{\"verdict\":\"own_script\"}') RETURNING id", [title, dept])).rows[0].id as string;
  const data = mp4(22_000, id);
  mkdirSync(path.join(mediaDir, id, "v1"), { recursive: true });
  writeFileSync(path.join(mediaDir, id, "v1", "video.mp4"), data);
  await ctx.ownerDb.query("INSERT INTO task_media_renders (task_id, agent_id, version, title, script, voice, script_hash, ok, duration_ms, bytes, file_sha256, format) VALUES ($1,$2,1,$3,$4,$5,'x',true,22000,$6,$7,'vertical')", [id, agent, title, JSON.stringify(script), voice, data.length, createHash("sha256").update(data).digest("hex")]);
  return id;
}
/** A planned post and the moment a day before its date. */
async function planned(...args: Parameters<typeof video>): Promise<{ id: string; at: Date; soon: Date; taskId: string }> {
  const taskId = await video(...args);
  const r = await owner("POST", "/posts", { taskId, version: 1 });
  expect(r.statusCode).toBe(201);
  const at = (await row(r.json().id)).goes_at as Date;
  return { id: r.json().id, taskId, at, soon: new Date(at.getTime() - 24 * 3_600_000) };
}
const row = async (id: string) => (await ctx.ownerDb.query("SELECT * FROM channel_posts WHERE id = $1", [id])).rows[0];
const sent = async (id: string) => (await ctx.ownerDb.query("SELECT * FROM channel_deliveries WHERE post_id = $1", [id])).rows[0];
const later = (d: Date, minutes: number) => new Date(d.getTime() + minutes * 60_000);

describe("the channel desk", () => {
  it("does the whole job by itself: topic, video, texts, date, posting, results", async () => {
    await ctx.ownerDb.query("UPDATE channel_settings SET auto_make = true, make_from = 0, make_to = 24");
    const now = new Date();
    expect((await channelPass(deps, now)).making).toBe("Why you never finish a book");
    await Promise.all([...ownRenders]);
    const second = await channelPass(deps, later(now, 1));
    expect(second.queued).toBe(1);
    const p = (await owner("GET", "")).json().posts[0];
    expect(p).toMatchObject({ lookFirst: null, mayGoOut: true, hashtags: ["habits", "focus", "calm"] });
    const at = new Date(p.goesAt);
    expect(at.getTime() - now.getTime()).toBeGreaterThan(12 * 3_600_000);
    await ctx.ownerDb.query("UPDATE channel_settings SET auto_make = false");
    await channelPass(deps, later(at, -60 * 24));
    expect([...there.values()]).toMatchObject([{ account: "tt", dueAt: at.toISOString(), text: expect.stringContaining("#habits #focus #calm") }]);
    // Again and again: still one post.
    await channelPass(deps, later(at, -60 * 23));
    expect(there.size).toBe(1);
    Object.assign(there.get("p1")!, { status: "sent", url: "https://tiktok.example/1", sentAt: later(at, 1).toISOString() });
    expect((await channelPass(deps, later(at, 5))).posted).toBe(1);
    there.get("p1")!.metrics = { views: 1234, likes: 56, comments: 7, shares: null };
    expect((await channelPass(deps, later(at, 60 * 25))).results).toBe(1);
    expect((await channelPass(deps, later(at, 60 * 26))).results).toBe(0);
    expect((await owner("GET", "")).json().posts[0]).toMatchObject({ deliveries: [{ status: "posted", url: "https://tiktok.example/1" }], results: [{ platform: "tiktok", views: 1234, likes: 56 }] });
    expect((await ctx.ownerDb.query("SELECT count(*)::int AS n FROM media_render_rules WHERE task_id = $1", [p.taskId])).rows[0].n).toBeGreaterThan(0);
  });

  it("never posts twice when the answer got lost", async () => {
    const p = await planned();
    breakSchedule = "lost";
    await channelPass(deps, p.soon);
    expect((await sent(p.id)).status).toBe("sending");
    breakSchedule = null;
    there.get("p1")!.text = "words the service changed";
    await channelPass(deps, later(p.soon, 1));
    expect(await sent(p.id)).toMatchObject({ status: "scheduled", service_id: "p1", error: null });
    await channelPass(deps, later(p.soon, 120));
    expect(there.size).toBe(1);
    expect(uploads).toBe(1);
  });

  it("sends again only once it is sure that nothing was made", async () => {
    const p = await planned();
    breakSchedule = "never";
    await channelPass(deps, p.soon);
    breakSchedule = null;
    await channelPass(deps, later(p.soon, 5));
    expect(await sent(p.id)).toMatchObject({ status: "sending" });
    await channelPass(deps, later(p.soon, 20));
    expect(there.size).toBe(0);
    await channelPass(deps, later(p.soon, 60));
    expect(there.size).toBe(1);
    expect(uploads).toBe(1);
  });

  it("gives up after five refusals, tells the owner, and tries again when asked", async () => {
    const p = await planned();
    breakSchedule = "refused";
    let at = p.soon;
    for (let i = 0; i < 9; i++) { await channelPass(deps, at); at = later(at, 60 * 2); }
    expect(await sent(p.id)).toMatchObject({ status: "failed", error: "Buffer refused the post: too long" });
    expect((await townAlerts(ctx.db, ctx.config.STOP_FILE)).map((a) => a.title)).toContain('"Post Three breaths" was not posted');
    breakSchedule = null;
    expect((await owner("POST", `/posts/${p.id}/retry`)).statusCode).toBe(200);
    await channelPass(deps, p.soon);
    expect((await sent(p.id)).status).toBe("scheduled");
  });

  it("takes scheduled posts back on an emergency stop, and posts them after it", async () => {
    const p = await planned();
    await channelPass(deps, p.soon);
    expect(there.size).toBe(1);
    writeFileSync(ctx.config.STOP_FILE, "");
    expect(await channelPass(deps, later(p.soon, 5))).toMatchObject({ halted: true, tookBack: 1 });
    expect(there.size).toBe(0);
    rmSync(ctx.config.STOP_FILE);
    await channelPass(deps, later(p.soon, 10));
    expect(there.size).toBe(1);
  });

  it("does not post when it is stopped or cancelled while the video uploads", async () => {
    const p = await planned();
    during = async () => writeFileSync(ctx.config.STOP_FILE, "");
    await channelPass(deps, p.soon);
    expect(there.size).toBe(0);
    rmSync(ctx.config.STOP_FILE);
    const q = await planned("Another one");
    during = async () => ctx.ownerDb.query("UPDATE channel_posts SET state = 'cancelled' WHERE id = $1", [q.id]);
    await channelPass(deps, q.soon);
    expect([...there.values()].filter((x) => x.text.includes("Another"))).toEqual([]);
  });

  it("obeys the switch: off takes back what has no OK, and only approved videos go out", async () => {
    const a = await planned("First");
    await planned("Second");
    await channelPass(deps, a.soon);
    const before = there.size;
    expect(before).toBeGreaterThan(0);
    expect((await owner("PUT", "/settings", { autoPublish: false })).json()).toMatchObject({ tookBack: before, notTakenBack: 0 });
    expect(there.size).toBe(0);
    await channelPass(deps, a.soon);
    expect(there.size).toBe(0);
    await owner("POST", `/posts/${a.id}/approve`);
    await channelPass(deps, later(a.soon, 60));
    expect([...there.values()].map((x) => x.text.split("\n")[0])).toEqual(["Post First"]);
  });

  it("asks the owner first about a sensitive video, even when it may post by itself", async () => {
    const p = await planned("Heavy", [{ heading: "Hook", narration: "This cures depression." }]);
    await channelPass(deps, p.soon);
    expect(there.size).toBe(0);
    // Its date passes: it moves on instead of being lost.
    await channelPass(deps, later(p.at, 5));
    expect((await row(p.id)).goes_at.getTime()).toBeGreaterThan(p.at.getTime());
    await owner("POST", `/posts/${p.id}/approve`);
    await channelPass(deps, new Date((await row(p.id)).goes_at.getTime() - 3_600_000));
    expect(there.size).toBe(1);
  });

  it("sends only the file that was planned", async () => {
    const p = await planned();
    writeFileSync(path.join(mediaDir, p.taskId, "v1", "video.mp4"), "something else");
    await channelPass(deps, p.soon);
    expect(uploads).toBe(0);
    expect(await sent(p.id)).toMatchObject({ status: "failed", error: expect.stringMatching(/was changed/) });
  });

  it("lets the owner change, move and cancel a planned post", async () => {
    const p = await planned();
    await channelPass(deps, p.soon);
    const to = new Date(p.at.getTime() + 43_200_000);
    expect((await owner("PATCH", `/posts/${p.id}`, { title: "Better words", goesAt: to.toISOString() })).statusCode).toBe(200);
    expect(there.size).toBe(0);
    await channelPass(deps, p.soon);
    expect([...there.values()]).toMatchObject([{ dueAt: to.toISOString(), text: expect.stringMatching(/^Better words/) }]);
    expect(uploads).toBe(1);
    expect((await owner("POST", `/posts/${p.id}/cancel`)).json()).toEqual({ ok: true });
    expect(there.size).toBe(0);
    await channelPass(deps, p.soon);
    expect(there.size).toBe(0);
    expect((await owner("PATCH", `/posts/${p.id}`, { goesAt: "2020-01-01T00:00:00Z" })).statusCode).toBe(404);
  });

  it("puts a newer version of a video in its place, and never has both at Buffer", async () => {
    const p = await planned("Lazy habits");
    await channelPass(deps, p.soon);
    expect(there.size).toBe(1);
    const newer = path.join(mediaDir, "newer.mp4");
    writeFileSync(newer, mp4(23_000, "newer"));
    await expect(swapVideo(ctx.db, mediaDir, "Another one", newer, p.soon)).rejects.toThrow(/No planned video/);
    await expect(swapVideo(ctx.db, mediaDir, "Lazy habits", newer, later(p.at, -30))).rejects.toThrow(/too late/);
    const r = await swapVideo(ctx.db, mediaDir, "Lazy habits", newer, p.soon);
    expect(r).toMatchObject({ goesAt: p.at, again: false });
    // The old one is still there, so the new one waits, also when the service can't be reached.
    expect(await freeSwap(ctx.db, r.postId)).toBe(false);
    const works = service.remove;
    service.remove = async () => { throw new Error("fetch failed"); };
    try { await channelPass(deps, later(p.soon, 5)); } finally { service.remove = works; }
    expect(await freeSwap(ctx.db, r.postId)).toBe(false);
    expect(there.size).toBe(1);
    await channelPass(deps, later(p.soon, 10));
    expect(there.size).toBe(0);
    expect(await freeSwap(ctx.db, r.postId)).toBe(true);
    await channelPass(deps, later(p.soon, 15));
    expect([...there.values()]).toMatchObject([{ dueAt: p.at.toISOString() }]);
    expect(await row(r.postId)).toMatchObject({ version: 2, look_first: null, state: "queued", title: (await row(p.id)).title });
    // Running it again changes nothing.
    expect(await swapVideo(ctx.db, mediaDir, "Lazy habits", newer, p.soon)).toEqual({ postId: r.postId, goesAt: p.at, again: true });
  });

  it("plans one video per date, in order, and moves them when the days change", async () => {
    const a = await planned("A"), b = await planned("B"), c = await planned("C");
    expect(new Set([a, b, c].map((x) => x.at.getTime())).size).toBe(3);
    expect((await owner("POST", "/posts", { taskId: a.taskId, version: 1 })).statusCode).toBe(409);
    await owner("PUT", "/settings", { days: [7], postTime: "10:30" });
    const at: Date[] = [];
    for (const x of [a, b, c]) at.push((await row(x.id)).goes_at);
    expect(at.every((d) => d.getUTCDay() === 0)).toBe(true);
    expect(at[0]! < at[1]! && at[1]! < at[2]!).toBe(true);
  });

  it("makes the ready scripts first, each once and with its own post words, but after the owner's topics", async () => {
    const two = READY_SCRIPTS.slice(0, 2), d = { ...deps, readyScripts: two };
    await ctx.ownerDb.query("INSERT INTO channel_topics (topic, made_by) VALUES ('Why the town idea waits', 'town'), ('Why joe wants this one', 'owner')");
    const names: string[] = [];
    for (let i = 0; i < 4; i++) { const r = await makeNext(d, () => undefined); names.push(r.ok ? r.topic : r.error); await Promise.all([...ownRenders]); }
    expect(names).toEqual(["Why joe wants this one", two[0]!.title, two[1]!.title, "Why the town idea waits"]);
    await channelPass(d, new Date());
    expect((await ctx.ownerDb.query("SELECT title, caption FROM channel_posts WHERE title = $1", [two[0]!.post.title])).rows).toEqual([{ title: two[0]!.post.title, caption: two[0]!.post.caption }]);
  });
  it("makes videos only in its hours, on a free PC, when few are ready, and not all night", async () => {
    await ctx.ownerDb.query("UPDATE channel_settings SET auto_make = true, make_from = 4, make_to = 9");
    const night = new Date(Date.now() + 86_400_000 * 2); night.setUTCHours(4, 30, 0, 0); // 5:30 or 6:30 in Luxembourg
    const day = new Date(night); day.setUTCHours(12);
    expect((await channelPass(deps, day)).making).toBeNull();
    idle = false;
    expect((await channelPass(deps, night)).making).toBeNull();
    expect(wrote).toBe(0);
    idle = true;
    await owner("POST", "/topics", { topic: "Why we slam doors" });
    expect((await channelPass(deps, night)).making).toBe("Why we slam doors");
    await Promise.all([...ownRenders]);
    // The second task's time is the database's own clock, so it is moved to the test's night.
    await ctx.ownerDb.query("UPDATE tasks SET created_at = $1 WHERE inputs->>'channel' = 'true'", [night]);
    expect((await channelPass(deps, later(night, 30))).making).toBeNull();
    expect((await channelPass(deps, later(night, 150))).making).not.toBeNull();
    await Promise.all([...ownRenders]);
    await ctx.ownerDb.query("UPDATE tasks SET created_at = $1 WHERE inputs->>'channel' = 'true'", [night]);
    expect((await channelPass(deps, later(night, 180))).making).toBeNull();
  });

  it("catches up by day after a missed night, only when the PC sits unused, a post is short and one a day", async () => {
    await ctx.ownerDb.query("DELETE FROM channel_posts; UPDATE tasks SET inputs = inputs - 'channel'; UPDATE channel_settings SET auto_make = true, make_from = 4, make_to = 9, days = '{1,2,3,4,5,6,7}'");
    const day = new Date(Date.now() + 86_400_000 * 3); day.setUTCHours(12, 0, 0, 0);
    await owner("POST", "/topics", { topic: "Why naps help" });
    away = false;
    expect((await channelPass(deps, day)).making).toBeNull();
    away = true;
    expect((await channelPass(deps, day)).making).toBe("Why naps help");
    await Promise.all([...ownRenders]);
    await ctx.ownerDb.query("UPDATE tasks SET created_at = $1 WHERE inputs->>'channel' = 'true'", [day]);
    await owner("POST", "/topics", { topic: "Why stairs beat lifts" });
    expect((await channelPass(deps, later(day, 180))).making).toBeNull();  // one a day
    away = false;
  });

  it("does not catch up for a posting moment too close to fill, when the later ones are planned", async () => {
    await ctx.ownerDb.query("DELETE FROM channel_posts; UPDATE tasks SET inputs = inputs - 'channel'; UPDATE channel_settings SET auto_make = true, make_from = 4, make_to = 9, days = '{1,2,3,4,5,6,7}', post_time = '18:00'");
    const day = new Date(Date.now() + 86_400_000 * 5); day.setUTCHours(12, 0, 0, 0);  // 13:00 in Luxembourg: today's 18:00 is 5 hours away
    const r = await owner("POST", "/posts", { taskId: await video(), version: 1 });
    await ctx.ownerDb.query("UPDATE channel_posts SET goes_at = $2 WHERE id = $1", [r.json().id, new Date(day.getTime() + 29 * 3_600_000)]);  // tomorrow's 18:00
    await owner("POST", "/topics", { topic: "Why we hum" });
    away = true;
    expect((await channelPass(deps, day)).making).toBeNull();
    away = false;
  });

  it("tells the owner when Buffer can't be used, and is quiet before it was ever set up", async () => {
    const titles = async () => (await townAlerts(ctx.db, ctx.config.STOP_FILE)).map((a) => a.title);
    expect((await titles()).filter((t) => /posted|channel|ready/i.test(t))).toEqual([]);
    broken = true;
    expect((await owner("POST", "/check")).json()).toMatchObject({ accounts: [], error: expect.stringMatching(/API key/) });
    expect(await titles()).toContain("Videos can't be posted");
    broken = false;
    await owner("POST", "/check");
    expect(await titles()).toEqual(expect.arrayContaining(["No video is ready for the channel"]));
    await owner("PUT", "/settings", { platforms: ["tiktok", "youtube"] });
    expect(await titles()).toContain("YouTube is not ready for posting");
  });
});

describe("ten titles, the strongest kept (30 Dec)", () => {
  const scenes = [{ narration: "Your eyes burn by four. Look out of the window for a breath." }];
  const ten = (titles: string[], pick: number) => ({ titles: titles.map((title) => ({ title, kind: "story" })), pick, caption: "Look up once. When did you last?", hashtags: ["eyes", "focus", "calm"] });
  it("keeps the picked title", () => {
    const t = checkedTexts(ten(["Why your eyes burn at four", "The window trick", "Stop staring"], 1), "Rest your eyes", scenes);
    expect(t?.title).toBe("The window trick");
  });
  it("falls back to the next fair title when the pick breaks a rule", () => {
    const t = checkedTexts(ten(["Koda knows why your eyes burn", "Your eyes burn after 9 minutes", "Why your eyes burn at four"], 0), "Rest your eyes", scenes);
    expect(t?.title).toBe("Why your eyes burn at four");
  });
  it("still reads a single title", () => {
    expect(checkedTexts({ title: "Why your eyes burn at four", caption: "Look up once. When did you last?", hashtags: ["eyes"] }, "Rest your eyes", scenes)?.title).toBe("Why your eyes burn at four");
  });
});

describe("a caption with the step in it (30 Dec)", () => {
  const scenes = [{ narration: "Tonight, write down three things for tomorrow." }];
  const post = (caption: string) => ({ title: "Write this down tonight", caption, hashtags: ["planning"] });
  const writer = (captions: string[]): ChannelWriter => { let i = 0; return { enabled: true, topics: async () => null, texts: async () => post(captions[Math.min(i++, captions.length - 1)]!) }; };
  const long = "Tonight, write down three things for tomorrow. What is your first one?";
  it("asks again when the caption is too short to help", async () => {
    expect((await writeTexts(writer(["Try it. What is yours?", long]), "Top three", scenes)).caption).toBe(long);
  });
  it("keeps a fair short caption when nothing longer comes", async () => {
    expect((await writeTexts(writer(["Try it. What is yours?"]), "Top three", scenes)).caption).toBe("Try it. What is yours?");
  });
});

describe("titles that are labels (30 Dec, first try with the real model)", () => {
  const scenes = [{ narration: "Tonight, write tomorrow's top three." }];
  const labels = ["curiosity gap", "number list", "high stakes", "story", "surprising outcome"];
  const post = (titles: string[], pick = 0) => ({ titles, pick, caption: "Tonight, write your top three. What is first?", hashtags: ["planning"] });
  it("never posts the name of a kind as the title", () => {
    expect(checkedTexts(post(labels, 1), "Top three", scenes)).toBeNull();
    expect(checkedTexts(post([...labels, "The list that saves your morning"], 1), "Top three", scenes)?.title).toBe("The list that saves your morning");
  });
  it("lets real titles with such words pass", () => {
    for (const t of ["The story your desk tells", "Your list is too long"]) expect(checkedTexts(post([t]), "Top three", scenes)?.title).toBe(t);
  });
});

describe("the ready scripts", () => {
  it("keep every rule of the channel", () => {
    expect(new Set(READY_SCRIPTS.map((x) => x.title.toLowerCase())).size).toBe(READY_SCRIPTS.length);
    for (const x of READY_SCRIPTS) {
      const said = x.scenes.map((s) => ({ heading: s.heading ?? "", narration: s.narration }));
      expect([x.title, checkedTexts(x.post, x.title, x.scenes)]).toEqual([x.title, x.post]);
      expect([x.title, lookFirst(x.post, x.scenes, 22_000), madeUpStats(said, ""), repeatedLines(said), looseEnding(said)]).toEqual([x.title, null, [], [], []]);
      expect(x.post.caption.length, x.title).toBeGreaterThanOrEqual(50);
      expect(wordCount(said), x.title).toBeGreaterThanOrEqual(54);
      expect(wordCount(said), x.title).toBeLessThanOrEqual(78);
      for (const s of said) expect([s.heading, s.heading.length <= 32]).toEqual([s.heading, true]);
    }
  });
});

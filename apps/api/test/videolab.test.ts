import { rmSync, writeFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isoSeconds, liftsFrom, pickRules, rulesText, runTrendStudy, tagRender, titleFeatures, type TrendVideo } from "../src/media/videolab.js";
import { setupResearchDepartment, type StaffResult } from "../src/setup-research.js";
import { lastAudit, login, setup, type TestCtx } from "./helpers.js";

/**
 * The Video Lab (joe, 16 Dec 2026): find what's trending, learn why it works,
 * try it, measure, keep what wins, drop what doesn't. No model calls.
 */
const STOP = `/tmp/rowjow-videolab-stop-${process.pid}`;
let ctx: TestCtx;
let cookie: string;
let staff: StaffResult;
const NOW = new Date("2026-12-16T12:00:00Z");

/** A fake YouTube Data API: 30 shorts per topic; winners ask questions with numbers, flops don't. */
function fakeYouTube(calls: string[]) {
  const vids = (topic: string) => [...Array(30).keys()].map((i) => ({
    id: `${topic.split(" ").map((w) => w[0]).join("")}vid${String(i).padStart(3, "0")}`,
    snippet: { title: i < 8 ? `Are you making these ${i + 2} trading mistakes?` : `My trading day vlog part ${String.fromCharCode(65 + i)}`, publishedAt: "2026-12-06T12:00:00Z", channelTitle: "Some channel" },
    statistics: { viewCount: String(i < 8 ? 2_000_000 - i * 1000 : 5000 + i), likeCount: "10", commentCount: "2" },
    contentDetails: { duration: i < 8 ? "PT24S" : i === 29 ? "PT4M" : "PT55S" },
  }));
  return (async (url: URL) => {
    calls.push(url.pathname);
    expect(url.searchParams.get("key")).toBe("yt-key");
    if (url.pathname.endsWith("/search")) {
      expect(url.searchParams.get("videoDuration")).toBe("short");
      return new Response(JSON.stringify({ items: vids(url.searchParams.get("q")!).map((v) => ({ id: { videoId: v.id } })) }));
    }
    const ids = url.searchParams.get("id")!.split(",");
    const all = [...vids("trading psychology"), ...vids("crypto trading tips"), ...vids("day trading mistakes"), ...vids("trading discipline")];
    return new Response(JSON.stringify({ items: all.filter((v) => ids.includes(v.id)) }));
  }) as unknown as typeof fetch;
}

async function render(title: string, hook: string, durationMs: number): Promise<{ task: string; version: number }> {
  const task = (await ctx.ownerDb.query<{ id: string }>("INSERT INTO tasks (title, requested_by, department_id, status) VALUES ($1, 'owner', $2, 'approved') RETURNING id", [title, staff.mediaId])).rows[0]!.id;
  await ctx.ownerDb.query(
    `INSERT INTO task_media_renders (task_id, agent_id, version, title, script, voice, script_hash, ok, duration_ms, format)
     VALUES ($1, $2, 1, $3, $4, 'af_heart', 'h', true, $5, 'vertical')`,
    [task, staff.agents.producer.id, title, JSON.stringify([{ heading: hook, bullets: [], narration: "x" }]), durationMs],
  );
  await tagRender(ctx.db, task, 1, hook, durationMs);
  return { task, version: 1 };
}

beforeAll(async () => {
  ctx = await setup(STOP);
  cookie = await login(ctx.app);
  staff = await setupResearchDepartment(ctx.ownerDb);
});
afterAll(async () => { rmSync(STOP, { force: true }); await ctx.close(); });

describe("Video Lab", () => {
  it("reads what a short's title and length show", () => {
    expect(titleFeatures("Are you making these 3 mistakes?", 24)).toEqual(["len_15_30", "hook_number", "hook_question", "hook_you", "title_short"]);
    expect(titleFeatures("Stop doing this before every trade #shorts", 50)).toEqual(["len_45_60", "hook_warning", "title_short"]);
    expect(titleFeatures("How I journal every single trade I take, step by step", 12)).toEqual(["len_under_15", "hook_how"]);
    expect(isoSeconds("PT45S")).toBe(45);
    expect(isoSeconds("PT1M2S")).toBe(62);
    expect(isoSeconds("nonsense")).toBeNull();
  });

  it("calls a rule promising when winners use it more often than flops, with smoothing", () => {
    const v = (id: string, title: string, viewsPerDay: number): TrendVideo => ({ videoId: id, topic: "t", title, channel: "", publishedAt: "", durationS: 30, views: 1, likes: null, comments: null, viewsPerDay });
    const { lifts, groups } = liftsFrom([v("a1", "Why 9 traders fail?", 900), v("a2", "Why 7 rules?", 800), ...[...Array(8).keys()].map((i) => v(`b${i}`, "my vlog", 10 - i))]);
    expect(groups.get("a1")).toBe("winner");
    expect(lifts.hook_question!.lift).toBeGreaterThan(2);
    expect(lifts.hook_question!.lift).toBeLessThan(10); // smoothing: 2 of 2 winners is strong, not infinite
  });

  it("studies trending shorts by public stats only, and stores the lift on each rule", async () => {
    const calls: string[] = [];
    const r = await runTrendStudy(ctx.db, { apiKey: "yt-key", stopFile: STOP, calledBy: "system:test", fetchImpl: fakeYouTube(calls), now: NOW });
    expect(r.ran).toBe(true);
    expect(r.videos).toBe(4 * 29); // the 4-minute video is not a short we can learn from
    expect(calls.filter((c) => c.endsWith("/search"))).toHaveLength(4);
    const rule = (await ctx.ownerDb.query<{ trend_lift: string; status: string }>("SELECT trend_lift, status FROM media_rules WHERE key = 'hook_question'")).rows[0]!;
    expect(Number(rule.trend_lift)).toBeGreaterThan(5);
    expect(rule.status).toBe("testing"); // trends only order what to test; our own results decide
    const audit = await lastAudit(ctx.ownerDb);
    expect(audit.action).toBe("media.trend_study");
    expect(JSON.stringify(audit)).not.toContain("yt-key");

    writeFileSync(STOP, "x");
    expect(await runTrendStudy(ctx.db, { apiKey: "yt-key", stopFile: STOP, calledBy: "system:test", fetchImpl: fakeYouTube([]), now: NOW })).toEqual({ ran: false, reason: "emergency stop is on" });
    rmSync(STOP);
  });

  it("asks the next video to test the most promising rules, never two of a kind, and no editing rule it can't do yet", async () => {
    const p = await pickRules(ctx.db);
    expect(p.follow).toEqual([]);
    expect(p.test).toHaveLength(2);
    expect(p.test.map((r) => r.kind)).not.toContain("edit");
    const styles = p.test.filter((r) => ["hook_question", "hook_warning", "hook_how"].includes(r.key));
    expect(styles.length).toBeLessThanOrEqual(1);
    expect(p.test[0]!.trend_lift).not.toBeNull();
    expect(rulesText(p)).toMatch(/Test these in this video/);
    // The Producer gets it in its brief.
  });

  it("keeps a rule that wins on our own videos and dumps one that loses, from joe's real numbers", async () => {
    const withQ = [await render("Q1", "Are you doing this?", 25_000), await render("Q2", "What is a stop loss?", 26_000), await render("Q3", "Is your journal lying?", 27_000)];
    const plain = [await render("P1", "Trading journal basics", 50_000), await render("P2", "Risk management basics", 52_000), await render("P3", "Position sizing basics", 55_000)];
    const tags = (await ctx.ownerDb.query<{ rule_key: string; role: string }>("SELECT rule_key, role FROM media_render_rules WHERE task_id = $1", [withQ[0]!.task])).rows;
    expect(tags).toContainEqual({ rule_key: "hook_question", role: "test" });
    expect(tags).toContainEqual({ rule_key: "len_15_30", role: "test" });

    const post = (v: { task: string; version: number }, pct: number, platform = "youtube") =>
      ctx.app.inject({ method: "POST", url: `/api/tasks/${v.task}/media/${v.version}/results`, headers: { cookie }, payload: { platform, views: 1200, avgViewPct: pct } });
    for (const v of withQ) expect((await post(v, 71)).statusCode).toBe(200);
    for (const v of plain.slice(0, 2)) await post(v, 38);
    const last = (await post(plain[2]!, 40)).json() as { ruleChanges: string[] };
    expect(last.ruleChanges.join("\n")).toMatch(/The hook is a question: testing -> keep \(watched [\d.]+ points longer/);
    expect(last.ruleChanges.join("\n")).toMatch(/45 to 60 seconds: testing -> dump/);

    // A newer reading replaces the old one for that platform; readings are never edited.
    await post(withQ[0]!, 69);
    await expect(ctx.ownerDb.query("UPDATE media_results SET views = 1")).rejects.toThrow();

    const lab = (await ctx.app.inject({ method: "GET", url: "/api/video-lab", headers: { cookie } })).json();
    expect(lab.rules.find((r: { key: string }) => r.key === "hook_question").status).toBe("keep");
    expect(lab.winners.length).toBeGreaterThan(0);
    expect(lab.videos.find((v: { title: string }) => v.title === "Q1").results[0]).toMatchObject({ platform: "youtube", avg_view_pct: 69 });

    // Kept rules are followed next time; dumped ones are left out.
    const p = await pickRules(ctx.db);
    expect(p.follow.map((r) => r.key)).toContain("hook_question");
    expect([...p.follow, ...p.test].map((r) => r.key)).not.toContain("len_45_60");
  });

  it("refuses a study without a key and results for an unknown video; agents can't reach it", async () => {
    delete process.env.YOUTUBE_API_KEY;
    expect((await ctx.app.inject({ method: "POST", url: "/api/video-lab/study", headers: { cookie } })).json().error).toBe("youtube_key_missing");
    expect((await ctx.app.inject({ method: "POST", url: "/api/tasks/00000000-0000-4000-8000-000000000000/media/1/results", headers: { cookie }, payload: { platform: "youtube", views: 1 } })).statusCode).toBe(404);
    const agent = await ctx.app.inject({ method: "GET", url: "/api/video-lab", headers: { authorization: `Bearer ${staff.agents.producer.token}` } });
    expect([401, 403]).toContain(agent.statusCode);
    const t = await ctx.app.inject({ method: "PUT", url: "/api/video-lab/topics", headers: { cookie }, payload: { topics: ["trading journal", "risk management"] } });
    expect(t.json()).toEqual({ topics: ["trading journal", "risk management"] });
  });
});

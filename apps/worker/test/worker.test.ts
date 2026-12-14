import { describe, expect, it } from "vitest";
import { runResearch } from "../src/research.js";
import { runReview } from "../src/review.js";
import type { StoredReport, StoredSource, TaskInfo, Town } from "../src/town.js";

/** A fake Town that records what the worker does; the model answers from a script. */
function fakeTown(writes: string[], reviewing = false) {
  const moves: string[] = [];
  const prompts: string[] = [];
  const sources: StoredSource[] = [];
  let stored: StoredReport | null = null;
  const task: TaskInfo = { id: "t", title: "Brief", purpose: "Why", acceptanceCriteria: "", status: reviewing ? "review" : "assigned", reviewing, reviewerOutcome: null };
  const town: Town = {
    myTasks: async () => [task],
    task: async () => task,
    move: async (_id, to, ro) => { moves.push(ro ? `${to}:${ro.verdict}` : to); },
    model: async (r) => {
      prompts.push(r.purpose);
      if (r.purpose === "plan") return { text: JSON.stringify({ questions: ["Q?"], queries: ["q"] }), costUsd: 0.01 };
      if (r.purpose === "pick sources") return { text: JSON.stringify({ read: [1, 2] }), costUsd: 0.01 };
      if (r.purpose === "audit review") return { text: JSON.stringify({ verdict: "accepted", notes: "Fine.", issues: [] }), costUsd: 0.02 };
      return { text: writes.shift() ?? "", costUsd: 0.05 };
    },
    search: async () => [1, 2].map((i) => ({ title: `T${i}`, url: `https://s${i}.example/`, snippet: "" })),
    fetch: async (_t, url) => {
      const s = { id: url, url, final_url: url, title: url, untrusted_text: `About ${url}. `.repeat(30) };
      sources.push(s);
      return { sourceId: url, url, finalUrl: url, title: url, truncated: false, untrustedText: s.untrusted_text };
    },
    sources: async () => sources,
    submitReport: async (_t, body) => (stored = { id: "r", version: 1, body_md: body, checks: { ok: true, problems: [] } }),
    report: async () => stored!,
  };
  return { town, moves, prompts, sources, setReport: (md: string) => { stored = { id: "r", version: 1, body_md: md, checks: { ok: true, problems: [] } }; } };
}

const GOOD = "# Answer\n\nThe first source says one thing about the question at length here [1]. The second source adds more on the same point [2].\n\n## Sources\n\n[1] One - https://s1.example/\n[2] Two - https://s2.example/\n";
const UNCITED = "# Answer\n\nA long claim with no citation at all, which the citation check must refuse to pass along.\n";

describe("research worker", () => {
  it("revises a draft that fails the citation check, then submits for review", async () => {
    const f = fakeTown([UNCITED, GOOD]);
    const out = await runResearch(f.town, "t");
    expect(f.prompts).toEqual(["plan", "pick sources", "write report", "revise report"]);
    expect(out.check?.ok).toBe(true);
    expect(f.moves.at(-1)).toBe("review");
  });

  it("gives up revising after two tries and lets the auditor decide", async () => {
    const f = fakeTown([UNCITED, UNCITED, UNCITED, GOOD]);
    const out = await runResearch(f.town, "t");
    expect(f.prompts.filter((p) => p.endsWith("report"))).toHaveLength(3);
    expect(out.check?.ok).toBe(false);
    expect(f.moves.at(-1)).toBe("review");
  });
});

describe("audit review", () => {
  it("sends back a report citing pages nobody fetched, without asking the model", async () => {
    const f = fakeTown([], true);
    f.setReport(GOOD);
    const r = await runReview(f.town, "t");
    expect(r.verdict).toBe("changes_requested");
    expect(f.prompts).toEqual([]);
    expect(f.moves).toEqual(["in_progress:changes_requested"]);
  });

  it("asks the model once the citations hold up, and approves on accept", async () => {
    const f = fakeTown([], true);
    await f.town.fetch("t", "https://s1.example/");
    await f.town.fetch("t", "https://s2.example/");
    f.setReport(GOOD);
    const r = await runReview(f.town, "t");
    expect(r.verdict).toBe("accepted");
    expect(f.prompts).toEqual(["audit review"]);
    expect(f.moves).toEqual(["approved:accepted"]);
  });
});

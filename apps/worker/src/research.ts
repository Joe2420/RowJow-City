import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { checkCitations, type CitationCheck } from "@rowjow/policy";
import { PICK_SCHEMA, PICK_SYSTEM, PLAN_SCHEMA, PLAN_SYSTEM, WRITE_SYSTEM, briefText as brief, sourceBlock, writeUserPrompt } from "./prompts.js";
import { TownError, type SearchHit, type TaskInfo, type Town } from "./town.js";

/**
 * The Research & Strategy workflow (Phase 5), as a LangGraph state machine:
 *
 *   start -> plan -> search -> pick -> read -> write -> check --ok--> submit
 *                                                 ^          |
 *                                                 +--revise--+ (at most twice)
 *
 * Every step goes through the Town gateway, so an emergency stop, a kill
 * switch or the budget cap ends the run at the next call.
 */

const MAX_SOURCES = 6;
const SOURCE_CHARS = 12_000;
const MAX_REVISIONS = 2;

const State = Annotation.Root({
  taskId: Annotation<string>,
  task: Annotation<TaskInfo | null>({ reducer: (_a, b) => b, default: () => null }),
  questions: Annotation<string[]>({ reducer: (_a, b) => b, default: () => [] }),
  queries: Annotation<string[]>({ reducer: (_a, b) => b, default: () => [] }),
  hits: Annotation<SearchHit[]>({ reducer: (_a, b) => b, default: () => [] }),
  picked: Annotation<SearchHit[]>({ reducer: (_a, b) => b, default: () => [] }),
  sources: Annotation<Array<{ n: number; url: string; title: string; text: string }>>({ reducer: (_a, b) => b, default: () => [] }),
  draft: Annotation<string>({ reducer: (_a, b) => b, default: () => "" }),
  check: Annotation<CitationCheck | null>({ reducer: (_a, b) => b, default: () => null }),
  revisions: Annotation<number>({ reducer: (_a, b) => b, default: () => 0 }),
  costUsd: Annotation<number>({ reducer: (a, b) => a + b, default: () => 0 }),
  log: Annotation<string[]>({ reducer: (a, b) => [...a, ...b], default: () => [] }),
  outcome: Annotation<string>({ reducer: (_a, b) => b, default: () => "" }),
});
type S = typeof State.State;

function parse<T>(text: string): T {
  return JSON.parse(text) as T;
}

export function researchGraph(town: Town) {
  const g = new StateGraph(State)
    .addNode("begin", async (s: S) => {
      const task = await town.task(s.taskId);
      if (task.status === "assigned") await town.move(s.taskId, "in_progress");
      return { task, log: [`Started "${task.title}".`] };
    })
    .addNode("plan", async (s: S) => {
      const r = await town.model({ taskId: s.taskId, purpose: "plan", system: PLAN_SYSTEM, user: brief(s.task!), maxTokens: 2000, effort: "low", jsonSchema: PLAN_SCHEMA as unknown as Record<string, unknown> });
      const p = parse<{ questions: string[]; queries: string[] }>(r.text);
      return { questions: p.questions.slice(0, 5), queries: p.queries.slice(0, 5), costUsd: r.costUsd, log: [`Planned ${p.queries.length} searches.`] };
    })
    .addNode("search", async (s: S) => {
      const seen = new Set<string>();
      const hits: SearchHit[] = [];
      for (const q of s.queries) {
        for (const h of await town.search(s.taskId, q, 6)) {
          if (seen.has(h.url)) continue;
          seen.add(h.url);
          hits.push(h);
        }
      }
      if (!hits.length) throw new Error("No search results: is SearXNG running?");
      return { hits: hits.slice(0, 30), log: [`Found ${hits.length} results.`] };
    })
    .addNode("pick", async (s: S) => {
      const list = s.hits.map((h, i) => `${i + 1}. ${h.title}\n   ${h.url}\n   ${h.snippet}`).join("\n");
      const r = await town.model({ taskId: s.taskId, purpose: "pick sources", system: PICK_SYSTEM, user: `${brief(s.task!)}\n\nSearch results:\n${list}`, maxTokens: 1000, effort: "low", jsonSchema: PICK_SCHEMA as unknown as Record<string, unknown> });
      const idx = parse<{ read: number[] }>(r.text).read.filter((n) => n >= 1 && n <= s.hits.length);
      const picked = [...new Set(idx)].slice(0, MAX_SOURCES + 2).map((n) => s.hits[n - 1]!);
      return { picked: picked.length ? picked : s.hits.slice(0, MAX_SOURCES), costUsd: r.costUsd };
    })
    .addNode("read", async (s: S) => {
      const sources: S["sources"] = [];
      const failed: string[] = [];
      for (const h of s.picked) {
        if (sources.length >= MAX_SOURCES) break;
        try {
          const page = await town.fetch(s.taskId, h.url);
          if (page.untrustedText.length < 300) continue; // empty or blocked pages are not evidence
          sources.push({ n: sources.length + 1, url: page.finalUrl, title: page.title || h.title, text: page.untrustedText });
        } catch (e) {
          // A refusal for policy, budget or stop reasons ends the run; a bad page is just skipped.
          if (e instanceof TownError && (e.status === 403 || e.status === 409)) throw e;
          failed.push(h.url);
        }
      }
      if (sources.length < 2) throw new Error(`Only ${sources.length} readable source(s); not enough to write a cited report.`);
      return { sources, log: [`Read ${sources.length} sources${failed.length ? `, ${failed.length} failed` : ""}.`] };
    })
    .addNode("write", async (s: S) => {
      const blocks = s.sources.map((x) => sourceBlock(x.n, x.title, x.url, x.text, SOURCE_CHARS)).join("\n\n");
      const ro = s.task!.reviewerOutcome;
      const user = writeUserPrompt(s.task!, s.questions, blocks, {
        auditorNotes: ro && ro.verdict !== "accepted" ? ro.notes : undefined,
        failedChecks: s.check && !s.check.ok ? s.check.problems : undefined,
        previousDraft: s.draft,
      });
      const r = await town.model({ taskId: s.taskId, purpose: s.check ? "revise report" : "write report", system: WRITE_SYSTEM, user, maxTokens: 8000, effort: "medium" });
      return { draft: r.text.trim(), costUsd: r.costUsd, revisions: s.check ? s.revisions + 1 : s.revisions };
    })
    .addNode("verify", async (s: S) => {
      const check = checkCitations(s.draft, s.sources.map((x) => x.url));
      return { check, log: [check.ok ? "Citation check passed." : `Citation check: ${check.problems.length} problem(s).`] };
    })
    .addNode("submit", async (s: S) => {
      const stored = await town.submitReport(s.taskId, s.draft);
      await town.move(s.taskId, "review");
      return { outcome: `Report v${stored.version} sent to Audit & Review.`, log: [`Submitted v${stored.version}; checks ${stored.checks.ok ? "pass" : "fail"}.`] };
    })
    .addEdge(START, "begin")
    .addEdge("begin", "plan")
    .addEdge("plan", "search")
    .addEdge("search", "pick")
    .addEdge("pick", "read")
    .addEdge("read", "write")
    .addEdge("write", "verify")
    // A draft that still fails after two revisions goes to review anyway, with its failed checks attached: the auditor decides.
    .addConditionalEdges("verify", (s: S) => (s.check!.ok || s.revisions >= MAX_REVISIONS ? "submit" : "write"), ["submit", "write"])
    .addEdge("submit", END);
  return g.compile();
}

export async function runResearch(town: Town, taskId: string) {
  const final = await researchGraph(town).invoke({ taskId }, { recursionLimit: 20 });
  return { outcome: final.outcome, costUsd: final.costUsd, log: final.log, check: final.check };
}

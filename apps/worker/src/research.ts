import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { checkCitations, type CitationCheck } from "@rowjow/policy";
import { PICK_SCHEMA, PICK_SYSTEM, PLAN_SCHEMA, PLAN_SYSTEM, WRITE_SYSTEM, briefText as brief, citedSources, earlierText, sourceBlock, writeUserParts } from "./prompts.js";
import { z } from "zod";
import { saveWork, savedWork } from "./saved.js";
import { TownError, type EarlierReport, type SearchHit, type TaskInfo, type Town } from "./town.js";

/**
 * The Research & Strategy workflow (Phase 5), as a LangGraph state machine:
 *
 *   start -> plan -> search -> pick -> read -> write -> check --ok--> submit
 *     |                                           ^ ^        |
 *     |                                           | +-revise-+ (at most twice)
 *     +-- sent back by the auditor ---------------+
 *
 * When the auditor sends a report back, the next round revises it from the
 * pages already read instead of planning, searching and reading again. The
 * same goes for a run that was cut off: the pages read and each paid draft are
 * saved with the task, and the next run goes on from there.
 * After MAX_REVIEW_ROUNDS reports the task stops and waits for the owner
 * rather than going round again. The Town also caps every task's calls and
 * spend (TASK_MAX_CALLS / TASK_MAX_USD), whatever this loop does.
 *
 * Every step goes through the Town gateway, so an emergency stop, a kill
 * switch or the budget cap ends the run at the next call.
 */

export const MAX_SOURCES = 6;
const SOURCE_CHARS = 12_000;
const MAX_REVISIONS = 2;
/** Reports the auditor may send back before the task is handed to the owner instead. */
export const MAX_REVIEW_ROUNDS = 3;

const State = Annotation.Root({
  taskId: Annotation<string>,
  task: Annotation<TaskInfo | null>({ reducer: (_a, b) => b, default: () => null }),
  questions: Annotation<string[]>({ reducer: (_a, b) => b, default: () => [] }),
  queries: Annotation<string[]>({ reducer: (_a, b) => b, default: () => [] }),
  earlier: Annotation<EarlierReport[]>({ reducer: (_a, b) => b, default: () => [] }),
  hits: Annotation<SearchHit[]>({ reducer: (_a, b) => b, default: () => [] }),
  picked: Annotation<SearchHit[]>({ reducer: (_a, b) => b, default: () => [] }),
  sources: Annotation<Array<{ n: number; url: string; title: string; text: string }>>({ reducer: (_a, b) => b, default: () => [] }),
  draft: Annotation<string>({ reducer: (_a, b) => b, default: () => "" }),
  check: Annotation<CitationCheck | null>({ reducer: (_a, b) => b, default: () => null }),
  /** The draft was written in this round (not the one the auditor sent back). */
  written: Annotation<boolean>({ reducer: (_a, b) => b, default: () => false }),
  revisions: Annotation<number>({ reducer: (_a, b) => b, default: () => 0 }),
  costUsd: Annotation<number>({ reducer: (a, b) => a + b, default: () => 0 }),
  log: Annotation<string[]>({ reducer: (a, b) => [...a, ...b], default: () => [] }),
  outcome: Annotation<string>({ reducer: (_a, b) => b, default: () => "" }),
});
type S = typeof State.State;

const KIND = "research";
/** Only this much of a page is ever used, so only this much is saved. */
const shorten = (x: S["sources"][number]) => ({ ...x, text: x.text.slice(0, SOURCE_CHARS + 1) });
const Saved = z.object({
  questions: z.array(z.string()), draft: z.string(), revisions: z.number(), written: z.boolean().default(false),
  sources: z.array(z.object({ n: z.number(), url: z.string(), title: z.string(), text: z.string() })).min(2),
});
const readSaved = (x: unknown) => Saved.safeParse(x).data ?? null;

function parse<T>(text: string): T {
  return JSON.parse(text) as T;
}

export function researchGraph(town: Town) {
  const g = new StateGraph(State)
    .addNode("begin", async (s: S) => {
      const task = await town.task(s.taskId);
      if (task.status === "assigned") await town.move(s.taskId, "in_progress");
      const kept = readSaved(await savedWork(town, s.taskId, KIND));
      if (kept) return { task, ...kept, log: [`Going on from ${kept.draft ? "the saved draft" : `the ${kept.sources.length} pages already read`} of "${task.title}".`] };
      if (task.reviewerOutcome?.verdict !== "changes_requested") return { task, log: [`Started "${task.title}".`] };
      // Sent back by the auditor: revise the last report from the pages already read.
      const last = await town.report(s.taskId).catch(() => null);
      if (!last) return { task, log: [`Started "${task.title}".`] };
      // The cap is on the auditor's send-backs; a redo the owner asked for always gets its round
      // (the Town's per-task allowance, which resets on the owner's move, still bounds it).
      const fromOwner = task.reviewerOutcome.notes?.startsWith("From the owner:") ?? false;
      if (last.version >= MAX_REVIEW_ROUNDS && !fromOwner) {
        throw new Error(
          `The auditor sent the report back ${last.version} times, so it stopped instead of going round again. ` +
            `Report v${last.version} and the auditor's notes are on the task: accept it, edit the brief, or send the task back to "ready" for another try.`,
        );
      }
      const stored = await town.sources(s.taskId);
      const cited = citedSources(last.body_md, stored);
      const sources: S["sources"] = cited.map(({ n, url, source }) => ({ n, url, title: source.title, text: source.untrusted_text }));
      // Pages read earlier but not cited may still help: add them after the cited ones, numbered on.
      let next = Math.max(0, ...sources.map((x) => x.n)) + 1;
      const seen = new Set(cited.flatMap((c) => [c.source.url, c.source.final_url]));
      for (const x of stored) {
        if (sources.length >= MAX_SOURCES) break;
        if (seen.has(x.url) || seen.has(x.final_url) || x.untrusted_text.length < 300) continue;
        seen.add(x.url).add(x.final_url);
        sources.push({ n: next++, url: x.final_url, title: x.title, text: x.untrusted_text });
      }
      if (sources.length < 2) return { task, log: [`Started "${task.title}" again (too few saved pages to revise from).`] };
      return { task, sources, draft: last.body_md, log: [`Revising report v${last.version} from ${sources.length} pages already read (round ${last.version + 1} of ${MAX_REVIEW_ROUNDS}).`] };
    })
    .addNode("plan", async (s: S) => {
      // Only a help: without it the research goes on as usual.
      const earlier = await town.earlier(s.taskId).catch(() => []);
      const r = await town.model({ taskId: s.taskId, purpose: "plan", system: PLAN_SYSTEM, user: brief(s.task!) + earlierText(earlier), maxTokens: 2000, effort: "low", jsonSchema: PLAN_SCHEMA as unknown as Record<string, unknown> });
      const p = parse<{ questions: string[]; queries: string[] }>(r.text);
      return { questions: p.questions.slice(0, 5), queries: p.queries.slice(0, 5), earlier, costUsd: r.costUsd, log: [`Planned ${p.queries.length} searches${earlier.length ? `, starting from ${earlier.length} earlier report${earlier.length === 1 ? "" : "s"}` : ""}.`] };
    })
    .addNode("search", async (s: S) => {
      const seen = new Set<string>();
      const hits: SearchHit[] = [];
      for (const e of s.earlier) {
        for (const x of e.sources) {
          if (seen.has(x.url)) continue;
          seen.add(x.url);
          hits.push({ title: x.title, url: x.url, snippet: `Cited in the Town's earlier report ${JSON.stringify(e.title)} (${e.date}).` });
        }
      }
      const known = hits.length;
      for (const q of s.queries) {
        for (const h of await town.search(s.taskId, q, 6)) {
          if (seen.has(h.url)) continue;
          seen.add(h.url);
          hits.push(h);
        }
      }
      if (hits.length === known) throw new Error("No search results: is SearXNG running?");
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
      // All at the same time (they are different sites); a spare page is only read for one that was no use.
      for (let next = 0; next < s.picked.length && sources.length < MAX_SOURCES;) {
        const batch = s.picked.slice(next, next + MAX_SOURCES - sources.length);
        next += batch.length;
        const pages = await Promise.allSettled(batch.map((h) => town.fetch(s.taskId, h.url)));
        for (const [i, p] of pages.entries()) {
          const h = batch[i]!;
          if (p.status === "rejected") {
            // A refusal for policy, budget or stop reasons ends the run; a bad page is just skipped.
            if (p.reason instanceof TownError && (p.reason.status === 403 || p.reason.status === 409)) throw p.reason;
            failed.push(h.url);
          } else if (p.value.untrustedText.length >= 300) { // empty or blocked pages are not evidence
            sources.push({ n: sources.length + 1, url: p.value.finalUrl, title: p.value.title || h.title, text: p.value.untrustedText });
          }
        }
      }
      if (sources.length < 2) throw new Error(`Only ${sources.length} readable source(s); not enough to write a cited report.`);
      await saveWork(town, s.taskId, KIND, `${sources.length} pages read`, { questions: s.questions, sources: sources.map(shorten), draft: "", revisions: 0 });
      return { sources, log: [`Read ${sources.length} sources${failed.length ? `, ${failed.length} failed` : ""}.`] };
    })
    .addNode("write", async (s: S) => {
      const blocks = s.sources.map((x) => sourceBlock(x.n, x.title, x.url, x.text, SOURCE_CHARS)).join("\n\n");
      const ro = s.task!.reviewerOutcome;
      const parts = writeUserParts(s.task!, s.questions, blocks, {
        auditorNotes: ro && ro.verdict !== "accepted" ? ro.notes : undefined,
        failedChecks: s.check && !s.check.ok ? s.check.problems : undefined,
        previousDraft: s.draft,
      });
      const r = await town.model({ taskId: s.taskId, purpose: s.check || s.draft ? "revise report" : "write report", system: WRITE_SYSTEM, user: parts.stable + parts.rest, cacheChars: parts.stable.length, maxTokens: 8000, effort: "medium" });
      const draft = r.text.trim();
      const revisions = s.check ? s.revisions + 1 : s.revisions;
      if (draft) await saveWork(town, s.taskId, KIND, "Draft written", { questions: s.questions, sources: s.sources.map(shorten), draft, revisions, written: true });
      return { draft, costUsd: r.costUsd, revisions, written: true };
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
    .addConditionalEdges("begin", (s: S) => (s.written ? "verify" : s.sources.length ? "write" : "plan"), ["verify", "write", "plan"])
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

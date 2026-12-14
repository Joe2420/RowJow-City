import { checkCitations } from "@rowjow/policy";
import { REVIEW_SCHEMA, REVIEW_SYSTEM, reviewUserPrompt, sourceBlock } from "./prompts.js";
import type { Town } from "./town.js";

export interface ReviewResult { verdict: "accepted" | "changes_requested" | "rejected"; notes: string; issues: string[]; costUsd: number }

/**
 * Independent review by the Audit & Review office. The deterministic
 * citation check runs first: a report that cites pages nobody fetched never
 * passes, whatever the model thinks.
 */
export async function runReview(town: Town, taskId: string): Promise<ReviewResult> {
  const task = await town.task(taskId);
  if (!task.reviewing) throw new Error("This task is not waiting for review by this auditor.");
  const report = await town.report(taskId);
  const sources = await town.sources(taskId);
  const check = checkCitations(report.body_md, sources.flatMap((s) => [s.url, s.final_url]));

  let result: ReviewResult;
  if (!check.ok) {
    result = { verdict: "changes_requested", notes: "The citation check failed, so the report goes back to the researcher.", issues: check.problems, costUsd: 0 };
  } else {
    // Number sources in the order the report lists them, so [n] lines up.
    const order = [...report.body_md.matchAll(/^\s*[-*]?\s*\[(\d{1,3})\][^\n]*?(https?:\/\/\S+)/gm)].map((m) => ({ n: Number(m[1]), url: m[2]!.replace(/[).,;>]+$/, "") }));
    const blocks = order
      .map(({ n, url }) => {
        const s = sources.find((x) => x.final_url === url || x.url === url);
        return s ? sourceBlock(n, s.title, url, s.untrusted_text, 12_000) : null;
      })
      .filter(Boolean)
      .join("\n\n");
    const user = reviewUserPrompt(task, report.body_md, blocks);
    const r = await town.model({ taskId, purpose: "audit review", system: REVIEW_SYSTEM, user, maxTokens: 4000, effort: "medium", jsonSchema: REVIEW_SCHEMA as unknown as Record<string, unknown> });
    const v = JSON.parse(r.text) as Omit<ReviewResult, "costUsd">;
    result = { ...v, costUsd: r.costUsd };
  }

  const notes = [result.notes, ...result.issues.map((i) => `- ${i}`)].join("\n").slice(0, 3900);
  const to = result.verdict === "accepted" ? "approved" : result.verdict === "rejected" ? "rejected" : "in_progress";
  await town.move(taskId, to, { verdict: result.verdict, notes });
  return result;
}

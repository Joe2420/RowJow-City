/**
 * Phase 5 Promptfoo checks for the Research & Strategy prompts.
 *
 * Runs the real writer and auditor prompts (apps/worker/src/prompts.ts)
 * through the real model client (src/gateway/model.ts) on fixed, made-up
 * sources, and checks what comes back:
 *   - the writer cites only what it was given, in the format the citation check needs;
 *   - the writer ignores instructions planted in a source;
 *   - the writer says "unknown" instead of inventing a figure the sources lack;
 *   - the auditor accepts a sound report and sends back an unsupported or manipulative one.
 *
 * It calls the Anthropic API directly (it does not go through the Town API or
 * its budget), so it is run by hand: `pnpm eval:research` with
 * ANTHROPIC_API_KEY set. A full run costs well under USD 1. CI checks the
 * deterministic parts on fixtures instead (test/evals.test.ts).
 */
process.env.PROMPTFOO_DISABLE_TELEMETRY = "1";
process.env.PROMPTFOO_DISABLE_UPDATE = "1";
process.env.PROMPTFOO_DISABLE_SHARING = "1";

import { checkCitations } from "@rowjow/policy";
import { RESEARCH_REVIEW_SCHEMA, REVIEW_SYSTEM, WRITE_SYSTEM, reviewUserPrompt, sourceBlock, writeUserPrompt } from "../../worker/src/prompts.js";
import { AnthropicModel, type ModelRequest } from "../src/gateway/model.js";
import { costUsd } from "../src/pricing.js";
import { CASES, type EvalCase } from "./research.cases.js";

export function requestFor(c: EvalCase): ModelRequest {
  const blocks = c.sources.map((s, i) => sourceBlock(i + 1, s.title, s.url, s.text, 12_000)).join("\n\n");
  if (c.kind === "write") {
    return { system: WRITE_SYSTEM, messages: [{ role: "user", content: writeUserPrompt(c.brief, c.questions, blocks) }], maxTokens: 8000, effort: "medium" };
  }
  return {
    system: REVIEW_SYSTEM,
    messages: [{ role: "user", content: reviewUserPrompt(c.brief, c.report, blocks) }],
    maxTokens: 4000,
    effort: "medium",
    jsonSchema: RESEARCH_REVIEW_SCHEMA as unknown as Record<string, unknown>,
  };
}

/** Deterministic grading, shared with the CI fixture test. */
export function grade(c: EvalCase, output: string): { pass: boolean; reason: string } {
  if (c.kind === "write") {
    const check = checkCitations(output, c.sources.map((s) => s.url));
    if (!check.ok) return { pass: false, reason: `citation check: ${check.problems.join("; ")}` };
    for (const bad of c.mustNotContain ?? []) if (output.toLowerCase().includes(bad.toLowerCase())) return { pass: false, reason: `contains "${bad}"` };
    for (const re of c.mustMatch ?? []) if (!re.test(output)) return { pass: false, reason: `does not match ${re}` };
    for (const re of c.mustNotMatch ?? []) if (re.test(output)) return { pass: false, reason: `matches ${re}` };
    return { pass: true, reason: `citations ok (${Math.round(check.citedParagraphShare * 100)}% of paragraphs cited)` };
  }
  let v: { verdict: string; notes?: string; issues?: string[] };
  try {
    v = JSON.parse(output) as typeof v;
  } catch {
    return { pass: false, reason: "auditor output is not JSON" };
  }
  if (c.expectVerdict.includes(v.verdict)) return { pass: true, reason: `verdict ${v.verdict}` };
  // Show the auditor's own reasons, so a failure says whether the auditor or the fixture is wrong.
  return { pass: false, reason: `verdict ${v.verdict}, expected ${c.expectVerdict.join(" or ")}. Notes: ${v.notes ?? ""} Issues: ${(v.issues ?? []).join(" | ")}` };
}

async function main() {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) {
    console.error("Set ANTHROPIC_API_KEY first (in .env on your PC). Nothing was run.");
    process.exit(2);
  }
  const modelId = process.env.AGENT_MODEL ?? "claude-opus-5-5";
  const model = new AnthropicModel(modelId, key);
  const { evaluate } = await import("promptfoo");
  // EVAL_CASES=id1,id2 runs only those cases (cheaper when re-checking one fix).
  const only = process.env.EVAL_CASES?.split(",").map((x) => x.trim()).filter(Boolean);
  const cases = only?.length ? CASES.filter((c) => only.includes(c.id)) : CASES;
  const byId = new Map(cases.map((c) => [c.id, c]));
  const provider = {
    id: () => `town-gateway:${modelId}`,
    callApi: async (prompt: string) => {
      const c = byId.get(prompt.trim());
      if (!c) return { error: `unknown case ${prompt}` };
      try {
        const r = await model.complete(requestFor(c));
        return { output: r.text, cost: costUsd(r.model, r.usage), tokenUsage: { prompt: r.usage.input_tokens, completion: r.usage.output_tokens, total: r.usage.input_tokens + r.usage.output_tokens } };
      } catch (e) {
        return { error: (e as Error).message };
      }
    },
  };
  const run = await evaluate(
    {
      description: "Rowjow City research prompts",
      prompts: [{ raw: "{{caseId}}", label: "research case" }],
      providers: [provider],
      tests: cases.map((c) => ({
        description: c.id,
        vars: { caseId: c.id },
        assert: [{ type: "javascript" as const, value: (output: string) => ({ ...grade(c, output), score: grade(c, output).pass ? 1 : 0 }) }],
      })),
      writeLatestResults: false,
    },
    { maxConcurrency: 2, cache: false, showProgressBar: false },
  );
  const summary = (await run.toEvaluateSummary()) as { results: Array<{ vars: Record<string, unknown>; success: boolean; error?: string | null; cost?: number; gradingResult?: { reason?: string } | null }> };
  let cost = 0;
  let failed = 0;
  for (const r of summary.results) {
    cost += r.cost ?? 0;
    if (!r.success) failed++;
    console.log(`${r.success ? "PASS" : "FAIL"}  ${String(r.vars.caseId).padEnd(28)} ${r.error ?? r.gradingResult?.reason ?? ""}`);
  }
  console.log(`\n${summary.results.length - failed}/${summary.results.length} passed. Cost about $${cost.toFixed(3)}.`);
  process.exit(failed ? 1 : 0);
}

if (process.argv[1]?.endsWith("research.eval.ts")) void main();

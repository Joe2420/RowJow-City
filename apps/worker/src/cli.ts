import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { runResearch } from "./research.js";
import { runReview } from "./review.js";
import { townClient, TownError } from "./town.js";

/**
 * pnpm agents:run: does all waiting work once and exits. The Researcher
 * works its assigned tasks, then the Auditor reviews what is in review.
 * Paperclip heartbeats will later call this same command inside the
 * sandbox; for now joe runs it by hand.
 */
let root = process.cwd();
while (!existsSync(path.join(root, "pnpm-workspace.yaml")) && path.dirname(root) !== root) root = path.dirname(root);
const file = path.join(root, ".rowjow", "agents.json");
if (!existsSync(file)) {
  console.error("No agent keys found. Run `pnpm agents:setup` first.");
  process.exit(1);
}
const cfg = JSON.parse(readFileSync(file, "utf8")) as { apiUrl: string; researcher: { token: string }; auditor: { token: string } };
const apiUrl = process.env.TOWN_API ?? cfg.apiUrl;
const only = process.argv[2]; // optional task id

const researcher = townClient(apiUrl, cfg.researcher.token);
const auditor = townClient(apiUrl, cfg.auditor.token);
let total = 0;

function explain(e: unknown): string {
  if (e instanceof TownError) {
    if (e.code === "budget_exhausted") return "Stopped: the monthly model budget (USD 15) would be exceeded.";
    if (e.code === "emergency_stop") return "Stopped: the emergency stop or a kill switch is on.";
    if (e.code === "model_failed") return `The model call failed: ${e.message}`;
  }
  return (e as Error).message;
}

try {
  for (const t of await researcher.myTasks()) {
    if (only && t.id !== only) continue;
    console.log(`Researcher: working on "${t.title}"...`);
    try {
      const r = await runResearch(researcher, t.id);
      total += r.costUsd;
      for (const line of r.log) console.log(`  ${line}`);
      console.log(`  ${r.outcome} Cost: $${r.costUsd.toFixed(4)}`);
    } catch (e) {
      console.error(`  ${explain(e)}`);
      process.exitCode = 1;
    }
  }
  for (const t of await auditor.myTasks()) {
    if (only && t.id !== only) continue;
    console.log(`Auditor: reviewing "${t.title}"...`);
    try {
      const r = await runReview(auditor, t.id);
      total += r.costUsd;
      console.log(`  Verdict: ${r.verdict}. ${r.notes}`);
      for (const i of r.issues) console.log(`  - ${i}`);
    } catch (e) {
      console.error(`  ${explain(e)}`);
      process.exitCode = 1;
    }
  }
  console.log(total ? `Done. Model cost this run: $${total.toFixed(4)}.` : "Nothing waiting.");
} catch (e) {
  const offline = e instanceof TypeError && /fetch failed/.test(String(e.message));
  console.error(offline ? `The Town API is not reachable at ${apiUrl}. Is \`pnpm dev\` running?` : explain(e));
  process.exitCode = 1;
}

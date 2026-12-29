import { loadAgents, loadDepartmentAgents } from "./agents-config.js";
import { townClient } from "./town.js";
import { departmentPass } from "./serve.js";
import { explain, workPass } from "./work.js";

/**
 * pnpm agents:run: does all waiting work once and exits. `pnpm dev` also
 * runs `agents:serve`, which does the same whenever work appears.
 */
const cfg = loadAgents();
if (!cfg) {
  console.error("No agent keys found. Run `pnpm agents:setup` first.");
  process.exit(1);
}
const apiUrl = process.env.TOWN_API ?? cfg.apiUrl;
const only = process.argv[2]; // optional task id

try {
  // Hired agents first, so the Auditor sees what they hand in during the same run.
  const say = (l: string) => console.log(l);
  const hired = only ? null : await departmentPass(loadDepartmentAgents().map((a) => ({ name: a.name, town: townClient(apiUrl, a.token) })), say);
  const r = await workPass(townClient(apiUrl, cfg.researcher.token), townClient(apiUrl, cfg.auditor.token), (l) => console.log(l), { ...(only ? { only } : { chief: cfg.chief ? townClient(apiUrl, cfg.chief.token) : null }), engineer: cfg.engineer ? townClient(apiUrl, cfg.engineer.token) : null, engineer2: cfg.engineer2 ? townClient(apiUrl, cfg.engineer2.token) : null, engineer3: cfg.engineer3 ? townClient(apiUrl, cfg.engineer3.token) : null, producer: cfg.producer ? townClient(apiUrl, cfg.producer.token) : null, paperTrader: cfg.paperTrader ? townClient(apiUrl, cfg.paperTrader.token) : null, analyst: cfg.analyst ? townClient(apiUrl, cfg.analyst.token) : null });
  if (hired) { r.did += hired.did; r.costUsd += hired.costUsd; }
  if (r.halted) process.exitCode = 1;
  console.log(r.did ? `Done. Model cost this run: $${r.costUsd.toFixed(4)}.` : "Nothing waiting.");
} catch (e) {
  const offline = e instanceof TypeError && /fetch failed/.test(String(e.message));
  console.error(offline ? `The Town API is not reachable at ${apiUrl}. Is \`pnpm dev\` running?` : explain(e));
  process.exitCode = 1;
}

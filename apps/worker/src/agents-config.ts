import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export interface AgentsConfig { apiUrl: string; researcher: { token: string }; auditor: { token: string }; chief?: { token: string }; engineer?: { token: string }; engineer2?: { token: string }; engineer3?: { token: string }; producer?: { token: string }; paperTrader?: { token: string }; analyst?: { token: string } }

/** The repository root, found from the current folder. */
export function repoRoot(): string {
  let root = process.cwd();
  while (!existsSync(path.join(root, "pnpm-workspace.yaml")) && path.dirname(root) !== root) root = path.dirname(root);
  return root;
}

/** Agent keys written by `pnpm agents:setup`, or null if there are none yet. */
export function loadAgents(): AgentsConfig | null {
  const file = path.join(repoRoot(), ".rowjow", "agents.json");
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, "utf8")) as AgentsConfig;
}

/** Agents the owner hired in the console for departments of their own. The Town API writes this file; it can change at any time. */
export function loadDepartmentAgents(): Array<{ id: string; name: string; token: string }> {
  const file = process.env.STAFF_KEYS_FILE || path.join(repoRoot(), ".rowjow", "department-agents.json");
  if (!existsSync(file)) return [];
  return Object.entries(JSON.parse(readFileSync(file, "utf8")) as Record<string, { name: string; token: string }>).map(([id, a]) => ({ id, ...a }));
}

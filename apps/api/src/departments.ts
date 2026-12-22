import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type pg from "pg";
import { recordAudit } from "./audit.js";
import { newToken, sha256Hex } from "./auth.js";
import type { Queryable } from "./db.js";

/**
 * Departments the owner adds, changes, staffs and closes himself. The
 * built-in ones have work of their own in the Town's code, found by name, so
 * they keep their name, their own agents and can't be closed.
 */
export const BUILT_IN: ReadonlySet<string> = new Set([
  "Research and Strategy", "Software and Engineering", "Video and Media", "Trading OS", "Trading Lab", "Finance and Operations",
]);
/** Plots the 3D town has (apps/web/src/town/layout.ts): beside the avenues, and houses in one village. */
export const MAX_TOP = 10;
export const MAX_HOUSES = 18;

const HIRED = "hire:department";
/** What a hired agent may do: the same as the Researcher, inside its own department. */
const GRANTS = [
  { capability: "model.invoke", scope: "anthropic" }, { capability: "web.search", scope: null }, { capability: "web.fetch", scope: null },
  { capability: "task.update", scope: "department" }, { capability: "doc.draft", scope: "department" },
] as const;

/** Agent keys the worker reads (apps/worker/src/agents-config.ts): git-ignored, readable only by the owner. */
export function staffKeysFile(configured?: string): string {
  if (configured) return configured;
  let root = process.cwd();
  while (!existsSync(path.join(root, "pnpm-workspace.yaml")) && path.dirname(root) !== root) root = path.dirname(root);
  return path.join(root, ".rowjow", "department-agents.json");
}

type Keys = Record<string, { name: string; token: string }>;

function writeKeys(file: string, keys: Keys): void {
  mkdirSync(path.dirname(file), { recursive: true });
  // Written aside and moved, so the worker never reads half a file.
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(keys, null, 2), { mode: 0o600 });
  try { chmodSync(tmp, 0o600); } catch { /* Windows ignores POSIX modes */ }
  renameSync(tmp, file);
}

async function issueKey(db: Queryable, agentId: string, via: string): Promise<string> {
  await db.query("UPDATE agent_tokens SET revoked_at = now() WHERE agent_id = $1 AND revoked_at IS NULL", [agentId]);
  const token = newToken("rja");
  await db.query("INSERT INTO agent_tokens (token_hash, agent_id) VALUES ($1, $2)", [sha256Hex(token), agentId]);
  await recordAudit(db, { actorType: "system", action: "agent.token.issue", targetType: "agent", targetId: agentId, args: { via }, outcome: "succeeded" });
  return token;
}

/** Hires a department's agent and hands its key to the worker. The key itself is never returned or logged. */
export async function hireFor(tx: pg.PoolClient, ownerId: string, dept: { id: string; name: string; purpose: string }, b: { name?: string | undefined; mission?: string | undefined }, file: string): Promise<{ id: string; name: string }> {
  const name = b.name || `${dept.name} specialist`.slice(0, 100);
  const mission = b.mission || `Does the work of ${dept.name}: ${dept.purpose || "answers its tasks"} Works from pages it has read and hands in short, cited reports.`;
  const id = (await tx.query<{ id: string }>(
    "INSERT INTO agents (display_name, department_id, role, mission, status, created_by) VALUES ($1, $2, 'specialist', $3, 'active', $4) RETURNING id",
    [name, dept.id, mission.slice(0, 4000), `owner:${ownerId}`])).rows[0]!.id;
  for (const g of GRANTS) {
    await tx.query("INSERT INTO permission_grants (agent_id, capability, scope_type, scope_id, granted_by) VALUES ($1, $2, $3, $4, $5)",
      [id, g.capability, g.scope === "anthropic" ? "provider" : g.scope, g.scope === "anthropic" ? "anthropic" : g.scope === "department" ? dept.id : null, HIRED]);
  }
  const token = await issueKey(tx, id, HIRED);
  await recordAudit(tx, { actorType: "owner", actorId: ownerId, action: "department.hire", targetType: "department", targetId: dept.id, args: { agentId: id, name, capabilities: GRANTS.map((g) => g.capability) }, outcome: "succeeded" });
  // Last, so a file that can't be written undoes the hire.
  writeKeys(file, { ...(existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) as Keys : {}), [id]: { name, token } });
  return { id, name };
}

/** New keys for every hired agent that hasn't been retired (part of `pnpm agents:setup`). */
export async function renewStaffKeys(db: Queryable, file: string): Promise<string[]> {
  const hired = (await db.query<{ id: string; display_name: string }>(
    "SELECT id, display_name FROM agents a WHERE status <> 'retired' AND EXISTS (SELECT 1 FROM permission_grants g WHERE g.agent_id = a.id AND g.granted_by = $1) ORDER BY created_at", [HIRED])).rows;
  if (!hired.length && !existsSync(file)) return [];
  const keys: Keys = {};
  for (const a of hired) keys[a.id] = { name: a.display_name, token: await issueKey(db, a.id, "agents:setup") };
  writeKeys(file, keys);
  return hired.map((a) => a.display_name);
}

/** What still has to end before a department can close, in plain words. */
export async function stillInUse(tx: pg.PoolClient, id: string): Promise<string[]> {
  const r = (await tx.query<{ tasks: number; projects: number; houses: number }>(
    `SELECT (SELECT count(*)::int FROM tasks WHERE department_id = $1 AND status NOT IN ('completed','approved','rejected','cancelled','archived')) AS tasks,
            (SELECT count(*)::int FROM projects WHERE department_id = $1 AND status IN ('proposed','active','paused')) AS projects,
            (SELECT count(*)::int FROM departments WHERE parent_id = $1 AND status <> 'archived') AS houses`, [id])).rows[0]!;
  const n = (k: number, what: string) => (k ? [`${k} ${what}${k === 1 ? "" : "s"}`] : []);
  return [...n(r.tasks, "open task"), ...n(r.projects, "project"), ...n(r.houses, "house")];
}

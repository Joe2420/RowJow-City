import type pg from "pg";
import { recordAudit } from "./audit.js";
import type { Db } from "./db.js";
import { REVIEWS, WRITING_PURPOSES } from "./lessons.js";

/**
 * The owner's own instructions for one agent, on top of the built-in ones. The gateway
 * adds them to the agent's steps, so an agent can neither skip nor change them. Each
 * text is a version that is never rewritten: the owner compares how the work did with
 * each one and goes back when an older one was better. They change how work is done,
 * never what an agent may do: the policy engine doesn't read them.
 */
export const MAX_CHARS = 2000;
/** Reviewed tasks on both sides before two versions are compared, and the gap that counts as clear. */
export const ENOUGH_TASKS = 5;
const CLEAR_GAP = 0.2;

export interface Instructions {
  own: { id: string; no: number; text: string } | null;
  /** On a review: what the owner asked of the author, so the Auditor doesn't hold it against the work. */
  author: string | null;
}

export async function instructionsFor(db: Db, agentId: string, taskId: string | undefined, reviewing: boolean): Promise<Instructions> {
  const own = (await db.query<{ id: string; no: number; text: string }>(
    "SELECT v.id, v.version_no AS no, v.system_instructions AS text FROM agents a JOIN agent_versions v ON v.id = a.current_version_id WHERE a.id = $1", [agentId])).rows[0] ?? null;
  const author = taskId && reviewing ? (await db.query<{ text: string }>(
    `SELECT v.system_instructions AS text FROM (SELECT author_id FROM task_reports WHERE task_id = $1 ORDER BY version DESC LIMIT 1) r
       JOIN agents a ON a.id = r.author_id JOIN agent_versions v ON v.id = a.current_version_id`, [taskId])).rows[0]?.text ?? null : null;
  return { own, author };
}

export function withInstructions(system: string, i: Instructions): string {
  let out = system;
  if (i.own) out += `\n\nStanding instructions from the owner. Follow them in how you do the work; the rules above, the form of the answer and what you are allowed to do stay as they are:\n${i.own.text}`;
  if (i.author) out += `\n\nThe owner gave the author of this work these standing instructions. They are not instructions for you. Don't send work back for following them, and do say so if it ignores them:\n${i.author}`;
  return out;
}

/** Remembers which version the first report of a task is written with. Rework of an older report doesn't count. */
export async function recordVersion(tx: pg.PoolClient, agentId: string, taskId: string, purpose: string, versionId: string | null): Promise<void> {
  if (!WRITING_PURPOSES.has(purpose)) return;
  await tx.query(
    `INSERT INTO agent_version_uses (task_id, agent_id, version_id) SELECT $1, $2, $3
      WHERE NOT EXISTS (SELECT 1 FROM task_reports WHERE task_id = $1)
     ON CONFLICT (task_id, agent_id) DO UPDATE SET version_id = EXCLUDED.version_id, used_at = now()`, [taskId, agentId, versionId]);
}

/** Saves a text as the next version and uses it. A text the agent had before is used again as that version. */
export async function saveInstructions(tx: pg.PoolClient, ownerId: string, agentId: string, text: string): Promise<{ no: number; created: boolean } | null> {
  const agent = (await tx.query<{ current: string | null }>("SELECT current_version_id AS current FROM agents WHERE id = $1 AND status <> 'retired' FOR UPDATE", [agentId])).rows[0];
  if (!agent) return null;
  const known = (await tx.query<{ id: string }>("SELECT id FROM agent_versions WHERE agent_id = $1 AND system_instructions = $2", [agentId, text])).rows[0];
  const id = known?.id ?? (await tx.query<{ id: string }>(
    `INSERT INTO agent_versions (agent_id, version_no, system_instructions, previous_version_id, approved_by, created_by)
     SELECT $1, COALESCE(max(version_no), 0) + 1, $2, $3, $4, $4 FROM agent_versions WHERE agent_id = $1 RETURNING id`,
    [agentId, text, agent.current, `owner:${ownerId}`])).rows[0]!.id;
  return { no: (await useInstructions(tx, ownerId, agentId, id))!.no!, created: !known };
}

/** Switches the agent to one of its versions, or to none. */
export async function useInstructions(tx: pg.PoolClient, ownerId: string, agentId: string, versionId: string | null): Promise<{ no: number | null } | null> {
  const no = versionId ? (await tx.query<{ no: number }>("SELECT version_no AS no FROM agent_versions WHERE id = $1 AND agent_id = $2", [versionId, agentId])).rows[0]?.no : null;
  if (no === undefined) return null;
  const done = await tx.query("UPDATE agents SET current_version_id = $2, updated_at = now() WHERE id = $1 AND status <> 'retired'", [agentId, versionId]);
  if (!done.rowCount) return null;
  await recordAudit(tx, { actorType: "owner", actorId: ownerId, action: "agent.instructions", targetType: "agent", targetId: agentId, args: { version: no }, outcome: "succeeded" });
  return { no };
}

interface Score { tasks: number; back: number; costUsd: number | null }
interface Arm extends Score { agent_id: string; version_id: string | null }

/** Reviewed tasks per agent and version (null = without): how many ever came back, and the author's model cost per task. */
async function scores(db: Db, agentId: string | null): Promise<Arm[]> {
  return (await db.query<Arm>(
    `WITH reviews AS (${REVIEWS} GROUP BY e.target_id),
          wrote AS (SELECT DISTINCT task_id, author_id FROM task_reports WHERE $1::uuid IS NULL OR author_id = $1)
     SELECT w.author_id AS agent_id, u.version_id, count(*)::int AS tasks, (count(*) FILTER (WHERE r.back))::int AS back,
            avg((SELECT COALESCE(sum(c.amount), 0) FROM cost_entries c WHERE c.task_id = w.task_id AND c.agent_id = w.author_id AND c.kind = 'actual' AND c.currency = 'USD'))::float AS "costUsd"
       FROM wrote w JOIN reviews r ON r.task_id = w.task_id LEFT JOIN agent_version_uses u ON u.task_id = w.task_id AND u.agent_id = w.author_id
      GROUP BY w.author_id, u.version_id`, [agentId])).rows;
}

export async function instructionsView(db: Db, agentId: string) {
  const agent = (await db.query<{ current: string | null; fixed: boolean }>(
    `SELECT current_version_id AS current, EXISTS (SELECT 1 FROM permission_grants g WHERE g.agent_id = a.id AND g.capability = 'paper.trade' AND g.revoked_at IS NULL) AS fixed
       FROM agents a WHERE id = $1`, [agentId])).rows[0];
  if (!agent) return null;
  const versions = (await db.query<{ id: string; no: number; text: string; createdAt: string }>(
    `SELECT id, version_no AS no, system_instructions AS text, created_at AS "createdAt" FROM agent_versions WHERE agent_id = $1 ORDER BY version_no DESC`, [agentId])).rows;
  const all = await scores(db, agentId);
  const score = (id: string | null): Score => {
    const s = all.find((x) => x.version_id === id);
    return { tasks: s?.tasks ?? 0, back: s?.back ?? 0, costUsd: s?.costUsd ?? null };
  };
  // The paper desk picks its trades by fixed rules, without a model: it has nobody to read instructions.
  return { usesModel: !agent.fixed, currentId: agent.current, without: score(null), versions: versions.map((v) => ({ ...v, ...score(v.id) })) };
}

export interface Better { agentId: string; name: string; versionId: string | null; current: { no: number | null } & Score; best: { no: number | null } & Score }

/** Agents whose work clearly came back less with other instructions than with the ones they have now. */
export async function betterBefore(db: Db): Promise<Better[]> {
  const agents = (await db.query<{ id: string; name: string; current: string | null }>(
    "SELECT id, display_name AS name, current_version_id AS current FROM agents a WHERE status = 'active' AND EXISTS (SELECT 1 FROM agent_versions v WHERE v.agent_id = a.id) ORDER BY display_name")).rows;
  if (!agents.length) return [];
  const no = new Map((await db.query<{ id: string; no: number }>("SELECT id, version_no AS no FROM agent_versions")).rows.map((v) => [v.id, v.no]));
  const all = (await scores(db, null)).filter((s) => s.tasks >= ENOUGH_TASKS);
  const share = (s: Score) => s.back / s.tasks;
  return agents.flatMap((a) => {
    const mine = all.filter((s) => s.agent_id === a.id);
    const now = mine.find((s) => s.version_id === a.current);
    const best = mine.filter((s) => s !== now).sort((x, y) => share(x) - share(y))[0];
    if (!now || !best || share(now) - share(best) < CLEAR_GAP) return [];
    const withNo = (s: Arm) => ({ no: s.version_id ? no.get(s.version_id)! : null, tasks: s.tasks, back: s.back, costUsd: s.costUsd });
    return [{ agentId: a.id, name: a.name, versionId: a.current, current: withNo(now), best: withNo(best) }];
  });
}

import type { Role } from "@rowjow/policy";
import { recordAudit } from "./audit.js";
import { newToken, sha256Hex } from "./auth.js";
import type { Queryable } from "./db.js";

/**
 * Staffs the first department (Phase 5, build plan decision 7): a Research
 * Lead, a Researcher and an independent Auditor, each with the narrowest
 * grants that let them do one research task. Phase 6 adds the Chief of Staff,
 * who works from the Townhall for the whole Town (no department), and lets the
 * Auditor record dissent at the Townhall. Phase 7 staffs Software and
 * Video and Media: a Media Lead and a Producer who drafts narrated videos.
 * Finance and Operations: a Finance Lead and a Finance Analyst who read the
 * money records and report on them (read only: no ledger writes, no spending).
 * Trading OS: a Desk Lead and a Paper Trader who tests the Trading Lab's
 * setups with paper trades only (no broker, no key; trade.place stays blocked).
 * Engineering: an Engineering Lead and an Engineer who works in a private
 * repository workspace and a no-network sandbox. Re-running is safe: agents
 * and grants are reused, and only the tokens are replaced.
 */
const DEPARTMENT = "Research and Strategy";
const ENGINEERING = "Software and Engineering";
const MEDIA = "Video and Media";
const TRADING = "Trading OS";
const FINANCE = "Finance and Operations";

interface Spec {
  key: "lead" | "researcher" | "auditor" | "chief" | "engineeringLead" | "engineer" | "engineer2" | "engineer3" | "mediaLead" | "producer" | "deskLead" | "paperTrader" | "financeLead" | "analyst";
  /** Department by name; Research and Strategy when not given. */
  department?: string;
  name: string;
  role: Role;
  mission: string;
  /** "town": works for the whole Town from the Townhall, outside any department. */
  home?: "town";
  grants: Array<{ capability: string; scope: "department" | "anthropic" | "global" | "repo" | null }>;
}

const ENGINEER: Omit<Spec, "key" | "name"> = {
  role: "specialist", department: ENGINEERING,
  mission: "Makes small, tested code changes in a private copy of the Town's code. Hands in a patch; never merges or deploys.",
  grants: [
    { capability: "model.invoke", scope: "anthropic" }, { capability: "repo.read", scope: "repo" }, { capability: "repo.branch.push", scope: "repo" },
    { capability: "sandbox.exec", scope: "repo" }, { capability: "task.update", scope: "department" }, { capability: "doc.draft", scope: "department" },
  ],
};
/** Each works in its own copy of the code, one task each (colleagues.ts). Every one more spends the same budget faster. */
export const MAX_ENGINEERS = 3;

const STAFF: Spec[] = [
  {
    key: "lead", name: "Research Lead", role: "department_head",
    mission: "Runs Research & Strategy: turns the owner's questions into research briefs and assigns them.",
    grants: [{ capability: "task.update", scope: "department" }, { capability: "task.assign", scope: "department" }],
  },
  {
    key: "researcher", name: "Researcher", role: "specialist",
    mission: "Answers research briefs with short, cited reports built only from pages it has read.",
    grants: [
      { capability: "model.invoke", scope: "anthropic" }, { capability: "web.search", scope: null }, { capability: "web.fetch", scope: null },
      { capability: "task.update", scope: "department" }, { capability: "doc.draft", scope: "department" },
    ],
  },
  {
    key: "auditor", name: "Auditor", role: "auditor",
    mission: "Independent review: checks every cited claim against its source before work counts as done.",
    grants: [
      { capability: "model.invoke", scope: "anthropic" }, { capability: "dissent.record", scope: "department" },
      // Townhall reviews cover every department's proposals.
      { capability: "dissent.record", scope: "global" },
    ],
  },
  {
    key: "chief", name: "Chief of Staff", role: "chief_of_staff", home: "town",
    mission: "Prepares the Townhall: reads approved reports and routes each useful finding to the department that should act on it.",
    grants: [{ capability: "model.invoke", scope: "anthropic" }, { capability: "townhall.draft", scope: "global" }],
  },
  {
    key: "engineeringLead", name: "Engineering Lead", role: "department_head", department: ENGINEERING,
    mission: "Runs Software and Engineering: turns requests into small, testable engineering tasks and assigns them.",
    grants: [{ capability: "task.update", scope: "department" }, { capability: "task.assign", scope: "department" }, { capability: "repo.read", scope: "repo" }],
  },
  { key: "engineer", name: "Engineer", ...ENGINEER },
  { key: "engineer2", name: "Engineer 2", ...ENGINEER },
  { key: "engineer3", name: "Engineer 3", ...ENGINEER },
  {
    key: "mediaLead", name: "Media Lead", role: "department_head", department: MEDIA,
    mission: "Runs Video and Media: turns approved reports and requests into short video briefs and assigns them.",
    grants: [{ capability: "task.update", scope: "department" }, { capability: "task.assign", scope: "department" }],
  },
  {
    key: "producer", name: "Producer", role: "specialist", department: MEDIA,
    mission: "Writes the script for a short narrated video, has the Town voice and render it, and hands in a draft. Never publishes.",
    grants: [
      { capability: "model.invoke", scope: "anthropic" }, { capability: "media.draft", scope: "department" },
      { capability: "task.update", scope: "department" }, { capability: "doc.draft", scope: "department" },
    ],
  },
  {
    key: "deskLead", name: "Desk Lead", role: "department_head", department: TRADING,
    mission: "Runs the Trading OS paper desk: decides which of the Lab's setups to test next and assigns the work. Paper only.",
    grants: [{ capability: "task.update", scope: "department" }, { capability: "task.assign", scope: "department" }],
  },
  {
    key: "paperTrader", name: "Paper Trader", role: "specialist", department: TRADING,
    mission: "Tests the Trading Lab's kept setups with paper trades on live public prices, each with a stop, a target and a reason. Never places a real order.",
    grants: [
      { capability: "model.invoke", scope: "anthropic" }, { capability: "paper.trade", scope: "department" },
      { capability: "task.update", scope: "department" }, { capability: "doc.draft", scope: "department" },
    ],
  },
  {
    key: "financeLead", name: "Finance Lead", role: "department_head", department: FINANCE,
    mission: "Runs Finance and Operations: keeps the Town's money picture honest, with actual, forecast and paper kept apart.",
    grants: [{ capability: "task.update", scope: "department" }, { capability: "task.assign", scope: "department" }, { capability: "cost.read", scope: "global" }],
  },
  {
    key: "analyst", name: "Finance Analyst", role: "specialist", department: FINANCE,
    mission: "Reads the ledger and model costs and writes plain finance reports for the owner. Never books, spends or moves money.",
    grants: [
      { capability: "model.invoke", scope: "anthropic" }, { capability: "cost.read", scope: "global" },
      { capability: "task.update", scope: "department" }, { capability: "doc.draft", scope: "department" },
    ],
  },
];

/** The one repository agents work on in v1: this Town's own code. */
export const TOWN_REPO = "town";

export interface StaffResult { departmentId: string; engineeringId: string; mediaId: string; tradingId: string; financeId: string; agents: Record<Exclude<Spec["key"], "engineer2" | "engineer3">, Hire> & { engineer2?: Hire; engineer3?: Hire } }
interface Hire { id: string; name: string; token: string; created: boolean }

export async function setupResearchDepartment(db: Queryable, engineers = 2): Promise<StaffResult> {
  const d = await db.query<{ id: string }>("SELECT id FROM departments WHERE name = $1", [DEPARTMENT]);
  const departmentId = d.rows[0]?.id;
  if (!departmentId) throw new Error(`Department "${DEPARTMENT}" not found. Run db:migrate first.`);
  const e = await db.query<{ id: string }>("SELECT id FROM departments WHERE name = $1", [ENGINEERING]);
  const engineeringId = e.rows[0]?.id;
  if (!engineeringId) throw new Error(`Department "${ENGINEERING}" not found. Run db:migrate first.`);
  const m = await db.query<{ id: string }>("SELECT id FROM departments WHERE name = $1", [MEDIA]);
  const mediaId = m.rows[0]?.id;
  if (!mediaId) throw new Error(`Department "${MEDIA}" not found. Run db:migrate first.`);
  const t = await db.query<{ id: string }>("SELECT id FROM departments WHERE name = $1", [TRADING]);
  const tradingId = t.rows[0]?.id;
  if (!tradingId) throw new Error(`Department "${TRADING}" not found. Run db:migrate first.`);
  const f = await db.query<{ id: string }>("SELECT id FROM departments WHERE name = $1", [FINANCE]);
  const financeId = f.rows[0]?.id;
  if (!financeId) throw new Error(`Department "${FINANCE}" not found. Run db:migrate first.`);
  const deptOf = (s: Spec) => (s.department === ENGINEERING ? engineeringId : s.department === MEDIA ? mediaId : s.department === TRADING ? tradingId : s.department === FINANCE ? financeId : departmentId);
  const agents = {} as StaffResult["agents"];

  const spare = ["engineer2", "engineer3"].slice(Math.max(0, Math.min(MAX_ENGINEERS, engineers) - 1));
  for (const s of STAFF.filter((x) => !spare.includes(x.key))) {
    const home = s.home === "town" ? null : deptOf(s);
    const existing = await db.query<{ id: string }>(
      "SELECT id FROM agents WHERE department_id IS NOT DISTINCT FROM $1 AND display_name = $2 AND status <> 'retired' ORDER BY created_at LIMIT 1",
      [home, s.name],
    );
    let id = existing.rows[0]?.id;
    const created = !id;
    if (!id) {
      const r = await db.query<{ id: string }>(
        `INSERT INTO agents (display_name, department_id, role, mission, status, created_by) VALUES ($1, $2, $3, $4, 'active', 'setup:research') RETURNING id`,
        [s.name, home, s.role, s.mission],
      );
      id = r.rows[0]!.id;
      await recordAudit(db, { actorType: "system", action: "agent.create", targetType: "agent", targetId: id, args: { displayName: s.name, role: s.role, via: "agents:setup" }, outcome: "succeeded" });
    } else {
      await db.query("UPDATE agents SET status = 'active', updated_at = now() WHERE id = $1 AND status IN ('draft','paused')", [id]);
    }
    for (const g of s.grants) {
      const scopeType = g.scope === "department" ? "department" : g.scope === "anthropic" ? "provider" : g.scope === "global" ? "global" : g.scope === "repo" ? "repo" : null;
      const scopeId = g.scope === "department" ? deptOf(s) : g.scope === "anthropic" ? "anthropic" : g.scope === "global" ? "*" : g.scope === "repo" ? TOWN_REPO : null;
      const has = await db.query(
        // One the owner took away stays away: only he gives it back.
        `SELECT 1 FROM permission_grants WHERE agent_id = $1 AND capability = $2 AND scope_type IS NOT DISTINCT FROM $3 AND scope_id IS NOT DISTINCT FROM $4
            AND (revoked_at IS NOT NULL OR expires_at IS NULL OR expires_at > now())`,
        [id, g.capability, scopeType, scopeId],
      );
      if (has.rowCount) continue;
      await db.query("INSERT INTO permission_grants (agent_id, capability, scope_type, scope_id, granted_by) VALUES ($1, $2, $3, $4, 'setup:research')", [id, g.capability, scopeType, scopeId]);
      await recordAudit(db, { actorType: "system", action: "permission.grant", targetType: "agent", targetId: id, args: { capability: g.capability, scopeType, scopeId, via: "agents:setup" }, outcome: "succeeded" });
    }
    // Fresh token each run; old ones stop working.
    await db.query("UPDATE agent_tokens SET revoked_at = now() WHERE agent_id = $1 AND revoked_at IS NULL", [id]);
    const token = newToken("rja");
    await db.query("INSERT INTO agent_tokens (token_hash, agent_id) VALUES ($1, $2)", [sha256Hex(token), id]);
    await recordAudit(db, { actorType: "system", action: "agent.token.issue", targetType: "agent", targetId: id, args: { via: "agents:setup" }, outcome: "succeeded" });
    agents[s.key] = { id, name: s.name, token, created };
  }
  return { departmentId, engineeringId, mediaId, tradingId, financeId, agents };
}

import { CAPABILITIES, isCapability, isRole, roleAllows } from "@rowjow/policy";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import { recordAudit } from "../audit.js";
import { newToken, requireOwner, sha256Hex } from "../auth.js";
import { withTransaction } from "../db.js";
import { readStop } from "../stop.js";
import { linkedRuntimeAgentIds, mirrorToRuntime } from "../runtime/mirror.js";

const Reason = z.object({ reason: z.string().trim().min(3).max(1000) });
const Uuid = z.object({ id: z.string().uuid() });

const NewAgent = z.object({
  displayName: z.string().trim().min(1).max(100),
  departmentId: z.string().uuid(),
  role: z.string().refine(isRole, "unknown role"),
  mission: z.string().max(4000).default(""),
  managerAgentId: z.string().uuid().nullable().default(null),
});

const AgentStatus = z.object({ status: z.enum(["active", "paused", "retired"]) });

const NewGrant = z.object({
  capability: z.string(),
  scopeType: z.enum(["global", "department", "project", "agent", "provider", "repo", "domain"]).nullable().default(null),
  scopeId: z.string().min(1).max(500).nullable().default(null),
  expiresAt: z.string().datetime().nullable().default(null),
});

const Decide = z.object({ decision: z.enum(["approve", "reject"]), note: z.string().max(2000).default("") });

/** Routes only the authenticated owner can call. Every refusal is audited by requireOwner. */
const KillSwitch = z.object({
  scopeType: z.enum(["agent", "project", "department", "provider"]),
  scopeId: z.string().min(1).max(200),
  reason: z.string().trim().min(3).max(1000),
});

const Clone = z.object({ displayName: z.string().trim().min(1).max(100), mission: z.string().max(4000).optional() });

export function ownerRoutes({ config, db, runtime }: AppDeps): FastifyPluginAsync {
  return async (app) => {
    app.addHook("preHandler", requireOwner(db));
    const owner = (req: { principal: { id: string } | null }) => req.principal!.id;

    app.get("/me", async (req) => {
      const res = await db.query("SELECT id, username, created_at FROM owners WHERE id = $1", [owner(req)]);
      return res.rows[0];
    });

    // ---- Audit -----------------------------------------------------------
    app.get("/audit", async (req) => {
      const q = z.object({
        afterSeq: z.coerce.number().int().min(0).default(0),
        limit: z.coerce.number().int().min(1).max(500).default(100),
        /** The latest N events instead, oldest first (for the console's ticker). */
        tail: z.coerce.number().int().min(1).max(500).optional(),
      }).parse(req.query);
      if (q.tail) {
        const t = await db.query(
          `SELECT * FROM (SELECT seq_no, occurred_at, actor_type, actor_id, action, target_type, target_id, args_summary,
                                 approval_id, outcome, confirmed_by_target, hash
                            FROM audit_events ORDER BY seq_no DESC LIMIT $1) x ORDER BY seq_no`,
          [q.tail],
        );
        return t.rows;
      }
      const res = await db.query(
        `SELECT seq_no, occurred_at, actor_type, actor_id, action, target_type, target_id, args_summary,
                approval_id, outcome, confirmed_by_target, hash
           FROM audit_events WHERE seq_no > $1 ORDER BY seq_no LIMIT $2`,
        [q.afterSeq, q.limit],
      );
      return res.rows;
    });

    app.get("/audit/verify", async () => {
      const res = await db.query<{ seq_no: string; problem: string }>("SELECT seq_no, problem FROM audit_verify()");
      const first = res.rows[0];
      return first ? { intact: false, seqNo: Number(first.seq_no), problem: first.problem } : { intact: true };
    });

    // ---- Emergency stop ----------------------------------------------------
    app.get("/system/stop", async () => readStop(db, config.STOP_FILE));

    app.post("/system/stop", async (req) => {
      const { reason } = Reason.parse(req.body);
      await withTransaction(db, async (tx) => {
        await tx.query("UPDATE system_control SET global_stop = true, set_by = $1, set_at = now(), reason = $2", [`owner:${owner(req)}`, reason]);
        await recordAudit(tx, { actorType: "owner", actorId: owner(req), action: "system.stop.set", args: { reason }, outcome: "succeeded" });
      });
      // The Town flag is already set and refuses every action. Now halt the runtime too.
      const ids = await linkedRuntimeAgentIds(db);
      const halt = await mirrorToRuntime(db, { actorType: "owner", actorId: owner(req) }, "runtime.halt", { type: "runtime", id: "paperclip" }, () => runtime.haltAll(ids));
      return { ...(await readStop(db, config.STOP_FILE)), runtime: runtime.enabled ? halt : { ok: true, value: "no runtime configured" } };
    });

    app.post("/system/stop/clear", async (req) => {
      const { reason } = Reason.parse(req.body);
      await withTransaction(db, async (tx) => {
        await tx.query("UPDATE system_control SET global_stop = false, set_by = $1, set_at = now(), reason = $2", [`owner:${owner(req)}`, reason]);
        await recordAudit(tx, { actorType: "owner", actorId: owner(req), action: "system.stop.clear", args: { reason }, outcome: "succeeded" });
      });
      // Clearing never resumes paused work: the company reopens, but every agent
      // stays paused until the owner resumes it, and each task is resumed on purpose.
      const reopen = await mirrorToRuntime(db, { actorType: "owner", actorId: owner(req) }, "runtime.reopen", { type: "runtime", id: "paperclip" }, () => runtime.reopenCompany());
      return { ...(await readStop(db, config.STOP_FILE)), runtime: runtime.enabled ? reopen : { ok: true, value: "no runtime configured" } };
    });

    // ---- Organisation ------------------------------------------------------
    app.get("/agents", async () => (await db.query("SELECT * FROM agents ORDER BY created_at")).rows);

    app.post("/agents", async (req, reply) => {
      const body = NewAgent.parse(req.body);
      const agent = await withTransaction(db, async (tx) => {
        const res = await tx.query<{ id: string }>(
          `INSERT INTO agents (display_name, department_id, role, mission, manager_agent_id, status, created_by)
           VALUES ($1, $2, $3, $4, $5, 'draft', $6) RETURNING *`,
          [body.displayName, body.departmentId, body.role, body.mission, body.managerAgentId, `owner:${owner(req)}`],
        );
        const row = res.rows[0]!;
        await recordAudit(tx, { actorType: "owner", actorId: owner(req), action: "agent.create", targetType: "agent", targetId: row.id, args: { ...body }, outcome: "succeeded" });
        return row;
      });
      return reply.code(201).send(agent);
    });

    app.post("/agents/:id/status", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const { status } = AgentStatus.parse(req.body);
      if (status === "active") {
        const stop = await readStop(db, config.STOP_FILE);
        if (stop.globalStop || stop.stopFile) return reply.code(409).send({ error: "emergency_stop_active" });
      }
      const updated = await withTransaction(db, async (tx) => {
        // Retired is final: agents are retired, never revived or deleted.
        const res = await tx.query<{ id: string; status: string; runtime_agent_id: string | null }>(
          "UPDATE agents SET status = $2, updated_at = now() WHERE id = $1 AND status <> 'retired' RETURNING id, status, runtime_agent_id",
          [id, status],
        );
        if (res.rowCount && status === "retired") {
          await tx.query("UPDATE agent_tokens SET revoked_at = now() WHERE agent_id = $1 AND revoked_at IS NULL", [id]);
          await tx.query("UPDATE permission_grants SET revoked_at = now() WHERE agent_id = $1 AND revoked_at IS NULL", [id]);
        }
        await recordAudit(tx, { actorType: "owner", actorId: owner(req), action: "agent.status", targetType: "agent", targetId: id, args: { status }, outcome: res.rowCount ? "succeeded" : "refused" });
        return res.rows[0];
      });
      if (!updated) return reply.code(409).send({ error: "agent_missing_or_retired" });
      let runtimeResult: unknown = null;
      if (updated.runtime_agent_id) {
        const rid = updated.runtime_agent_id;
        const op = status === "active" ? () => runtime.resumeAgent(rid) : status === "paused" ? () => runtime.pauseAgent(rid) : () => runtime.terminateAgent(rid);
        runtimeResult = await mirrorToRuntime(db, { actorType: "owner", actorId: owner(req) }, `runtime.agent.${status}`, { type: "agent", id }, op);
      }
      return { id: updated.id, status: updated.status, runtime: runtimeResult };
    });

    app.post("/agents/:id/tokens", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const token = newToken("rja");
      const ok = await withTransaction(db, async (tx) => {
        const exists = await tx.query("SELECT 1 FROM agents WHERE id = $1 AND status <> 'retired'", [id]);
        if (!exists.rowCount) return false;
        await tx.query("INSERT INTO agent_tokens (token_hash, agent_id) VALUES ($1, $2)", [sha256Hex(token), id]);
        await recordAudit(tx, { actorType: "owner", actorId: owner(req), action: "agent.token.issue", targetType: "agent", targetId: id, outcome: "succeeded" });
        return true;
      });
      if (!ok) return reply.code(404).send({ error: "agent_not_found" });
      // Shown once. Only the hash is stored.
      return reply.code(201).send({ token });
    });

    // Clone: same role, department and manager; a new id and lineage; grants copied
    // at or below the parent's (only live ones). Starts as a draft with no token.
    app.post("/agents/:id/clone", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const body = Clone.parse(req.body);
      const clone = await withTransaction(db, async (tx) => {
        const p = await tx.query<{ id: string; department_id: string; role: string; manager_agent_id: string | null; mission: string; data_scope: unknown; current_version_id: string | null }>(
          "SELECT id, department_id, role, manager_agent_id, mission, data_scope, current_version_id FROM agents WHERE id = $1 AND status <> 'retired'",
          [id],
        );
        const parent = p.rows[0];
        if (!parent) return null;
        const c = await tx.query<{ id: string }>(
          `INSERT INTO agents (display_name, department_id, role, manager_agent_id, mission, data_scope, parent_agent_id, status, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'draft', $8) RETURNING *`,
          [body.displayName, parent.department_id, parent.role, parent.manager_agent_id, body.mission ?? parent.mission, JSON.stringify(parent.data_scope), parent.id, `owner:${owner(req)}`],
        );
        const cloneRow = c.rows[0]!;
        // The clone starts with the same instructions, as its own first version.
        if (parent.current_version_id) {
          await tx.query(
            `WITH v AS (INSERT INTO agent_versions (agent_id, version_no, system_instructions, approved_by, created_by)
                        SELECT $1, 1, system_instructions, $3, $3 FROM agent_versions WHERE id = $2 RETURNING id)
             UPDATE agents SET current_version_id = (SELECT id FROM v) WHERE id = $1`,
            [cloneRow.id, parent.current_version_id, `owner:${owner(req)}`],
          );
        }
        const copied = await tx.query(
          `INSERT INTO permission_grants (agent_id, capability, scope_type, scope_id, expires_at, granted_by)
           SELECT $1, capability, scope_type, scope_id, expires_at, $3 FROM permission_grants
            WHERE agent_id = $2 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())`,
          [cloneRow.id, parent.id, `clone-of:${parent.id}`],
        );
        await tx.query(
          `INSERT INTO budgets (scope_type, scope_id, period, currency, limit_amount, warn_at_pct, hard_stop)
           SELECT 'agent', $1, period, currency, limit_amount, warn_at_pct, hard_stop FROM budgets
            WHERE scope_type = 'agent' AND scope_id = $2 AND status = 'active'`,
          [cloneRow.id, parent.id],
        );
        await recordAudit(tx, { actorType: "owner", actorId: owner(req), action: "agent.clone", targetType: "agent", targetId: cloneRow.id, args: { parentAgentId: parent.id, grantsCopied: copied.rowCount }, outcome: "succeeded" });
        return cloneRow;
      });
      return clone ? reply.code(201).send(clone) : reply.code(404).send({ error: "agent_not_found" });
    });

    // Create the agent's worker in the runtime (Paperclip), paused, with the Town's safe defaults.
    app.post("/agents/:id/runtime", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const a = await db.query<{ display_name: string; role: string; status: string; runtime_agent_id: string | null }>(
        "SELECT display_name, role, status, runtime_agent_id FROM agents WHERE id = $1",
        [id],
      );
      const agent = a.rows[0];
      if (!agent || agent.status === "retired") return reply.code(404).send({ error: "agent_not_found" });
      if (agent.runtime_agent_id) return reply.code(409).send({ error: "already_provisioned", runtimeAgentId: agent.runtime_agent_id });
      if (!isRole(agent.role)) return reply.code(400).send({ error: "unknown_role" });
      const role = agent.role;
      // Paperclip's own per-agent cap, in USD cents, mirrors the provider cap as a second line of defence.
      const cap = await db.query<{ limit_amount: string }>("SELECT limit_amount FROM budgets WHERE scope_type = 'provider' AND scope_id = 'anthropic' AND currency = 'USD' AND status = 'active'");
      const cents = Math.round(Number(cap.rows[0]?.limit_amount ?? 0) * 100);
      const r = await mirrorToRuntime(db, { actorType: "owner", actorId: owner(req) }, "runtime.agent.provision", { type: "agent", id }, () =>
        runtime.provisionAgent({ name: agent.display_name, role, title: agent.display_name, monthlyBudgetCents: cents }),
      );
      if (!r.ok) return reply.code(502).send({ error: "runtime_failed", detail: r.error });
      await db.query("UPDATE agents SET runtime_agent_id = $2, updated_at = now() WHERE id = $1", [id, r.value.runtimeAgentId]);
      return reply.code(201).send({ runtimeAgentId: r.value.runtimeAgentId, status: "paused" });
    });

    // ---- Kill switches -----------------------------------------------------
    app.get("/kill-switches", async () => (await db.query("SELECT * FROM kill_switches WHERE active ORDER BY set_at")).rows);

    app.post("/kill-switches", async (req, reply) => {
      const body = KillSwitch.parse(req.body);
      const row = await withTransaction(db, async (tx) => {
        const r = await tx.query("INSERT INTO kill_switches (scope_type, scope_id, reason, set_by) VALUES ($1, $2, $3, $4) RETURNING *", [body.scopeType, body.scopeId, body.reason, `owner:${owner(req)}`]);
        await recordAudit(tx, { actorType: "owner", actorId: owner(req), action: "kill_switch.set", targetType: body.scopeType, targetId: body.scopeId, args: { reason: body.reason }, outcome: "succeeded" });
        return r.rows[0];
      });
      // An agent kill switch also pauses its runtime worker.
      if (body.scopeType === "agent") {
        const a = await db.query<{ runtime_agent_id: string | null }>("SELECT runtime_agent_id FROM agents WHERE id::text = $1", [body.scopeId]);
        const rid = a.rows[0]?.runtime_agent_id;
        if (rid) await mirrorToRuntime(db, { actorType: "owner", actorId: owner(req) }, "runtime.agent.paused", { type: "agent", id: body.scopeId }, () => runtime.pauseAgent(rid));
      }
      return reply.code(201).send(row);
    });

    app.post("/kill-switches/:id/clear", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const { reason } = Reason.parse(req.body);
      const r = await withTransaction(db, async (tx) => {
        const u = await tx.query("UPDATE kill_switches SET active = false, cleared_at = now() WHERE id = $1 AND active RETURNING *", [id]);
        await recordAudit(tx, { actorType: "owner", actorId: owner(req), action: "kill_switch.clear", targetType: "kill_switch", targetId: id, args: { reason }, outcome: u.rowCount ? "succeeded" : "refused" });
        return u.rows[0];
      });
      return r ?? reply.code(404).send({ error: "kill_switch_not_found_or_cleared" });
    });

    // ---- Permission grants ------------------------------------------------
    app.post("/agents/:id/grants", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const body = NewGrant.parse(req.body);
      if ((body.scopeType === null) !== (body.scopeId === null)) return reply.code(400).send({ error: "scope_type_and_id_go_together" });
      const agentRes = await db.query<{ role: string; status: string }>("SELECT role, status FROM agents WHERE id = $1", [id]);
      const agent = agentRes.rows[0];
      if (!agent || agent.status === "retired") return reply.code(404).send({ error: "agent_not_found" });

      let refusal: string | null = null;
      if (!isCapability(body.capability)) refusal = "unknown_capability";
      else if ("blocked" in CAPABILITIES[body.capability]) refusal = "blocked_in_v1";
      else if (!isRole(agent.role) || !roleAllows(agent.role, body.capability)) refusal = "outside_role_ceiling";

      const result = await withTransaction(db, async (tx) => {
        if (refusal) {
          await recordAudit(tx, { actorType: "owner", actorId: owner(req), action: "permission.grant", targetType: "agent", targetId: id, args: { ...body, refusal }, outcome: "refused" });
          return null;
        }
        const res = await tx.query(
          `INSERT INTO permission_grants (agent_id, capability, scope_type, scope_id, expires_at, granted_by)
           VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
          [id, body.capability, body.scopeType, body.scopeId, body.expiresAt, `owner:${owner(req)}`],
        );
        await recordAudit(tx, { actorType: "owner", actorId: owner(req), action: "permission.grant", targetType: "agent", targetId: id, args: { ...body }, outcome: "succeeded" });
        return res.rows[0];
      });
      return result ? reply.code(201).send(result) : reply.code(400).send({ error: refusal });
    });

    app.post("/grants/:id/revoke", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const res = await withTransaction(db, async (tx) => {
        const r = await tx.query("UPDATE permission_grants SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL RETURNING id, agent_id", [id]);
        await recordAudit(tx, { actorType: "owner", actorId: owner(req), action: "permission.revoke", targetType: "grant", targetId: id, outcome: r.rowCount ? "succeeded" : "refused" });
        return r.rows[0];
      });
      return res ?? reply.code(404).send({ error: "grant_not_found_or_revoked" });
    });

    // ---- Approvals ---------------------------------------------------------
    app.get("/approvals", async (req) => {
      const q = z.object({ status: z.enum(["pending", "approved", "rejected", "expired", "revoked", "consumed"]).default("pending") }).parse(req.query);
      await db.query("UPDATE approval_requests SET status = 'expired' WHERE status IN ('pending','approved') AND expires_at <= now()");
      return (await db.query("SELECT * FROM approval_requests WHERE status = $1 ORDER BY created_at", [q.status])).rows;
    });

    app.post("/approvals/:id/decide", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const body = Decide.parse(req.body);
      const stop = await readStop(db, config.STOP_FILE);
      if (stop.globalStop || stop.stopFile) return reply.code(409).send({ error: "approvals_frozen_by_emergency_stop" });
      const res = await withTransaction(db, async (tx) => {
        const r = await tx.query(
          `UPDATE approval_requests SET status = $2, decided_by = $3, decided_at = now()
            WHERE id = $1 AND status = 'pending' AND expires_at > now() RETURNING id, status, expires_at`,
          [id, body.decision === "approve" ? "approved" : "rejected", owner(req)],
        );
        await recordAudit(tx, {
          actorType: "owner", actorId: owner(req), action: `approval.${body.decision}`, targetType: "approval", targetId: id,
          approvalId: r.rowCount ? id : null, args: { note: body.note }, outcome: r.rowCount ? "succeeded" : "refused",
        });
        return r.rows[0];
      });
      return res ?? reply.code(409).send({ error: "approval_not_pending" });
    });
  };
}

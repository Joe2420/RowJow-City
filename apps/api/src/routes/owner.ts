import { CAPABILITIES, isCapability, isRole, roleAllows } from "@rowjow/policy";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import { recordAudit } from "../audit.js";
import { newToken, requireOwner, sha256Hex } from "../auth.js";
import { withTransaction } from "../db.js";
import { readStop } from "../stop.js";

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
export function ownerRoutes({ config, db }: AppDeps): FastifyPluginAsync {
  return async (app) => {
    app.addHook("preHandler", requireOwner(db));
    const owner = (req: { principal: { id: string } | null }) => req.principal!.id;

    app.get("/me", async (req) => {
      const res = await db.query("SELECT id, username, created_at FROM owners WHERE id = $1", [owner(req)]);
      return res.rows[0];
    });

    // ---- Audit -----------------------------------------------------------
    app.get("/audit", async (req) => {
      const q = z.object({ afterSeq: z.coerce.number().int().min(0).default(0), limit: z.coerce.number().int().min(1).max(500).default(100) }).parse(req.query);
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
      return readStop(db, config.STOP_FILE);
    });

    app.post("/system/stop/clear", async (req) => {
      const { reason } = Reason.parse(req.body);
      await withTransaction(db, async (tx) => {
        await tx.query("UPDATE system_control SET global_stop = false, set_by = $1, set_at = now(), reason = $2", [`owner:${owner(req)}`, reason]);
        await recordAudit(tx, { actorType: "owner", actorId: owner(req), action: "system.stop.clear", args: { reason }, outcome: "succeeded" });
      });
      // Clearing never resumes paused work: each task is resumed on purpose.
      return readStop(db, config.STOP_FILE);
    });

    // ---- Organisation ------------------------------------------------------
    app.get("/departments", async () => (await db.query("SELECT * FROM departments ORDER BY created_at, name")).rows);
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
      const updated = await withTransaction(db, async (tx) => {
        // Retired is final: agents are retired, never revived or deleted.
        const res = await tx.query(
          "UPDATE agents SET status = $2, updated_at = now() WHERE id = $1 AND status <> 'retired' RETURNING id, status",
          [id, status],
        );
        await recordAudit(tx, { actorType: "owner", actorId: owner(req), action: "agent.status", targetType: "agent", targetId: id, args: { status }, outcome: res.rowCount ? "succeeded" : "refused" });
        return res.rows[0];
      });
      return updated ?? reply.code(409).send({ error: "agent_missing_or_retired" });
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

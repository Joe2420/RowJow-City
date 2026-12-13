import { actionPayloadHash, checkPolicy, CAPABILITIES, type CapabilityDef } from "@rowjow/policy";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import { recordAudit } from "../audit.js";
import { requireAgent } from "../auth.js";
import { withTransaction } from "../db.js";
import { loadPolicyInput } from "../facts.js";

const Action = z.object({
  capability: z.string().min(1).max(100),
  scope: z.object({
    type: z.enum(["global", "department", "project", "agent", "provider", "repo", "domain"]),
    id: z.string().min(1).max(500),
  }),
  payload: z.unknown().default({}),
  approvalId: z.string().uuid().nullable().default(null),
  taskId: z.string().uuid().nullable().default(null),
  projectId: z.string().uuid().nullable().default(null),
  provider: z.string().max(100).nullable().default(null),
  costEstimate: z.number().min(0).max(1_000_000).optional(),
  summary: z.string().max(2000).default(""),
  reason: z.string().max(4000).default(""),
});

/**
 * Routes agents call with their bearer token. Phase 2 has no tool executors:
 * this is the single policy door every future tool call will pass through.
 */
export function agentRoutes({ config, db }: AppDeps): FastifyPluginAsync {
  return async (app) => {
    app.addHook("preHandler", requireAgent(db));

    app.post("/actions", async (req, reply) => {
      const agentId = req.principal!.id;
      const body = Action.parse(req.body);
      // The server computes the hash; an agent can never supply its own.
      const payloadHash = actionPayloadHash(body.capability, body.payload);

      const result = await withTransaction(db, async (tx) => {
        const { input } = await loadPolicyInput(
          tx,
          agentId,
          {
            capability: body.capability,
            scope: body.scope,
            payloadHash,
            ...(body.costEstimate !== undefined ? { costEstimate: body.costEstimate } : {}),
            approvalId: body.approvalId,
            projectId: body.projectId,
            provider: body.provider,
          },
          config.STOP_FILE,
        );
        const decision = checkPolicy(input);
        const auditBase = {
          actorType: "agent" as const,
          actorId: agentId,
          action: `action.${body.capability}`,
          targetType: body.scope.type,
          targetId: body.scope.id,
        };

        if (decision.outcome === "deny") {
          await recordAudit(tx, { ...auditBase, args: { reason: decision.reason, gate: decision.gate, payloadHash }, approvalId: body.approvalId, outcome: "refused" });
          return { status: 403, body: { outcome: "refused", reason: decision.reason, gate: decision.gate } };
        }

        if (decision.outcome === "needs_approval") {
          const def = CAPABILITIES[decision.capability];
          const ap = await tx.query<{ id: string; expires_at: Date }>(
            `INSERT INTO approval_requests (task_id, requested_by_agent_id, gate, capability, action_payload_hash,
                                            exact_action_summary, reason, cost_estimate, risk)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id, expires_at`,
            [body.taskId, agentId, decision.gate, decision.capability, payloadHash,
             body.summary || `${decision.capability} on ${body.scope.type}:${body.scope.id}`,
             body.reason, body.costEstimate ?? null, def.risk],
          );
          const approvalId = ap.rows[0]!.id;
          await tx.query("UPDATE tasks SET status = 'awaiting_approval', updated_at = now() WHERE id = $1", [body.taskId]);
          await recordAudit(tx, { ...auditBase, args: { gate: decision.gate, payloadHash }, approvalId, outcome: "needs_approval" });
          return { status: 202, body: { outcome: "needs_approval", gate: decision.gate, approvalId, expiresAt: ap.rows[0]!.expires_at } };
        }

        // Allowed. A gated action consumes its approval now: single use.
        if (decision.approvalId) {
          const used = await tx.query("UPDATE approval_requests SET status = 'consumed', consumed_at = now() WHERE id = $1 AND status = 'approved'", [decision.approvalId]);
          if (!used.rowCount) {
            await recordAudit(tx, { ...auditBase, args: { reason: "approval_mismatch", payloadHash }, approvalId: decision.approvalId, outcome: "refused" });
            return { status: 403, body: { outcome: "refused", reason: "approval_mismatch" } };
          }
        }
        await recordAudit(tx, { ...auditBase, args: { payloadHash, gate: (CAPABILITIES[decision.capability] as CapabilityDef).gate }, approvalId: decision.approvalId ?? null, outcome: "allowed" });
        return { status: 200, body: { outcome: "allowed", approvalId: decision.approvalId ?? null, executed: false, note: "Phase 2 has no tool executors yet." } };
      });

      return reply.code(result.status).send(result.body);
    });
  };
}

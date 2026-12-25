import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { agentProfile, setAgentLimit } from "../agent-profile.js";
import type { AppDeps } from "../app.js";
import { requireOwner } from "../auth.js";
import { withTransaction } from "../db.js";

const Id = z.object({ id: z.string().uuid() });

/** One agent's results, rights and own spending limit, for the owner. Rights themselves change through /agents/:id/grants and /grants/:id/revoke. */
export function agentProfileRoutes({ db }: AppDeps): FastifyPluginAsync {
  return async (app) => {
    app.addHook("preHandler", requireOwner(db));

    app.get("/agents/:id/profile", async (req, reply) => (await agentProfile(db, Id.parse(req.params).id)) ?? reply.code(404).send({ error: "agent_not_found" }));

    app.post("/agents/:id/limit", async (req, reply) => {
      const { id } = Id.parse(req.params);
      const { usd } = z.object({ usd: z.number().min(0).max(1000).nullable() }).parse(req.body);
      const done = await withTransaction(db, (tx) => setAgentLimit(tx, req.principal!.id, id, usd));
      return done ? { ok: true } : reply.code(404).send({ error: "agent_not_found" });
    });
  };
}

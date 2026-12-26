import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import { requireOwner } from "../auth.js";
import { withTransaction } from "../db.js";
import { forget, memoryView } from "../memory.js";

const Uuid = z.object({ id: z.string().uuid() });

/** What each agent remembers of its own work: the owner's list, with forget and bring back. */
export function memoryRoutes({ db }: AppDeps): FastifyPluginAsync {
  return async (app) => {
    app.addHook("preHandler", requireOwner(db));

    app.get("/agents/:id/memory", async (req, reply) => {
      const v = await memoryView(db, Uuid.parse(req.params).id);
      return v ?? reply.code(404).send({ error: "agent_not_found" });
    });

    app.post("/memories/:id/forget", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const { gone } = z.object({ gone: z.boolean() }).parse(req.body);
      const found = await withTransaction(db, (tx) => forget(tx, req.principal!.id, id, gone));
      return found ? { ok: true } : reply.code(404).send({ error: "memory_not_found" });
    });
  };
}

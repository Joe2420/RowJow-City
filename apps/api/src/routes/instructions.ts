import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import { requireOwner } from "../auth.js";
import { withTransaction } from "../db.js";
import { MAX_CHARS, instructionsView, saveInstructions, useInstructions } from "../instructions.js";

const Id = z.object({ id: z.string().uuid() });

/** The owner's own instructions for an agent: write a version, go back to one, compare how the work did. */
export function instructionRoutes({ db }: AppDeps): FastifyPluginAsync {
  return async (app) => {
    app.addHook("preHandler", requireOwner(db));

    app.get("/agents/:id/instructions", async (req, reply) => {
      const view = await instructionsView(db, Id.parse(req.params).id);
      return view ?? reply.code(404).send({ error: "agent_not_found" });
    });

    app.post("/agents/:id/instructions", async (req, reply) => {
      const { id } = Id.parse(req.params);
      const { text } = z.object({ text: z.string().trim().min(1).max(MAX_CHARS) }).parse(req.body);
      const saved = await withTransaction(db, (tx) => saveInstructions(tx, req.principal!.id, id, text));
      return saved ? reply.code(saved.created ? 201 : 200).send({ version: saved.no }) : reply.code(404).send({ error: "agent_not_found" });
    });

    app.post("/agents/:id/instructions/use", async (req, reply) => {
      const { id } = Id.parse(req.params);
      const { versionId } = z.object({ versionId: z.string().uuid().nullable() }).parse(req.body);
      const used = await withTransaction(db, (tx) => useInstructions(tx, req.principal!.id, id, versionId));
      return used ? { version: used.no } : reply.code(404).send({ error: "version_not_found" });
    });
  };
}

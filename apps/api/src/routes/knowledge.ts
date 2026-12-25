import type { FastifyPluginAsync } from "fastify";
import type pg from "pg";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import { requireOwner } from "../auth.js";
import { withTransaction } from "../db.js";
import { MAX_NOTES, MAX_NOTE_CHARS, addNote, confirmFact, editKnowledge, knowledgeView, removeKnowledge, restoreKnowledge, type Change } from "../knowledge.js";

const FULL = `The Town keeps at most ${MAX_NOTES} notes, because agents read them with every step. Remove one first.`;
const Uuid = z.object({ id: z.string().uuid() });
/** One line: a note is one point in a list the agents read. */
const Text = z.string().transform((s) => s.replace(/\s+/g, " ").trim()).pipe(z.string().min(3).max(MAX_NOTE_CHARS));
const NewNote = z.object({ text: Text, departmentId: z.string().uuid().nullable().default(null), projectId: z.string().uuid().nullable().default(null) })
  .refine((n) => !(n.departmentId && n.projectId), "Choose a department or a project, not both.");

/** What the Town knows: the owner reads, adds, corrects and removes it. Agents only get it through the gateway. */
export function knowledgeRoutes({ db }: AppDeps): FastifyPluginAsync {
  return async (app) => {
    app.addHook("preHandler", requireOwner(db));

    app.get("/knowledge", async () => knowledgeView(db));

    app.post("/knowledge", async (req, reply) => {
      const b = NewNote.parse(req.body);
      const r = await withTransaction(db, (tx) => addNote(tx, req.principal!.id, b));
      return typeof r === "string" ? reply.code(r === "not_found" ? 404 : 409).send({ error: r, ...(r === "too_many_notes" ? { detail: FULL } : {}) }) : reply.code(201).send(r);
    });

    app.patch("/knowledge/:id", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const { text } = z.object({ text: Text }).parse(req.body);
      const r = await withTransaction(db, (tx) => editKnowledge(tx, req.principal!.id, id, text));
      return r === "ok" ? { ok: true } : reply.code(404).send({ error: r });
    });

    const actions: Record<string, (tx: pg.PoolClient, ownerId: string, id: string) => Promise<Change>> = { confirm: confirmFact, remove: removeKnowledge, restore: restoreKnowledge };
    for (const [name, act] of Object.entries(actions)) {
      app.post(`/knowledge/:id/${name}`, async (req, reply) => {
        const { id } = Uuid.parse(req.params);
        const r = await withTransaction(db, (tx) => act(tx, req.principal!.id, id));
        return r === "ok" ? { ok: true } : reply.code(r === "not_found" ? 404 : 409).send({ error: r, ...(r === "too_many_notes" ? { detail: FULL } : {}) });
      });
    }
  };
}

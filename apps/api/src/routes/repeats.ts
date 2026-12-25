import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import { requireOwner } from "../auth.js";
import { withTransaction } from "../db.js";
import { MAX_REPEATS, addRepeat, changeRepeat, listRepeats, removeRepeat } from "../repeats.js";

const Uuid = z.object({ id: z.string().uuid() });
const Title = z.string().trim().min(3).max(200);
const Purpose = z.string().trim().max(4000);
const EveryKind = z.enum(["day", "week", "month"]);
const Input = z.object({
  title: Title, purpose: Purpose.default(""), departmentId: z.string().uuid(), projectId: z.string().uuid().nullable().default(null),
  every: EveryKind, firstOn: z.string().date(),
});
const Change = z.object({ title: Title, purpose: Purpose, every: EveryKind, active: z.boolean() }).partial();
const DETAIL: Record<string, string> = { too_many_repeats: `The Town keeps at most ${MAX_REPEATS} repeating tasks. Remove one first.` };

/** Tasks that come back every day, week or month. Only the owner sets them up. */
export function repeatRoutes({ db }: AppDeps): FastifyPluginAsync {
  return async (app) => {
    app.addHook("preHandler", requireOwner(db));

    app.get("/repeats", async () => listRepeats(db));

    app.post("/repeats", async (req, reply) => {
      const b = Input.parse(req.body);
      const r = await withTransaction(db, (tx) => addRepeat(tx, req.principal!.id, b));
      return "id" in r ? reply.code(201).send(r) : reply.code(r.error === "department_not_found" ? 404 : 409).send({ ...r, detail: DETAIL[r.error] });
    });

    app.patch("/repeats/:id", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const b = Change.parse(req.body);
      return (await withTransaction(db, (tx) => changeRepeat(tx, req.principal!.id, id, b))) ? { ok: true } : reply.code(404).send({ error: "not_found" });
    });

    app.delete("/repeats/:id", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      return (await withTransaction(db, (tx) => removeRepeat(tx, req.principal!.id, id))) ? { ok: true } : reply.code(404).send({ error: "not_found" });
    });
  };
}

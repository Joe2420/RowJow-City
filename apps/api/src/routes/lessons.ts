import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import { requireOwner } from "../auth.js";
import { withTransaction } from "../db.js";
import { switchLesson } from "../lessons.js";

/** What agents learned from work that was sent back: the owner's list and its off switch. */
export function lessonRoutes({ db }: AppDeps): FastifyPluginAsync {
  return async (app) => {
    app.addHook("preHandler", requireOwner(db));

    app.get("/lessons", async (req) => {
      const { agentId } = z.object({ agentId: z.string().uuid() }).parse(req.query);
      return (await db.query(
        `SELECT l.id, l.text, l.status, l.result, l.before_tasks, l.before_back, l.source_task_id, t.title AS source_title, l.created_at,
                (SELECT count(DISTINCT u.task_id)::int FROM agent_lesson_uses u JOIN audit_events e ON e.target_type = 'task' AND e.target_id = u.task_id::text
                  WHERE u.lesson_id = l.id AND e.action = 'task.transition' AND e.outcome = 'succeeded' AND e.args_summary->'review'->>'verdict' IS NOT NULL) AS tried
           FROM agent_lessons l LEFT JOIN tasks t ON t.id = l.source_task_id
          WHERE l.agent_id = $1
          ORDER BY array_position(ARRAY['testing','kept','waiting','off','dropped'], l.status), l.created_at DESC LIMIT 50`, [agentId])).rows;
    });

    app.post("/lessons/:id/switch", async (req, reply) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      const { on } = z.object({ on: z.boolean() }).parse(req.body);
      const found = await withTransaction(db, (tx) => switchLesson(tx, req.principal!.id, id, on));
      return found ? { ok: true } : reply.code(404).send({ error: "lesson_not_found" });
    });
  };
}

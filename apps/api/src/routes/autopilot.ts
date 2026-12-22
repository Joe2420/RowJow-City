import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import { recordAudit } from "../audit.js";
import { requireOwner } from "../auth.js";
import { autopilotTick, budgetPace, loadSettings, townhallTrigger } from "../autopilot.js";
import { AUTOPILOT } from "./townhall.js";

const Settings = z.object({
  autopilot: z.boolean().optional(),
  idleWork: z.boolean().optional(),
  maxAutoTasksPerDay: z.number().int().min(0).max(20).optional(),
});

/** Owner-only switch and status for the Townhall autopilot. */
export function autopilotRoutes({ config, db }: AppDeps): FastifyPluginAsync {
  return async (app) => {
    app.addHook("preHandler", requireOwner(db));
    const owner = (req: { principal: { id: string } | null }) => req.principal!.id;

    app.get("/townhall-autopilot", async () => {
      const today = await db.query<{ n: string }>("SELECT count(*) AS n FROM tasks WHERE requested_by = $1 AND created_at >= date_trunc('day', now())", [AUTOPILOT]);
      const pace = await budgetPace(db);
      const settings = await loadSettings(db);
      const next = await townhallTrigger(db, pace);
      return { ...settings, autoTasksToday: Number(today.rows[0]!.n), pace, nextTownhall: { why: settings.autopilot ? next.why : "The autopilot is off: you call each Townhall yourself.", reportsWaiting: next.reportsWaiting } };
    });

    app.post("/townhall-autopilot", async (req) => {
      const b = Settings.parse(req.body ?? {});
      await db.query(
        `UPDATE townhall_settings SET autopilot = COALESCE($1, autopilot), idle_work = COALESCE($2, idle_work),
                max_auto_tasks_per_day = COALESCE($3, max_auto_tasks_per_day), updated_by = $4, updated_at = now() WHERE id`,
        [b.autopilot ?? null, b.idleWork ?? null, b.maxAutoTasksPerDay ?? null, `owner:${owner(req)}`],
      );
      await recordAudit(db, { actorType: "owner", actorId: owner(req), action: "townhall.autopilot.settings", targetType: "townhall", targetId: null, args: b, outcome: "succeeded" });
      return loadSettings(db);
    });

    // Run one tick now instead of waiting for the next minute.
    app.post("/townhall-autopilot/run", async () => autopilotTick(db, config.STOP_FILE, config.USD_PER_EUR));
  };
}

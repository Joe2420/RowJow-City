import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import { recordAudit } from "../audit.js";
import { townAlerts } from "../alerts.js";
import { requireOwner } from "../auth.js";
import { autoBackup } from "../auto-backup.js";
import { rollMonthlyBudgets } from "../budgets.js";
import { withTransaction } from "../db.js";
import { exportZip } from "../export.js";
import { halfPriceMode } from "../half-price.js";
import { checkServices, servicesOf } from "../services.js";
import { townNow } from "../town-now.js";

const BACKUP = /^rowjow-(auto-)?(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z\.dump$/;
const Limit = z.object({
  scopeType: z.enum(["global", "department", "project", "agent", "provider"]), scopeId: z.string().min(1).max(200),
  limit: z.number().min(0).max(1000), warnAtPct: z.number().int().min(1).max(100),
});

/** Alerts, and what the settings page shows and changes. Owner only. */
export function settingsRoutes({ config, db, backups, keeper, model }: AppDeps): FastifyPluginAsync {
  return async (app) => {
    app.addHook("preHandler", requireOwner(db));

    app.get("/alerts", async () => {
      await rollMonthlyBudgets(db);
      return townAlerts(db, config.STOP_FILE);
    });

    app.get("/town-now", async () => townNow(db, config.STOP_FILE, config.USD_PER_EUR));

    app.get("/settings", async () => {
      const files = backups && existsSync(backups.dir) ? readdirSync(backups.dir).flatMap((name) => {
        const m = BACKUP.exec(name);
        return m ? [{ name, automatic: !!m[1], at: `${m[2]}T${m[3]}:${m[4]}:${m[5]}.${m[6]}Z`, bytes: statSync(path.join(backups.dir, name)).size }] : [];
      }).sort((a, b) => b.at.localeCompare(a.at)) : [];
      const half = (await db.query<{ calls: number; usd: number }>(
        "SELECT count(*)::int AS calls, COALESCE(sum(amount), 0)::float AS usd FROM cost_entries WHERE source LIKE 'anthropic batch%' AND occurred_at >= date_trunc('month', now())")).rows[0]!;
      return {
        // At half price, what was paid is also what was saved.
        halfPrice: { mode: await halfPriceMode(db), available: !!model.batch, calls: half.calls, savedUsd: half.usd },
        models: [
          { use: "Writing: reports, code, scripts, Townhall proposals", model: config.AGENT_MODEL },
          { use: "Reviews by the Auditor", model: config.AGENT_MODEL_REVIEW || config.AGENT_MODEL },
          { use: "Simple steps: research plans, picking pages", model: config.AGENT_MODEL_LIGHT || config.AGENT_MODEL },
        ],
        taskLimit: { calls: config.TASK_MAX_CALLS, usd: config.TASK_MAX_USD },
        backups: { everyHours: backups?.everyHours ?? 0, files: files.slice(0, 20) },
      };
    });

    app.post("/settings/half-price", async (req) => {
      const { mode } = z.object({ mode: z.enum(["town", "all", "off"]) }).parse(req.body);
      await withTransaction(db, async (tx) => {
        await tx.query("UPDATE townhall_settings SET half_price = $1, updated_by = $2, updated_at = now() WHERE id", [mode, `owner:${req.principal!.id}`]);
        await recordAudit(tx, { actorType: "owner", actorId: req.principal!.id, action: "settings.half_price", args: { mode }, outcome: "succeeded" });
      });
      return { ok: true };
    });

    // Apart from the rest: it waits for programs that may not answer.
    app.get("/services", async () => checkServices(servicesOf(config)));

    app.post("/budgets/limit", async (req, reply) => {
      const b = Limit.parse(req.body);
      const done = await withTransaction(db, async (tx) => {
        const old = (await tx.query<{ id: string; lim: number }>(
          "SELECT id, limit_amount::float AS lim FROM budgets WHERE scope_type = $1 AND scope_id = $2 AND period = 'monthly' AND status = 'active' FOR UPDATE", [b.scopeType, b.scopeId])).rows[0];
        if (!old) return false;
        await tx.query("UPDATE budgets SET limit_amount = $2, warn_at_pct = $3, updated_at = now() WHERE id = $1", [old.id, b.limit, b.warnAtPct]);
        await recordAudit(tx, { actorType: "owner", actorId: req.principal!.id, action: "budget.limit", targetType: b.scopeType, targetId: b.scopeId, args: { from: old.lim, to: b.limit, warnAtPct: b.warnAtPct }, outcome: "succeeded" });
        return true;
      });
      return done ? { ok: true } : reply.code(404).send({ error: "budget_not_found" });
    });

    app.get("/town", async () => ({ kept: (await keeper?.running()) ?? false }));

    // Frees the PC, for a game or an update. The program that keeps the Town running does it, so it isn't started again at once.
    app.post("/town/stop", async (req, reply) => {
      const { hours } = z.object({ hours: z.number().int().min(1).max(24).nullable() }).parse(req.body);
      if (!keeper || !(await keeper.running())) return reply.code(409).send({ error: "town_runs_in_its_own_window", detail: "The Town was started in its own window. Stop it there." });
      const until = hours ? new Date(Date.now() + hours * 3_600_000).toISOString() : null;
      await recordAudit(db, { actorType: "owner", actorId: req.principal!.id, action: "town.stop", args: { hours, until }, outcome: "succeeded" });
      // This program ends too, so the answer goes out first.
      setTimeout(() => void keeper.stop(hours), 500);
      return reply.code(202).send({ ok: true, until });
    });

    let running = false;
    app.post("/backups", async (req, reply) => {
      if (!backups) return reply.code(503).send({ error: "backups_are_off" });
      if (running) return reply.code(409).send({ error: "a_backup_is_already_running" });
      running = true;
      const by = { actorType: "owner" as const, actorId: req.principal!.id, action: "backup.run" };
      try {
        const r = await autoBackup({ dir: backups.dir, dump: backups.dump, everyHours: 0, byHand: true });
        await recordAudit(db, { ...by, args: { file: path.basename(r.file!), bytes: r.bytes }, outcome: "succeeded" });
        return reply.code(201).send({ name: path.basename(r.file!), bytes: r.bytes });
      } catch (e) {
        const error = (e as Error).message.slice(0, 300);
        await recordAudit(db, { ...by, args: { error }, outcome: "failed" });
        return reply.code(502).send({ error: "backup_failed", detail: `The backup failed: ${error}` });
      } finally {
        running = false;
      }
    });

    app.get("/export", async (req, reply) => {
      const now = new Date();
      const data = await exportZip(db, now);
      await recordAudit(db, { actorType: "owner", actorId: req.principal!.id, action: "data.export", args: { bytes: data.length }, outcome: "succeeded" });
      return reply.header("content-type", "application/zip").header("content-disposition", `attachment; filename="rowjow-export-${now.toISOString().slice(0, 10)}.zip"`).send(Buffer.from(data));
    });
  };
}

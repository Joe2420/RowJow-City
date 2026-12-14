import type { FastifyPluginAsync } from "fastify";
import type { AppDeps } from "../app.js";
import { requireOwner } from "../auth.js";

/**
 * Owner-only, read-only view of the Trading Lab's latest playbook: which
 * strategies work on which pair (keep), which are still being tried (testing),
 * which were dropped (dump), and the losing conditions the bot remembers to
 * avoid. Built from the bots' demo trades; nothing here trades.
 */
export function labRoutes({ db }: AppDeps): FastifyPluginAsync {
  return async (app) => {
    app.addHook("preHandler", requireOwner(db));
    app.get("/lab/playbook", async () => {
      const res = await db.query(
        "SELECT id, created_at, trades_seen, playbook, changes FROM trading_lab_playbooks ORDER BY id DESC LIMIT 1",
      );
      return res.rows[0] ?? null;
    });
  };
}

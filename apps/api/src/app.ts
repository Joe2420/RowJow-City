import cookie from "@fastify/cookie";
import Fastify, { type FastifyInstance } from "fastify";
import { ZodError } from "zod";
import { recordAudit } from "./audit.js";
import { resolvePrincipal } from "./auth.js";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { agentRoutes } from "./routes/agent.js";
import { authRoutes } from "./routes/auth.js";
import { ownerRoutes } from "./routes/owner.js";

export interface AppDeps {
  config: Config;
  db: Db;
}

export async function buildApp({ config, db }: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({
    logger: config.NODE_ENV === "test" ? false : { level: "info", redact: ["req.headers.authorization", "req.headers.cookie"] },
    bodyLimit: 256 * 1024,
    trustProxy: false,
  });

  // JSON bodies only: a browser on another site cannot send JSON without a CORS preflight, which we never answer.
  app.removeContentTypeParser("text/plain");

  await app.register(cookie);
  app.decorateRequest("principal", null);

  // Refuse cross-site requests to state-changing routes.
  app.addHook("onRequest", async (req, reply) => {
    const origin = req.headers.origin;
    if (req.method !== "GET" && req.method !== "HEAD" && origin && !config.allowedOrigins.includes(origin)) {
      await recordAudit(db, {
        actorType: "anonymous",
        action: "api.cross_origin",
        targetType: "route",
        targetId: `${req.method} ${req.url}`,
        args: { origin },
        outcome: "refused",
      });
      return reply.code(403).send({ error: "origin_not_allowed" });
    }
    req.principal = await resolvePrincipal(db, req);
  });

  app.addHook("onSend", async (_req, reply, payload) => {
    reply.header("x-content-type-options", "nosniff");
    reply.header("x-frame-options", "DENY");
    reply.header("referrer-policy", "no-referrer");
    reply.header("cache-control", "no-store");
    return payload;
  });

  app.setErrorHandler(async (err, req, reply) => {
    if (err instanceof ZodError) return reply.code(400).send({ error: "invalid_request", issues: err.issues });
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) req.log.error(err);
    return reply.code(status).send({ error: status >= 500 ? "internal_error" : (err as Error).message });
  });

  app.get("/health", async () => ({ ok: true }));

  await app.register(authRoutes({ config, db }), { prefix: "/auth" });
  await app.register(ownerRoutes({ config, db }), { prefix: "/api" });
  await app.register(agentRoutes({ config, db }), { prefix: "/agent" });

  return app;
}

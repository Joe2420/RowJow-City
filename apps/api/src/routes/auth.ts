import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import { recordAudit } from "../audit.js";
import { SESSION_COOKIE, createSession, sha256Hex, verifyOwnerPassword } from "../auth.js";

const Login = z.object({ username: z.string().min(1).max(100), password: z.string().min(1).max(1000) });

const WINDOW_MS = 15 * 60_000;
const MAX_FAILURES = 5;

export function authRoutes({ config, db }: AppDeps): FastifyPluginAsync {
  // Per-IP failure counter. The API listens on localhost only, so this mainly slows local guessing.
  const failures = new Map<string, number[]>();

  return async (app) => {
    app.post("/login", async (req, reply) => {
      const recent = (failures.get(req.ip) ?? []).filter((t) => Date.now() - t < WINDOW_MS);
      if (recent.length >= MAX_FAILURES) {
        await recordAudit(db, { actorType: "anonymous", action: "owner.login", args: { ip: req.ip, locked: true }, outcome: "refused" });
        return reply.code(429).send({ error: "too_many_attempts" });
      }
      const body = Login.parse(req.body);
      // Counted before the slow password check, so tries sent at the same moment can't slip past the limit.
      failures.set(req.ip, [...recent, Date.now()]);
      const ownerId = await verifyOwnerPassword(db, body.username, body.password);
      if (!ownerId) {
        await recordAudit(db, { actorType: "anonymous", action: "owner.login", args: { username: body.username, ip: req.ip }, outcome: "refused" });
        return reply.code(401).send({ error: "invalid_credentials" });
      }
      failures.delete(req.ip);
      const session = await createSession(db, ownerId, config.SESSION_HOURS);
      await recordAudit(db, { actorType: "owner", actorId: ownerId, action: "owner.login", args: { ip: req.ip }, outcome: "succeeded" });
      reply.setCookie(SESSION_COOKIE, session.token, {
        httpOnly: true,
        sameSite: "strict",
        secure: config.NODE_ENV === "production",
        path: "/",
        expires: session.expiresAt,
      });
      return { ok: true, expiresAt: session.expiresAt.toISOString() };
    });

    // Lets the console ask "am I logged in?" without counting as a refused owner call.
    app.get("/session", async (req) => {
      if (req.principal?.type !== "owner") return { owner: null };
      const r = await db.query("SELECT id, username FROM owners WHERE id = $1", [req.principal.id]);
      return { owner: r.rows[0] ?? null };
    });

    app.post("/logout", async (req, reply) => {
      const token = req.cookies[SESSION_COOKIE];
      if (token) {
        await db.query("UPDATE owner_sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL", [sha256Hex(token)]);
        if (req.principal?.type === "owner") {
          await recordAudit(db, { actorType: "owner", actorId: req.principal.id, action: "owner.logout", outcome: "succeeded" });
        }
      }
      reply.clearCookie(SESSION_COOKIE, { path: "/" });
      return { ok: true };
    });
  };
}

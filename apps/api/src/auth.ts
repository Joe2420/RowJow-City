import { createHash, randomBytes } from "node:crypto";
import { hash as argonHash, verify as argonVerify } from "@node-rs/argon2";
import type { FastifyReply, FastifyRequest } from "fastify";
import { recordAudit } from "./audit.js";
import type { Db, Queryable } from "./db.js";

export const SESSION_COOKIE = "rj_session";

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function newToken(prefix: string): string {
  return `${prefix}_${randomBytes(32).toString("base64url")}`;
}

// Argon2id with OWASP-recommended minimums.
const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export function hashPassword(password: string): Promise<string> {
  return argonHash(password, ARGON);
}

// Used when the username is unknown so timing does not reveal it.
let dummyHash: Promise<string> | null = null;

export async function verifyOwnerPassword(db: Queryable, username: string, password: string): Promise<string | null> {
  const res = await db.query<{ id: string; password_hash: string }>(
    "SELECT id, password_hash FROM owners WHERE username = $1",
    [username],
  );
  const row = res.rows[0];
  if (!row) {
    dummyHash ??= hashPassword(randomBytes(16).toString("hex"));
    await argonVerify(await dummyHash, password).catch(() => false);
    return null;
  }
  const ok = await argonVerify(row.password_hash, password).catch(() => false);
  return ok ? row.id : null;
}

export async function createSession(db: Queryable, ownerId: string, hours: number): Promise<{ token: string; expiresAt: Date }> {
  const token = newToken("rjs");
  const expiresAt = new Date(Date.now() + hours * 3600_000);
  await db.query("INSERT INTO owner_sessions (token_hash, owner_id, expires_at) VALUES ($1, $2, $3)", [
    sha256Hex(token),
    ownerId,
    expiresAt,
  ]);
  return { token, expiresAt };
}

export interface Principal {
  type: "owner" | "agent";
  id: string;
}

declare module "fastify" {
  interface FastifyRequest {
    principal: Principal | null;
  }
}

/** Resolves the caller from a session cookie (owner) or a bearer token (agent). Never both. */
export async function resolvePrincipal(db: Db, req: FastifyRequest): Promise<Principal | null> {
  const auth = req.headers.authorization;
  const cookie = req.cookies[SESSION_COOKIE];
  if (auth && cookie) return null; // ambiguous: refuse rather than guess
  if (auth) {
    const m = /^Bearer (rja_[A-Za-z0-9_-]{20,})$/.exec(auth);
    if (!m) return null;
    const res = await db.query<{ agent_id: string }>(
      "SELECT agent_id FROM agent_tokens WHERE token_hash = $1 AND revoked_at IS NULL",
      [sha256Hex(m[1]!)],
    );
    return res.rows[0] ? { type: "agent", id: res.rows[0].agent_id } : null;
  }
  if (cookie) {
    const res = await db.query<{ owner_id: string }>(
      "SELECT owner_id FROM owner_sessions WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now()",
      [sha256Hex(cookie)],
    );
    return res.rows[0] ? { type: "owner", id: res.rows[0].owner_id } : null;
  }
  return null;
}

/** Refuses and audits any call that is not from the owner. */
export function requireOwner(db: Db) {
  return async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (req.principal?.type === "owner") return;
    await recordAudit(db, {
      actorType: req.principal?.type ?? "anonymous",
      actorId: req.principal?.id ?? null,
      action: "api.owner_route",
      targetType: "route",
      targetId: `${req.method} ${req.routeOptions.url ?? req.url}`,
      args: { ip: req.ip },
      outcome: "refused",
    });
    await reply.code(req.principal ? 403 : 401).send({ error: req.principal ? "owner_only" : "unauthenticated" });
  };
}

/** Refuses and audits any call that is not from an agent token. */
export function requireAgent(db: Db) {
  return async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (req.principal?.type === "agent") return;
    await recordAudit(db, {
      actorType: req.principal?.type ?? "anonymous",
      actorId: req.principal?.id ?? null,
      action: "api.agent_route",
      targetType: "route",
      targetId: `${req.method} ${req.routeOptions.url ?? req.url}`,
      args: { ip: req.ip },
      outcome: "refused",
    });
    await reply.code(401).send({ error: "agent_token_required" });
  };
}


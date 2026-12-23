import type { FastifyPluginAsync } from "fastify";
import type pg from "pg";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import { recordAudit } from "../audit.js";
import { requireOwner } from "../auth.js";
import { withTransaction } from "../db.js";
import { fitDraft, plainDraft, type Drafted, type Known } from "../department-draft.js";
import { BUILT_IN, hireFor, MAX_HOUSES, MAX_TOP, staffKeysFile, stillInUse } from "../departments.js";
import { readStop } from "../stop.js";

const Name = z.string().trim().min(3).max(60);
const Purpose = z.string().trim().max(1000);
const Metrics = z.array(z.string().trim().min(1).max(200)).max(10);
const Long = z.string().trim().max(2000);
const NewDepartment = z.object({ name: Name, purpose: Purpose.default(""), parentId: z.string().uuid().nullable().default(null), successMetrics: Metrics.default([]), operatingRules: Long.default(""), riskNotes: Long.default("") });
const Patch = z.object({ name: Name.optional(), purpose: Purpose.optional(), successMetrics: Metrics.optional(), operatingRules: Long.optional(), riskNotes: Long.optional() });
const Wish = z.object({ wish: z.string().trim().min(8).max(1000) });
const Hire = z.object({ name: z.string().trim().min(2).max(100).optional(), mission: z.string().trim().max(2000).optional() });
const Reason = z.object({ reason: z.string().trim().min(3).max(1000) });
const Uuid = z.object({ id: z.string().uuid() });

interface Row { id: string; name: string; purpose: string; parent_id: string | null; status: string; success_metrics: string[]; operating_rules: string; risk_notes: string }
type Out = { code: number; body: Record<string, unknown> };
const no = (code: number, error: string, detail?: string): Out => ({ code, body: { error, ...(detail ? { detail } : {}) } });

/** The owner's own departments: add, change, staff, close and reopen. Owner only, all audited. */
export function departmentRoutes({ config, db, drafter }: AppDeps): FastifyPluginAsync {
  return async (app) => {
    app.addHook("preHandler", requireOwner(db));
    const owner = (req: { principal: { id: string } | null }) => req.principal!.id;
    const audit = (tx: pg.PoolClient, by: string, action: string, id: string, args: Record<string, unknown>) =>
      recordAudit(tx, { actorType: "owner", actorId: by, action, targetType: "department", targetId: id, args, outcome: "succeeded" });
    /** One change at a time, so names and plots can't be taken twice. */
    const change = (fn: (tx: pg.PoolClient) => Promise<Out>) => withTransaction(db, async (tx) => {
      await tx.query("SELECT pg_advisory_xact_lock(hashtext('rowjow.departments'))");
      return fn(tx);
    });
    const load = async (tx: pg.PoolClient, id: string) => (await tx.query<Row>("SELECT id, name, purpose, parent_id, status, success_metrics, operating_rules, risk_notes FROM departments WHERE id = $1 FOR UPDATE", [id])).rows[0];
    const taken = async (tx: pg.PoolClient, name: string, except: string | null) => !!(await tx.query("SELECT 1 FROM departments WHERE lower(name) = lower($1) AND id IS DISTINCT FROM $2", [name, except])).rowCount;
    /** Why there is no plot for it, or null. */
    const noRoom = async (tx: pg.PoolClient, parentId: string | null): Promise<Out | null> => {
      const n = (await tx.query<{ n: number }>("SELECT count(*)::int AS n FROM departments WHERE parent_id IS NOT DISTINCT FROM $1 AND status <> 'archived'", [parentId])).rows[0]!.n;
      if (!parentId) return n >= MAX_TOP ? no(409, "town_is_full") : null;
      const p = await load(tx, parentId);
      if (!p || p.status === "archived") return no(404, "parent_not_found");
      if (p.parent_id) return no(409, "a_house_cannot_have_houses");
      return n >= MAX_HOUSES ? no(409, "village_is_full") : null;
    };

    app.get("/departments", async (req) => {
      const { closed } = z.object({ closed: z.enum(["true", "false"]).default("false") }).parse(req.query);
      return (await db.query<Row>("SELECT * FROM departments WHERE (status = 'archived') = $1 ORDER BY created_at, name", [closed === "true"])).rows.map((d) => ({ ...d, built_in: BUILT_IN.has(d.name) }));
    });

    // A filled-in form from one sentence. Nothing is made: joe reads it, changes it and adds it himself.
    let drafting = false;
    app.post("/departments/draft", async (req, reply) => {
      const { wish } = Wish.parse(req.body);
      const stop = await readStop(db, config.STOP_FILE);
      if (stop.globalStop || stop.stopFile) return reply.code(409).send({ error: "emergency_stop_active" });
      if (drafting) return reply.code(409).send({ error: "draft_already_running" });
      drafting = true;
      try {
        const known = (await db.query<Known>("SELECT id, name, purpose, parent_id, status FROM departments ORDER BY created_at, name")).rows;
        let out: Drafted;
        let note: string | null = null;
        try {
          out = fitDraft(await drafter.draft(wish, known), known);
        } catch (e) {
          req.log.warn({ err: e }, "the local model gave no department draft");
          out = plainDraft(wish, known);
          note = "The free local model gave no usable draft (is Ollama running?), so this is only your own sentence. Fill in the rest yourself, or try again.";
        }
        const by = note ? "plain" : "model";
        await withTransaction(db, (tx) => recordAudit(tx, { actorType: "owner", actorId: owner(req), action: "department.draft", targetType: "department", args: { wish, by, name: out.draft.name }, outcome: "succeeded" }));
        return { by, note, ...out };
      } finally {
        drafting = false;
      }
    });

    app.post("/departments", async (req, reply) => {
      const b = NewDepartment.parse(req.body);
      const out = await change(async (tx) => {
        if (await taken(tx, b.name, null)) return no(409, "name_is_taken");
        const full = await noRoom(tx, b.parentId);
        if (full) return full;
        const row = (await tx.query<Row>("INSERT INTO departments (name, purpose, parent_id, status, created_by, success_metrics, operating_rules, risk_notes) VALUES ($1, $2, $3, 'active', $4, $5, $6, $7) RETURNING *", [b.name, b.purpose, b.parentId, `owner:${owner(req)}`, JSON.stringify(b.successMetrics), b.operatingRules, b.riskNotes])).rows[0]!;
        await audit(tx, owner(req), "department.create", row.id, { ...b });
        return { code: 201, body: { ...row } };
      });
      return reply.code(out.code).send(out.body);
    });

    app.patch("/departments/:id", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const b = Patch.parse(req.body);
      const out = await change(async (tx) => {
        const d = await load(tx, id);
        if (!d || d.status === "archived") return no(404, "department_not_found");
        if (b.name && b.name !== d.name) {
          if (BUILT_IN.has(d.name)) return no(409, "name_is_fixed");
          if (await taken(tx, b.name, id)) return no(409, "name_is_taken");
        }
        await tx.query("UPDATE departments SET name = $2, purpose = $3, success_metrics = $4, operating_rules = $5, risk_notes = $6, updated_at = now() WHERE id = $1", [id, b.name ?? d.name, b.purpose ?? d.purpose, JSON.stringify(b.successMetrics ?? d.success_metrics), b.operatingRules ?? d.operating_rules, b.riskNotes ?? d.risk_notes]);
        await audit(tx, owner(req), "department.update", id, { from: { name: d.name, purpose: d.purpose, successMetrics: d.success_metrics, operatingRules: d.operating_rules, riskNotes: d.risk_notes }, to: b });
        return { code: 200, body: { ok: true } };
      });
      return reply.code(out.code).send(out.body);
    });

    app.post("/departments/:id/hire", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const b = Hire.parse(req.body ?? {});
      const stop = await readStop(db, config.STOP_FILE);
      if (stop.globalStop || stop.stopFile) return reply.code(409).send({ error: "emergency_stop_active" });
      const out = await change(async (tx) => {
        const d = await load(tx, id);
        if (!d || d.status === "archived") return no(404, "department_not_found");
        if (BUILT_IN.has(d.name)) return no(409, "has_its_own_staff");
        if ((await tx.query("SELECT 1 FROM agents WHERE department_id = $1 AND role = 'specialist' AND status <> 'retired'", [id])).rowCount) return no(409, "already_staffed");
        await tx.query("UPDATE departments SET status = 'active', updated_at = now() WHERE id = $1", [id]);
        return { code: 201, body: { ...await hireFor(tx, owner(req), d, b, staffKeysFile(config.STAFF_KEYS_FILE)) } };
      });
      return reply.code(out.code).send(out.body);
    });

    // Close: off the map, no new work, its agents paused. Nothing is deleted, and it can be reopened.
    app.post("/departments/:id/close", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const { reason } = Reason.parse(req.body);
      const out = await change(async (tx) => {
        const d = await load(tx, id);
        if (!d || d.status === "archived") return no(404, "department_not_found");
        if (BUILT_IN.has(d.name)) return no(409, "department_is_built_in");
        const uses = await stillInUse(tx, id);
        if (uses.length) return no(409, "still_in_use", `It still has ${uses.join(", ")}. Finish, cancel or close those first.`);
        await tx.query("UPDATE departments SET status = 'archived', updated_at = now() WHERE id = $1", [id]);
        const paused = await tx.query("UPDATE agents SET status = 'paused', updated_at = now() WHERE department_id = $1 AND status = 'active'", [id]);
        // Follow-ups and ideas meant for it would start work in a closed department.
        const dropped = await tx.query("UPDATE townhall_proposals SET decision = 'rejected', decided_at = now(), decision_note = 'Its department was closed.' WHERE department_id = $1 AND decision = 'pending'", [id]);
        await tx.query("UPDATE opportunities SET department_id = NULL WHERE department_id = $1 AND status NOT IN ('approved','dropped')", [id]);
        await audit(tx, owner(req), "department.close", id, { reason, agentsPaused: paused.rowCount, proposalsRejected: dropped.rowCount });
        return { code: 200, body: { ok: true } };
      });
      return reply.code(out.code).send(out.body);
    });

    app.post("/departments/:id/reopen", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const out = await change(async (tx) => {
        const d = await load(tx, id);
        if (!d || d.status !== "archived") return no(404, "closed_department_not_found");
        const full = await noRoom(tx, d.parent_id);
        if (full) return full;
        await tx.query("UPDATE departments SET status = 'active', updated_at = now() WHERE id = $1", [id]);
        await audit(tx, owner(req), "department.reopen", id, {});
        return { code: 200, body: { ok: true } };
      });
      return reply.code(out.code).send(out.body);
    });
  };
}

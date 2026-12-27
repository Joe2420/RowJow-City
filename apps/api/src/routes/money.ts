import { randomUUID } from "node:crypto";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import { recordAudit } from "../audit.js";
import { requireOwner } from "../auth.js";
import { withTransaction } from "../db.js";
import { addFixedCost, endFixedCost, fixedCosts } from "../fixed-costs.js";
import { departmentPnl, monthRange } from "../ledger.js";

/**
 * Income stage E1: the money ledger. Owner only.
 *
 * Agents cannot write here at all, so no agent can book income for itself.
 * In E2, read-only importers (Stripe, the journal's trades feed, YouTube)
 * will add rows as "importer:<name>". Recording money changes nothing outside
 * the Town, so it stays open during an emergency stop.
 */

const Amount = z.coerce.number().positive().max(1_000_000_000).refine((n) => Math.round(n * 10_000) === n * 10_000, "at most 4 decimals");

const NewEntry = z.object({
  departmentId: z.string().uuid().nullable(),
  /** The project it belongs to; the row then goes to that project's department. */
  projectId: z.string().uuid().optional(),
  kind: z.enum(["revenue", "cost", "avoided_cost", "owner_transfer"]),
  status: z.enum(["forecast", "pending", "actual"]),
  amount: Amount,
  currency: z.enum(["EUR", "USD"]).default("EUR"),
  source: z.string().trim().min(1).max(300).optional(),
  externalRef: z.string().trim().min(1).max(300).optional(),
  product: z.string().trim().min(1).max(200).optional(),
  note: z.string().max(2000).default(""),
  taskId: z.string().uuid().optional(),
  occurredAt: z.string().datetime().optional(),
}).refine((e) => e.status !== "actual" || e.source, { message: "an actual amount needs a source", path: ["source"] });

const Internal = z.object({
  /** The department that pays (debit). */
  fromDepartmentId: z.string().uuid(),
  /** The department that earns (credit). */
  toDepartmentId: z.string().uuid(),
  amount: Amount,
  currency: z.enum(["EUR", "USD"]).default("EUR"),
  status: z.enum(["forecast", "actual"]).default("actual"),
  note: z.string().trim().min(3).max(2000),
  taskId: z.string().uuid().optional(),
}).refine((e) => e.fromDepartmentId !== e.toDepartmentId, { message: "a department cannot pay itself", path: ["toDepartmentId"] });

const Fixed = z.object({
  name: z.string().trim().min(2).max(100), departmentId: z.string().uuid().nullable().default(null), amount: Amount,
  currency: z.enum(["EUR", "USD"]).default("EUR"), every: z.enum(["month", "year"]), firstOn: z.string().date(),
});
const Reverse = z.object({ reason: z.string().trim().min(3).max(1000) });
const Uuid = z.object({ id: z.string().uuid() });

const ENTRY_COLUMNS = `id, seq_no, department_id, project_id, kind, status, amount, currency, source, external_ref, product, note,
                       task_id, pair_id, reverses_id, recorded_by, occurred_at, created_at`;

function pgCode(err: unknown): string | undefined {
  return (err as { code?: string }).code;
}

export function moneyRoutes({ config, db }: AppDeps): FastifyPluginAsync {
  return async (app) => {
    app.addHook("preHandler", requireOwner(db));
    const owner = (req: { principal: { id: string } | null }) => req.principal!.id;

    app.get("/money/pnl", async (req) => {
      const q = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional() }).parse(req.query);
      const { from, to } = monthRange(q.month);
      return departmentPnl(db, from, to, config.USD_PER_EUR);
    });

    // Costs that come back every month or year; the Town books each on its day.
    app.get("/money/fixed", async () => fixedCosts(db, config.USD_PER_EUR));
    app.post("/money/fixed", async (req, reply) => {
      const b = Fixed.parse(req.body);
      const r = await withTransaction(db, (tx) => addFixedCost(tx, owner(req), b));
      return "error" in r ? reply.code(r.code).send({ error: r.error }) : reply.code(201).send(r);
    });
    app.delete("/money/fixed/:id", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      return (await withTransaction(db, (tx) => endFixedCost(tx, owner(req), id))) ? { ok: true } : reply.code(404).send({ error: "not_found" });
    });

    app.get("/money/entries", async (req) => {
      const q = z.object({
        departmentId: z.string().uuid().optional(),
        limit: z.coerce.number().int().min(1).max(500).default(100),
      }).parse(req.query);
      const res = await db.query(
        `SELECT id, origin, department_id, project_id, kind, status, amount, currency, source, external_ref, product, note, task_id, recorded_by, occurred_at
           FROM department_money WHERE ($1::uuid IS NULL OR department_id = $1)
          ORDER BY occurred_at DESC LIMIT $2`,
        [q.departmentId ?? null, q.limit],
      );
      return res.rows;
    });

    app.post("/money/entries", async (req, reply) => {
      const e = NewEntry.parse(req.body);
      let departmentId = e.departmentId;
      if (e.projectId) {
        const p = (await db.query<{ department_id: string }>("SELECT department_id FROM projects WHERE id = $1", [e.projectId])).rows[0];
        if (!p) return reply.code(400).send({ error: "unknown_project" });
        if (departmentId && departmentId !== p.department_id) return reply.code(400).send({ error: "project_is_in_another_department" });
        departmentId = p.department_id;
      }
      try {
        const row = await withTransaction(db, async (tx) => {
          const res = await tx.query(
            `INSERT INTO ledger_entries (department_id, kind, status, amount, currency, source, external_ref, product, note, task_id, recorded_by, occurred_at, project_id)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'owner',COALESCE($11::timestamptz, now()),$12) RETURNING ${ENTRY_COLUMNS}`,
            [departmentId, e.kind, e.status, e.amount, e.currency, e.source ?? null, e.externalRef ?? null, e.product ?? null,
              e.note, e.taskId ?? null, e.occurredAt ?? null, e.projectId ?? null],
          );
          const r = res.rows[0];
          await recordAudit(tx, {
            actorType: "owner", actorId: owner(req), action: "ledger.record", targetType: "department", targetId: departmentId ?? "town",
            args: { entryId: r.id, projectId: e.projectId, kind: e.kind, status: e.status, amount: e.amount, currency: e.currency, source: e.source, externalRef: e.externalRef, product: e.product },
            outcome: "succeeded",
          });
          return r;
        });
        return reply.code(201).send(row);
      } catch (err) {
        if (pgCode(err) === "23505") return reply.code(409).send({ error: "already_booked", detail: "this external reference is already in the ledger" });
        if (pgCode(err) === "23503") return reply.code(400).send({ error: "unknown_department_or_task" });
        throw err;
      }
    });

    app.post("/money/internal", async (req, reply) => {
      const e = Internal.parse(req.body);
      const pairId = randomUUID();
      try {
        const rows = await withTransaction(db, async (tx) => {
          const ins = (dept: string, kind: string) => tx.query(
            `INSERT INTO ledger_entries (department_id, kind, status, amount, currency, source, note, task_id, pair_id, recorded_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'owner') RETURNING ${ENTRY_COLUMNS}`,
            [dept, kind, e.status, e.amount, e.currency, e.status === "actual" ? `internal:${pairId}` : null, e.note, e.taskId ?? null, pairId],
          );
          const debit = (await ins(e.fromDepartmentId, "internal_debit")).rows[0];
          const credit = (await ins(e.toDepartmentId, "internal_credit")).rows[0];
          await recordAudit(tx, {
            actorType: "owner", actorId: owner(req), action: "ledger.internal", targetType: "department", targetId: e.toDepartmentId,
            args: { pairId, from: e.fromDepartmentId, to: e.toDepartmentId, amount: e.amount, currency: e.currency, status: e.status },
            outcome: "succeeded",
          });
          return [debit, credit];
        });
        return reply.code(201).send({ pairId, entries: rows });
      } catch (err) {
        if (pgCode(err) === "23503") return reply.code(400).send({ error: "unknown_department_or_task" });
        throw err;
      }
    });

    app.post("/money/entries/:id/reverse", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const { reason } = Reverse.parse(req.body);
      try {
        const row = await withTransaction(db, async (tx) => {
          const orig = (await tx.query(`SELECT ${ENTRY_COLUMNS} FROM ledger_entries WHERE id = $1`, [id])).rows[0];
          if (!orig) return null;
          if (orig.pair_id || orig.reverses_id) return "not_reversible" as const;
          const res = await tx.query(
            `INSERT INTO ledger_entries (department_id, kind, status, amount, currency, source, product, note, task_id, reverses_id, recorded_by, project_id)
             VALUES ($1,$2,$3,-$4::numeric,$5,$6,$7,$8,$9,$10,'owner',$11) RETURNING ${ENTRY_COLUMNS}`,
            [orig.department_id, orig.kind, orig.status, orig.amount, orig.currency, orig.source ? `reversal of ${orig.source}`.slice(0, 300) : null,
              orig.product, reason, orig.task_id, orig.id, orig.project_id],
          );
          await recordAudit(tx, {
            actorType: "owner", actorId: owner(req), action: "ledger.reverse", targetType: "department", targetId: orig.department_id ?? "town",
            args: { entryId: orig.id, reversalId: res.rows[0].id, reason },
            outcome: "succeeded",
          });
          return res.rows[0];
        });
        if (row === null) return reply.code(404).send({ error: "not_found" });
        if (row === "not_reversible") return reply.code(409).send({ error: "not_reversible", detail: "reversals and internal pairs cannot be reversed; book an opposite pair instead" });
        return reply.code(201).send(row);
      } catch (err) {
        if (pgCode(err) === "23505") return reply.code(409).send({ error: "already_reversed" });
        throw err;
      }
    });
  };
}

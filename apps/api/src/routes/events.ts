import type { FastifyPluginAsync } from "fastify";
import pg from "pg";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import { requireOwner } from "../auth.js";
import type { Db } from "../db.js";

export interface TownEvent {
  seq_no: string;
  occurred_at: Date;
  actor_type: string;
  actor_id: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  outcome: string;
  args_summary: unknown;
}

const EVENT_COLUMNS = "seq_no, occurred_at, actor_type, actor_id, action, target_type, target_id, outcome, args_summary";

/**
 * Fans out every new audit event to live subscribers. The 3D Town animates
 * only from these, so every movement maps to a real, logged change.
 * One LISTEN connection, opened when the first subscriber arrives.
 */
export class EventHub {
  private listener: pg.Client | null = null;
  private starting: Promise<void> | null = null;
  private readonly subs = new Set<(e: TownEvent) => void>();

  constructor(private readonly url: string, private readonly db: Db) {}

  async subscribe(fn: (e: TownEvent) => void): Promise<() => void> {
    this.subs.add(fn);
    await this.ensureListening();
    return () => {
      this.subs.delete(fn);
    };
  }

  private ensureListening(): Promise<void> {
    if (this.listener) return Promise.resolve();
    this.starting ??= (async () => {
      const client = new pg.Client({ connectionString: this.url });
      await client.connect();
      client.on("notification", (msg) => {
        if (msg.channel !== "rowjow_audit" || !msg.payload) return;
        void this.db
          .query<TownEvent>(`SELECT ${EVENT_COLUMNS} FROM audit_events WHERE seq_no = $1`, [msg.payload])
          .then((r) => {
            const e = r.rows[0];
            if (e) for (const s of this.subs) s(e);
          })
          .catch(() => {});
      });
      client.on("error", () => {
        this.listener = null;
        this.starting = null;
      });
      await client.query("LISTEN rowjow_audit");
      this.listener = client;
    })().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  async close(): Promise<void> {
    this.subs.clear();
    const l = this.listener;
    this.listener = null;
    if (l) await l.end().catch(() => {});
  }
}

export function eventRoutes({ db, events }: AppDeps): FastifyPluginAsync {
  return async (app) => {
    app.addHook("preHandler", requireOwner(db));

    // Server-sent events: the backlog after ?afterSeq, then every new event live.
    app.get("/events", async (req, reply) => {
      const { afterSeq } = z.object({ afterSeq: z.coerce.number().int().min(0).default(0) }).parse(req.query);
      reply.hijack();
      const raw = reply.raw;
      raw.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-store",
        connection: "keep-alive",
        "x-content-type-options": "nosniff",
      });
      let last = afterSeq;
      const send = (e: TownEvent) => {
        const seq = Number(e.seq_no);
        if (seq <= last) return;
        last = seq;
        raw.write(`id: ${seq}\nevent: town\ndata: ${JSON.stringify(e)}\n\n`);
      };
      const queued: TownEvent[] = [];
      let replaying = true;
      const unsubscribe = await events.subscribe((e) => (replaying ? queued.push(e) : send(e)));
      const backlog = await db.query<TownEvent>(
        `SELECT ${EVENT_COLUMNS} FROM audit_events WHERE seq_no > $1 ORDER BY seq_no LIMIT 500`,
        [afterSeq],
      );
      for (const e of backlog.rows) send(e);
      replaying = false;
      for (const e of queued) send(e);
      raw.write(": ready\n\n");
      const keepAlive = setInterval(() => raw.write(": ping\n\n"), 15_000);
      req.raw.on("close", () => {
        clearInterval(keepAlive);
        unsubscribe();
      });
    });
  };
}

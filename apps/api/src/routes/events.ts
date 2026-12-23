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

const RETRY_MS = { first: 250, most: 10_000 };

/**
 * Fans out every new audit event to live subscribers. The 3D Town animates
 * only from these, so every movement maps to a real, logged change.
 * One LISTEN connection, opened when the first subscriber arrives. A notification only says "there is
 * more": events are then read in order from the last one sent, so none is missed or swapped, also
 * after the database was away for a while.
 */
export class EventHub {
  private listener: pg.Client | null = null;
  private starting: Promise<void> | null = null;
  private retry: NodeJS.Timeout | null = null;
  private retryMs = RETRY_MS.first;
  private closed = false;
  private sent: string | null = null;
  private pumping = false;
  private more = false;
  private readonly subs = new Set<(e: TownEvent) => void>();

  constructor(private readonly url: string, private readonly db: Db) {}

  async subscribe(fn: (e: TownEvent) => void): Promise<() => void> {
    this.subs.add(fn);
    await this.ensureListening();
    return () => {
      this.subs.delete(fn);
    };
  }

  private async pump(): Promise<void> {
    if (this.pumping) {
      this.more = true;
      return;
    }
    this.pumping = true;
    try {
      do {
        this.more = false;
        const r = await this.db.query<TownEvent>(`SELECT ${EVENT_COLUMNS} FROM audit_events WHERE seq_no > $1 ORDER BY seq_no LIMIT 500`, [this.sent ?? "0"]);
        for (const e of r.rows) {
          this.sent = e.seq_no;
          for (const s of this.subs) s(e);
        }
        if (r.rows.length === 500) this.more = true;
      } while (this.more);
    } catch {
      // The database is away: the next notification or reconnect reads on from the same place.
    } finally {
      this.pumping = false;
    }
  }

  private lost(client: pg.Client): void {
    if (this.listener === client) this.listener = null;
    this.retryLater();
  }

  private retryLater(): void {
    if (this.closed || this.retry) return;
    this.retry = setTimeout(() => {
      this.retry = null;
      // Nobody is watching: the next subscriber opens the connection again.
      if (this.subs.size) void this.ensureListening();
    }, this.retryMs);
    this.retry.unref();
    this.retryMs = Math.min(this.retryMs * 2, RETRY_MS.most);
  }

  /** Never fails: while the database is away it keeps trying in the background. */
  private ensureListening(): Promise<void> {
    if (this.listener || this.closed) return Promise.resolve();
    this.starting ??= (async () => {
      const client = new pg.Client({ connectionString: this.url });
      client.on("error", () => this.lost(client));
      client.on("end", () => this.lost(client));
      try {
        await client.connect();
        client.on("notification", (msg) => { if (msg.channel === "rowjow_audit") void this.pump(); });
        await client.query("LISTEN rowjow_audit");
        this.sent ??= (await client.query<{ n: string }>("SELECT COALESCE(max(seq_no), 0) AS n FROM audit_events")).rows[0]!.n;
        this.listener = client;
        this.retryMs = RETRY_MS.first;
        void this.pump();
      } catch {
        await client.end().catch(() => {});
        this.retryLater();
      }
    })().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.retry) clearTimeout(this.retry);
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
      ).catch(() => null);
      if (!backlog) {
        // The database is away: end the stream, and the browser asks again by itself.
        unsubscribe();
        raw.end();
        return;
      }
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

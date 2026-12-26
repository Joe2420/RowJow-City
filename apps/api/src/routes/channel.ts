import type { FastifyPluginAsync, FastifyReply } from "fastify";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import { recordAudit } from "../audit.js";
import { requireOwner } from "../auth.js";
import { freeSlot, inTurn, lookAtService, makeNext, mayGoOut, queueVideo, settingsOf, takeBack, takeBackUnwanted, type Delivery, type Post } from "../channel/desk.js";
import { nextSlot } from "../channel/plan.js";
import { lookFirst, tidyTags, type ScriptScene } from "../channel/texts.js";
import { makingVideo } from "./media.js";

/** The owner's side of the channel desk: what goes out when, and every switch. Agents have no route to it. */
const Id = z.object({ id: z.string().uuid() });
const SettingsBody = z.object({
  autoPublish: z.boolean(), autoMake: z.boolean(),
  platforms: z.array(z.enum(["tiktok", "youtube"])).max(2).transform((p) => [...new Set(p)]),
  days: z.array(z.number().int().min(1).max(7)).min(1).max(7).transform((d) => [...new Set(d)].sort()),
  postTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), theme: z.string().trim().min(3).max(200),
}).partial();
const TopicBody = z.object({ topic: z.string().trim().min(3).max(300), notes: z.string().trim().max(1500).default("") });
const NewPostBody = z.object({ taskId: z.string().uuid(), version: z.number().int().min(1).max(10_000) });
const EditBody = z.object({
  title: z.string().trim().min(1).max(100).refine((t) => !/[<>]/.test(t), "no < or >"), caption: z.string().trim().max(1000).refine((t) => !/[<>]/.test(t), "no < or >"),
  hashtags: z.array(z.string().trim().max(40)).max(5), goesAt: z.string().datetime({ offset: true }), version: z.number().int().min(1).max(10_000),
}).partial();

export function channelRoutes(deps: AppDeps): FastifyPluginAsync {
  const { db, publisher } = deps;
  return async (app) => {
    app.addHook("preHandler", requireOwner(db));
    const owner = (req: { principal: { id: string } | null }) => req.principal!.id;
    const log = (what: string, e?: unknown) => app.log.warn(`channel desk: ${what}${e ? ` (${(e as Error).message})` : ""}`);
    const audit = (id: string, action: string, targetId: string | null, args: Record<string, unknown>) => recordAudit(db, { actorType: "owner", actorId: id, action, targetType: "channel_post", targetId, args, outcome: "succeeded" });
    const find = async (id: string) => (await db.query<Post>("SELECT * FROM channel_posts WHERE id = $1 AND state = 'queued'", [id])).rows[0];
    const deliveries = async (id: string) => (await db.query<Delivery>("SELECT * FROM channel_deliveries WHERE post_id = $1", [id])).rows;
    const gone = (reply: FastifyReply) => reply.code(404).send({ error: "post_not_found" });

    /** Before a planned post changes it is taken back from the service. Says why when that can't be done. */
    async function release(id: string): Promise<{ error: string; detail: string } | null> {
      for (const d of await deliveries(id)) {
        if (d.status === "posted" || (d.status === "scheduled" && d.due_at! <= new Date())) return { error: "already_out", detail: "It is already posted. Change or delete it in the app itself." };
        if (d.status === "sending") return { error: "being_sent", detail: "It is being handed to Buffer right now. Try again in a few minutes." };
        if (d.status !== "scheduled") continue;
        try { await takeBack(deps, d, "changed by the owner"); } catch (e) { return { error: "not_taken_back", detail: `Buffer didn't take it back: ${(e as Error).message}` }; }
      }
      return null;
    }

    app.get("/channel", async () => {
      const s = await settingsOf(db);
      const posts = (await db.query<Post & { voice: string; deliveries: unknown; results: unknown }>(
        `SELECT p.*, r.voice, COALESCE((SELECT json_agg(json_build_object('platform', d.platform, 'status', d.status, 'error', d.error, 'url', d.url, 'dueAt', d.due_at, 'postedAt', d.posted_at) ORDER BY d.platform) FROM channel_deliveries d WHERE d.post_id = p.id), '[]') AS deliveries,
                COALESCE((SELECT json_agg(m) FROM (SELECT DISTINCT ON (platform) platform, views, likes, comments, shares FROM media_results x WHERE x.task_id = p.task_id AND x.version = p.version ORDER BY platform, created_at DESC) m), '[]') AS results
           FROM channel_posts p JOIN task_media_renders r USING (task_id, version) WHERE p.state = 'queued' AND p.goes_at > now() - interval '60 days' ORDER BY p.goes_at LIMIT 100`)).rows;
      const ready = (await db.query(
        `SELECT t.id AS "taskId", t.title, t.inputs->>'studioPick' AS pick, array_agg(json_build_object('version', r.version, 'voice', r.voice) ORDER BY r.version) AS versions
           FROM tasks t JOIN task_media_renders r ON r.task_id = t.id AND r.ok
          WHERE t.inputs->>'studio' = 'true' AND NOT EXISTS (SELECT 1 FROM channel_posts p WHERE p.task_id = t.id AND p.state = 'queued') GROUP BY t.id ORDER BY t.created_at DESC LIMIT 10`)).rows;
      return {
        connected: publisher.enabled, making: makingVideo(), canMake: deps.motion.enabled && deps.writer.enabled,
        settings: { autoPublish: s.auto_publish, autoMake: s.auto_make, platforms: s.platforms, days: s.days, postTime: s.post_time, timezone: s.timezone, theme: s.theme, keepReady: s.keep_ready, makeFrom: s.make_from, makeTo: s.make_to },
        service: publisher.enabled ? s.service : null,
        posts: posts.map((p) => ({ id: p.id, taskId: p.task_id, version: p.version, voice: p.voice, title: p.title, caption: p.caption, hashtags: p.hashtags, goesAt: p.goes_at, lookFirst: p.look_first, approved: Boolean(p.approved_at), mayGoOut: mayGoOut(s, p), deliveries: p.deliveries, results: p.results })),
        topics: (await db.query(`SELECT id, topic, made_by AS "madeBy" FROM channel_topics WHERE status = 'new' ORDER BY made_by = 'owner' DESC, created_at, id`)).rows,
        ready,
      };
    });

    app.put("/channel/settings", async (req) => {
      const b = SettingsBody.parse(req.body);
      const set: Record<string, unknown> = { auto_publish: b.autoPublish, auto_make: b.autoMake, platforms: b.platforms, days: b.days, post_time: b.postTime, theme: b.theme };
      const keys = Object.keys(set).filter((k) => set[k] !== undefined);
      return inTurn(async () => {
        if (keys.length) await db.query(`UPDATE channel_settings SET ${keys.map((k, i) => `${k} = $${i + 1}`).join(", ")}, updated_at = now()`, keys.map((k) => set[k]));
        await audit(owner(req), "channel.settings", null, b);
        // Switching posting off counts at once, also for what is already scheduled.
        const back = publisher.enabled ? await takeBackUnwanted(deps, new Date(), log) : { took: 0, left: 0 };
        // New days or times count for everything that isn't handed over yet, in the same order.
        if (b.days || b.postTime) {
          const s = await settingsOf(db), now = new Date();
          const move = (await db.query<{ id: string; goes_at: Date }>("SELECT id, goes_at FROM channel_posts p WHERE state = 'queued' AND goes_at > $1 AND NOT EXISTS (SELECT 1 FROM channel_deliveries d WHERE d.post_id = p.id AND d.status <> 'waiting') ORDER BY goes_at", [now])).rows;
          const kept = (await db.query<{ goes_at: Date }>("SELECT goes_at FROM channel_posts WHERE state = 'queued' AND goes_at > $1 AND NOT id = ANY($2)", [now, move.map((m) => m.id)])).rows.map((r) => r.goes_at);
          for (const m of move) {
            const at = nextSlot(s, new Date(now.getTime() + 12 * 3_600_000), kept);
            kept.push(at);
            await db.query("UPDATE channel_posts SET goes_at = $2, updated_at = now() WHERE id = $1", [m.id, at]);
          }
        }
        return { ok: true, tookBack: back.took, notTakenBack: back.left };
      });
    });

    app.post("/channel/check", async (_req, reply) => {
      if (!publisher.enabled) return reply.code(424).send({ error: "no_buffer_key", detail: "Put BUFFER_API_KEY in .env and restart the Town." });
      return lookAtService(deps, new Date());
    });

    app.post("/channel/topics", async (req, reply) => {
      const b = TopicBody.parse(req.body);
      const r = await db.query<{ id: string }>("INSERT INTO channel_topics (topic, notes, made_by) VALUES ($1, $2, 'owner') ON CONFLICT DO NOTHING RETURNING id", [b.topic, b.notes]);
      if (!r.rows[0]) return reply.code(409).send({ error: "topic_exists", detail: "The channel already has or had this topic." });
      return reply.code(201).send({ id: r.rows[0].id });
    });
    app.delete("/channel/topics/:id", async (req, reply) => {
      const r = await db.query("UPDATE channel_topics SET status = 'removed' WHERE id = $1 AND status = 'new'", [Id.parse(req.params).id]);
      return r.rowCount ? { ok: true } : reply.code(404).send({ error: "topic_not_found" });
    });

    // Starts the next video now instead of waiting for the morning hours.
    app.post("/channel/make", async (_req, reply) => {
      const r = await makeNext(deps, log);
      return r.ok ? reply.code(202).send({ taskId: r.taskId, topic: r.topic }) : reply.code(r.code).send({ error: r.error, detail: r.detail });
    });

    app.post("/channel/posts", async (req, reply) => {
      const b = NewPostBody.parse(req.body);
      const id = await inTurn(() => queueVideo(deps, b.taskId, b.version, new Date()));
      if (!id) return reply.code(409).send({ error: "not_planned", detail: "This version has no finished video, or the video is already planned." });
      await audit(owner(req), "channel.add", id, b);
      return reply.code(201).send({ id });
    });

    app.patch("/channel/posts/:id", async (req, reply) => {
      const { id } = Id.parse(req.params);
      const b = EditBody.parse(req.body);
      return inTurn(async () => {
        const p = await find(id);
        if (!p) return gone(reply);
        if (b.goesAt && Date.parse(b.goesAt) < Date.now() + 15 * 60_000) return reply.code(400).send({ error: "date_too_soon", detail: "Pick a time at least 15 minutes from now." });
        const version = b.version ?? p.version;
        const r = (await db.query<{ file_sha256: string; script: ScriptScene[]; duration_ms: number }>("SELECT file_sha256, script, duration_ms FROM task_media_renders WHERE task_id = $1 AND version = $2 AND ok AND file_sha256 IS NOT NULL", [p.task_id, version])).rows[0];
        if (!r) return reply.code(404).send({ error: "no_video" });
        const no = await release(id);
        if (no) return reply.code(409).send(no);
        const t = { title: b.title ?? p.title, caption: b.caption ?? p.caption, hashtags: b.hashtags ? tidyTags(b.hashtags) : p.hashtags };
        // Another video needs its own look; the uploaded file belongs to the old one.
        const other = version !== p.version;
        if (other) await db.query("DELETE FROM channel_deliveries WHERE post_id = $1 AND status IN ('waiting','failed')", [id]);
        await db.query("UPDATE channel_posts SET title = $2, caption = $3, hashtags = $4, goes_at = $5, version = $6, file_sha256 = $7, look_first = $8, approved_at = $9, updated_at = now() WHERE id = $1",
          [id, t.title, t.caption, t.hashtags, b.goesAt ?? p.goes_at, version, r.file_sha256, lookFirst(t, r.script, r.duration_ms), other ? null : p.approved_at]);
        await audit(owner(req), "channel.edit", id, b);
        return { ok: true };
      });
    });

    app.post("/channel/posts/:id/approve", async (req, reply) => {
      const { id } = Id.parse(req.params);
      const r = await db.query("UPDATE channel_posts SET approved_at = now(), updated_at = now() WHERE id = $1 AND state = 'queued'", [id]);
      if (!r.rowCount) return gone(reply);
      await audit(owner(req), "channel.approve", id, {});
      return { ok: true };
    });

    app.post("/channel/posts/:id/cancel", async (req, reply) => {
      const { id } = Id.parse(req.params);
      return inTurn(async () => {
        if (!(await find(id))) return gone(reply);
        if ((await deliveries(id)).some((d) => d.status === "posted")) return reply.code(409).send({ error: "already_out", detail: "It is already posted. Delete it in the app itself." });
        // Cancelled first: even if the service can't be reached now, every round tries again to take it back.
        await db.query("UPDATE channel_posts SET state = 'cancelled', updated_at = now() WHERE id = $1", [id]);
        await audit(owner(req), "channel.cancel", id, {});
        const no = await release(id);
        return no ? { ok: true, warning: `${no.detail} The Town keeps trying to take it back; to be sure, delete it in Buffer too.` } : { ok: true };
      });
    });

    app.post("/channel/posts/:id/retry", async (req, reply) => {
      const { id } = Id.parse(req.params);
      return inTurn(async () => {
        const p = await find(id);
        if (!p) return gone(reply);
        const r = await db.query("UPDATE channel_deliveries SET status = 'waiting', attempts = 0, tried_at = NULL, asset_id = NULL, service_id = NULL, error = NULL WHERE post_id = $1 AND status IN ('failed','waiting')", [id]);
        if (!r.rowCount) return reply.code(409).send({ error: "nothing_to_retry" });
        // Its date may be over; one that is out on another platform goes out as soon as it can.
        const out = (await deliveries(id)).some((d) => d.status !== "waiting");
        if (!out && p.goes_at < new Date()) await db.query("UPDATE channel_posts SET goes_at = $2, updated_at = now() WHERE id = $1", [id, await freeSlot(db, await settingsOf(db), new Date())]);
        await audit(owner(req), "channel.retry", id, {});
        return { ok: true };
      });
    });
  };
}

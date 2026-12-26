import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import { recordAudit } from "../audit.js";
import { requireOwner } from "../auth.js";
import { hostViews, runTrendStudy, scoreRules, updateRules } from "../media/videolab.js";

/**
 * Owner routes for the Video Lab: topics to study, a study on demand, the
 * playbook with its evidence, and joe's real results per posted video.
 * Nothing here posts anything or touches anyone's account.
 */
const Topics = z.object({ topics: z.array(z.string().trim().min(2).max(60)).min(1).max(8) });
const Result = z.object({
  platform: z.enum(["youtube", "tiktok", "instagram", "x"]),
  views: z.number().int().min(0).max(10_000_000_000),
  avgViewPct: z.number().min(0).max(100).nullable().optional(),
  likes: z.number().int().min(0).nullable().optional(),
  shares: z.number().int().min(0).nullable().optional(),
  comments: z.number().int().min(0).nullable().optional(),
  hoursLive: z.number().int().min(0).max(100_000).nullable().optional(),
});

export function videoLabRoutes({ config, db }: AppDeps): FastifyPluginAsync {
  return async (app) => {
    app.addHook("preHandler", requireOwner(db));
    const owner = (req: { principal: { id: string } | null }) => req.principal!.id;

    app.get("/video-lab", async () => {
      const settings = (await db.query<{ topics: string[] }>("SELECT topics FROM media_lab_settings WHERE id")).rows[0];
      const study = (await db.query("SELECT id, topics, videos, lifts, created_at FROM media_trend_studies ORDER BY created_at DESC LIMIT 1")).rows[0] ?? null;
      const winners = study
        ? (await db.query(
          `SELECT * FROM (SELECT DISTINCT ON (video_id) video_id, topic, title, channel, duration_s, views, views_per_day, features
             FROM media_trend_videos WHERE study_id = $1 AND group_name = 'winner' ORDER BY video_id, views_per_day DESC) w
            ORDER BY views_per_day DESC LIMIT 12`, [study.id],
        )).rows
        : [];
      const rules = (await db.query("SELECT key, label, kind, status, trend_lift, reason, updated_at FROM media_rules ORDER BY status = 'keep' DESC, status = 'testing' DESC, trend_lift DESC NULLS LAST, key")).rows;
      const scores = await scoreRules(db);
      const videos = (await db.query(
        `SELECT r.task_id, r.version, r.title, r.duration_ms, r.created_at,
                COALESCE((SELECT array_agg(x.rule_key ORDER BY x.rule_key) FROM media_render_rules x WHERE x.task_id = r.task_id AND x.version = r.version), '{}') AS rules,
                COALESCE((SELECT json_agg(m ORDER BY m.platform) FROM (
                   SELECT DISTINCT ON (platform) platform, views, avg_view_pct, likes, shares, comments, hours_live, created_at
                     FROM media_results WHERE task_id = r.task_id AND version = r.version ORDER BY platform, created_at DESC) m), '[]') AS results
           FROM task_media_renders r
          -- Only videos the Lab can learn from: made with playbook rules, or with results typed in. Older test renders stay out.
          WHERE r.ok AND (EXISTS (SELECT 1 FROM media_render_rules x WHERE x.task_id = r.task_id AND x.version = r.version)
                          OR EXISTS (SELECT 1 FROM media_results m WHERE m.task_id = r.task_id AND m.version = r.version))
          ORDER BY r.created_at DESC LIMIT 20`,
      )).rows;
      return { topics: settings?.topics ?? [], youtubeKey: Boolean(process.env.YOUTUBE_API_KEY), study, winners, rules: rules.map((r) => ({ ...r, score: scores.find((s) => s.key === r.key) })), videos, hosts: await hostViews(db) };
    });

    app.put("/video-lab/topics", async (req) => {
      const b = Topics.parse(req.body);
      await db.query("UPDATE media_lab_settings SET topics = $1, updated_by = $2, updated_at = now() WHERE id", [b.topics, `owner:${owner(req)}`]);
      await recordAudit(db, { actorType: "owner", actorId: owner(req), action: "media.lab_topics", targetType: "department", targetId: null, args: { topics: b.topics }, outcome: "succeeded" });
      return { topics: b.topics };
    });

    app.post("/video-lab/study", async (req, reply) => {
      const key = process.env.YOUTUBE_API_KEY ?? "";
      if (!key) return reply.code(424).send({ error: "youtube_key_missing", detail: "Add a free YOUTUBE_API_KEY to .env (Google Cloud console, YouTube Data API v3)." });
      try {
        const r = await runTrendStudy(db, { apiKey: key, stopFile: config.STOP_FILE, calledBy: `owner:${owner(req)}` });
        if (!r.ran) return reply.code(409).send({ error: "study_not_run", detail: r.reason });
        return r;
      } catch (e) {
        // The key is in the URL YouTube expects; never echo a URL back.
        return reply.code(502).send({ error: "youtube_failed", detail: (e as Error).message.replace(/key=[^&\s]+/g, "key=…").slice(0, 200) });
      }
    });

    // joe's real numbers for a posted video. Each reading is kept; the newest per platform counts.
    app.post("/tasks/:id/media/:version/results", async (req, reply) => {
      const { id, version } = z.object({ id: z.string().uuid(), version: z.coerce.number().int().min(1) }).parse(req.params);
      const b = Result.parse(req.body);
      const r = await db.query("SELECT 1 FROM task_media_renders WHERE task_id = $1 AND version = $2 AND ok", [id, version]);
      if (!r.rowCount) return reply.code(404).send({ error: "video_not_found" });
      await db.query(
        `INSERT INTO media_results (task_id, version, platform, views, avg_view_pct, likes, shares, comments, hours_live, entered_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [id, version, b.platform, b.views, b.avgViewPct ?? null, b.likes ?? null, b.shares ?? null, b.comments ?? null, b.hoursLive ?? null, `owner:${owner(req)}`],
      );
      await recordAudit(db, { actorType: "owner", actorId: owner(req), action: "media.result", targetType: "task", targetId: id, args: { version, ...b }, outcome: "succeeded" });
      const changes = await updateRules(db);
      return { ok: true, ruleChanges: changes };
    });
  };
}

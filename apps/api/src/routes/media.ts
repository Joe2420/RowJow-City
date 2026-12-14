import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import { recordAudit } from "../audit.js";
import { requireAgent, requireOwner } from "../auth.js";
import { withTransaction } from "../db.js";
import { FORMAT_NAMES, FORMATS, type FormatName, type Scene } from "../media/render.js";
import { MediaError, VOICE_LICENCE, VOICES, type VoiceName } from "../media/voice.js";
import { authorise, refuse, taskFor, taskTarget } from "./gateway.js";

/**
 * Video and Media (Phase 7). The Producer's tools: read the brief and the
 * report it is based on, have the Town voice and render a script, and hand
 * the draft in. The Town writes every file and runs every command itself;
 * the agent only supplies validated scene text. Nothing is published:
 * the owner downloads the video, and media.publish stays behind gate G2.
 */

const Uuid = z.object({ id: z.string().uuid() });
const Version = z.object({ id: z.string().uuid(), version: z.coerce.number().int().min(1).max(10_000) });
const SceneBody = z.object({
  heading: z.string().trim().min(1).max(120),
  bullets: z.array(z.string().trim().min(1).max(160)).max(5),
  narration: z.string().trim().min(20).max(900),
});
const RenderBody = z.object({
  title: z.string().trim().min(1).max(200),
  voice: z.enum(VOICES as unknown as [VoiceName, ...VoiceName[]]),
  format: z.enum(FORMAT_NAMES as [FormatName, ...FormatName[]]).default("vertical"),
  scenes: z.array(SceneBody).min(1).max(10),
}).refine((b) => b.scenes.reduce((n, s) => n + s.narration.length, 0) <= 6000, { message: "narration is longer than 6000 characters in total" });
/** Draft posts for each platform. Text only: the Town never posts (social.post and media.publish stay behind G2). */
const Posts = z.object({
  youtubeTitle: z.string().trim().max(100).default(""),
  youtubeDescription: z.string().trim().max(1000).default(""),
  tiktok: z.string().trim().max(500).default(""),
  instagram: z.string().trim().max(500).default(""),
  x: z.string().trim().max(280).default(""),
}).partial();
const SubmitBody = z.object({ summaryMd: z.string().min(20).max(20_000), posts: Posts.optional() });

export const MEDIA_LICENCES = [VOICE_LICENCE, "FFmpeg (LGPL/GPL build) for rendering", "DejaVu fonts (free licence)"];

interface RenderRow { id: string; version: number; title: string; script: Scene[]; voice: string; format: FormatName; script_hash: string; ok: boolean; duration_ms: number; bytes: string; file_sha256: string | null; output_tail: string; runtime_ms: number; created_at: Date }

export const scriptHash = (title: string, voice: string, scenes: Scene[], format: FormatName) => createHash("sha256").update(JSON.stringify({ title, voice, format, scenes })).digest("hex");

export function mediaDirFor(root: string, taskId: string, version: number): string {
  return path.join(root, z.string().uuid().parse(taskId), `v${version}`);
}

export function agentMediaRoutes({ config, db, voice, renderer, mediaDir }: AppDeps): FastifyPluginAsync {
  const usdPerEur = config.USD_PER_EUR;
  return async (app) => {
    app.addHook("preHandler", requireAgent(db));
    const me = (req: { principal: { id: string } | null }) => req.principal!.id;

    async function allow(agentId: string, taskId: string, payload: unknown) {
      return withTransaction(db, async (tx) => {
        const on = await taskFor(tx, agentId, taskId);
        if (!on || on.reviewing || !["assigned", "in_progress"].includes(on.task.status)) return { ok: false as const, reason: "task_not_found_or_not_yours" };
        const auth = await authorise(tx, agentId, config.STOP_FILE, usdPerEur, { capability: "media.draft", scope: { type: "department", id: on.task.department_id }, payload, target: taskTarget(on.task) });
        if (!auth.ok) return auth;
        return { ok: true as const, task: on.task };
      });
    }
    async function progress(agentId: string, taskId: string, step: string) {
      const r = await db.query("UPDATE tasks SET status_note = $2, updated_at = now() WHERE id = $1 AND status = 'in_progress'", [taskId, step.slice(0, 200)]);
      if (r.rowCount) await recordAudit(db, { actorType: "agent", actorId: agentId, action: "task.progress", targetType: "task", targetId: taskId, args: { step: step.slice(0, 200) }, outcome: "succeeded" });
    }

    // The brief: the task, the report it came from (if any), and what the Town can do.
    app.get("/media/:id/brief", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const on = await taskFor(db, me(req), id);
      if (!on) return refuse(reply, "task_not_found_or_not_yours");
      const src = await db.query<{ id: string; title: string; body_md: string }>(
        `SELECT p.id, p.title, r.body_md FROM tasks t JOIN tasks p ON p.id = t.parent_task_id
           JOIN LATERAL (SELECT body_md FROM task_reports WHERE task_id = p.id ORDER BY version DESC LIMIT 1) r ON true
          WHERE t.id = $1`,
        [id],
      );
      const last = await db.query<RenderRow>("SELECT * FROM task_media_renders WHERE task_id = $1 ORDER BY version DESC LIMIT 1", [id]);
      return {
        source: src.rows[0] ? { taskId: src.rows[0].id, title: src.rows[0].title, bodyMd: src.rows[0].body_md } : null,
        voices: VOICES,
        enabled: voice.enabled && renderer.enabled,
        formats: FORMAT_NAMES,
        last: last.rows[0] ? { version: last.rows[0].version, title: last.rows[0].title, voice: last.rows[0].voice, format: last.rows[0].format, scenes: last.rows[0].script, ok: last.rows[0].ok } : null,
      };
    });

    // Voice and render a script. Every render is kept, with its exact script.
    app.post("/media/:id/render", async (req, reply) => {
      const agentId = me(req);
      const { id } = Uuid.parse(req.params);
      const b = RenderBody.parse(req.body);
      if (!voice.enabled || !renderer.enabled) return reply.code(424).send({ error: "media_off", detail: "Video and Media is switched off (MEDIA=off)." });
      const ok = await allow(agentId, id, { taskId: id, op: "render", scenes: b.scenes.length });
      if (!ok.ok) return refuse(reply, ok.reason);
      const v = (await db.query<{ n: number }>("SELECT COALESCE(max(version), 0) + 1 AS n FROM task_media_renders WHERE task_id = $1", [id])).rows[0]!.n;
      const dir = mediaDirFor(mediaDir, id, v);
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      const hash = scriptHash(b.title, b.voice, b.scenes, b.format);
      let result: { ok: boolean; durationMs: number; bytes: number; sha: string | null; output: string; runtimeMs: number };
      try {
        for (const [i, s] of b.scenes.entries()) {
          await progress(agentId, id, `Recording the narration (scene ${i + 1} of ${b.scenes.length})`);
          writeFileSync(path.join(dir, `scene_${i + 1}.wav`), await voice.speak(s.narration, b.voice));
        }
        await progress(agentId, id, "Rendering the video");
        const r = await renderer.render(dir, b.scenes, b.format);
        const made = r.exitCode === 0 && existsSync(r.file);
        const data = made ? readFileSync(r.file) : null;
        result = { ok: made, durationMs: r.durationMs, bytes: data?.length ?? 0, sha: data ? createHash("sha256").update(data).digest("hex") : null, output: r.output.slice(-4000), runtimeMs: r.runtimeMs };
      } catch (e) {
        result = { ok: false, durationMs: 0, bytes: 0, sha: null, output: (e as Error).message.slice(0, 1000), runtimeMs: 0 };
        if (e instanceof MediaError && e.code === "voice_unavailable") {
          await recordAudit(db, { actorType: "agent", actorId: agentId, action: "media.render", targetType: "task", targetId: id, args: { version: v, error: e.code }, outcome: "failed" });
          return reply.code(424).send({ error: "voice_unavailable", detail: e.message });
        }
      }
      // Narration files are only inputs; the video and its captions are what is kept.
      for (let i = 1; i <= b.scenes.length; i++) rmSync(path.join(dir, `scene_${i}.wav`), { force: true });
      await db.query(
        `INSERT INTO task_media_renders (task_id, agent_id, version, title, script, voice, script_hash, ok, duration_ms, bytes, file_sha256, output_tail, runtime_ms, format)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [id, agentId, v, b.title, JSON.stringify(b.scenes), b.voice, hash, result.ok, result.durationMs, result.bytes, result.sha, result.output, result.runtimeMs, b.format],
      );
      await recordAudit(db, { actorType: "agent", actorId: agentId, action: "media.render", targetType: "task", targetId: id, args: { version: v, format: b.format, scenes: b.scenes.length, voice: b.voice, durationMs: result.durationMs, scriptHash: hash.slice(0, 12) }, outcome: result.ok ? "succeeded" : "failed" });
      return { version: v, ok: result.ok, durationMs: result.durationMs, bytes: result.bytes, output: result.ok ? "" : result.output };
    });

    // Hand in: the report is the Producer's summary plus what the Town itself made and measured.
    app.post("/media/:id/submit", async (req, reply) => {
      const agentId = me(req);
      const { id } = Uuid.parse(req.params);
      const b = SubmitBody.parse(req.body);
      const on = await withTransaction(db, async (tx) => {
        const t = await taskFor(tx, agentId, id);
        if (!t || t.reviewing || !["assigned", "in_progress"].includes(t.task.status)) return { ok: false as const, reason: "task_not_found_or_not_yours" };
        const auth = await authorise(tx, agentId, config.STOP_FILE, usdPerEur, { capability: "doc.draft", scope: { type: "department", id: t.task.department_id }, payload: { taskId: id, op: "submit" }, target: taskTarget(t.task) });
        return auth.ok ? { ok: true as const } : auth;
      });
      if (!on.ok) return refuse(reply, on.reason);
      const last = (await db.query<RenderRow>("SELECT * FROM task_media_renders WHERE task_id = $1 ORDER BY version DESC LIMIT 1", [id])).rows[0];
      if (!last) return reply.code(409).send({ error: "nothing_rendered" });
      const problems = last.ok ? [] : [`Render v${last.version} failed: ${last.output_tail.slice(-300)}`];
      const checks = { kind: "media" as const, ok: last.ok, problems, renderVersion: last.version, format: last.format, scriptHash: last.script_hash, fileSha256: last.file_sha256 };
      const fmt = FORMATS[last.format] ?? FORMATS.landscape;
      const p = b.posts ?? {};
      const posts = [
        p.youtubeTitle || p.youtubeDescription ? `- **YouTube Shorts**: ${p.youtubeTitle ?? ""}${p.youtubeDescription ? ` / ${p.youtubeDescription}` : ""}` : "",
        p.tiktok ? `- **TikTok**: ${p.tiktok}` : "",
        p.instagram ? `- **Instagram**: ${p.instagram}` : "",
        p.x ? `- **X**: ${p.x}` : "",
      ].filter(Boolean);
      const secs = Math.round(last.duration_ms / 1000);
      const body = [
        b.summaryMd.trim(),
        "",
        "## Video",
        `Draft v${last.version}: "${last.title}", ${last.format === "vertical" ? "vertical 9:16 for Reels, Shorts, TikTok and X" : "landscape 16:9"} (${fmt.w}x${fmt.h}), ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")} long, ${(Number(last.bytes) / 1_048_576).toFixed(1)} MB, voice ${last.voice}, ${last.script.length} scene(s). Not published.`,
        "",
        ...(posts.length ? ["## Post drafts (not posted)", ...posts, ""] : []),
        "## Script",
        ...last.script.flatMap((s, i) => [`### ${i + 1}. ${s.heading}`, ...s.bullets.map((x) => `- ${x}`), "", `> ${s.narration}`, ""]),
        "## Made with",
        ...MEDIA_LICENCES.map((l) => `- ${l}`),
      ].join("\n");
      const row = await withTransaction(db, async (tx) => {
        const v = await tx.query<{ n: number }>("SELECT COALESCE(max(version), 0) + 1 AS n FROM task_reports WHERE task_id = $1", [id]);
        const r = await tx.query(
          "INSERT INTO task_reports (task_id, version, author_id, body_md, checks) VALUES ($1, $2, $3, $4, $5) RETURNING id, version, checks",
          [id, v.rows[0]!.n, agentId, body, JSON.stringify(checks)],
        );
        await recordAudit(tx, { actorType: "agent", actorId: agentId, action: "report.submit", targetType: "task", targetId: id, args: { version: v.rows[0]!.n, kind: "media", render: last.version, ok: last.ok }, outcome: "succeeded" });
        return r.rows[0];
      });
      return reply.code(201).send(row);
    });
  };
}

export function ownerMediaRoutes({ db, mediaDir }: AppDeps): FastifyPluginAsync {
  return async (app) => {
    app.addHook("preHandler", requireOwner(db));

    app.get("/tasks/:id/media", async (req) => {
      const { id } = Uuid.parse(req.params);
      const r = await db.query<RenderRow>("SELECT version, title, voice, format, ok, duration_ms, bytes, script, created_at FROM task_media_renders WHERE task_id = $1 ORDER BY version DESC", [id]);
      return r.rows;
    });

    // The video itself, with byte ranges so the browser can seek.
    app.get("/tasks/:id/media/:version/video", async (req, reply) => {
      const { id, version } = Version.parse(req.params);
      const row = (await db.query<{ ok: boolean }>("SELECT ok FROM task_media_renders WHERE task_id = $1 AND version = $2", [id, version])).rows[0];
      const file = path.join(mediaDirFor(mediaDir, id, version), "video.mp4");
      if (!row?.ok || !existsSync(file)) return reply.code(404).send({ error: "no_video" });
      const size = statSync(file).size;
      reply.header("accept-ranges", "bytes").header("content-type", "video/mp4").header("cache-control", "private, no-store");
      const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
      if (m && (m[1] || m[2])) {
        const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
        const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
        if (start >= size || start > end) return reply.code(416).header("content-range", `bytes */${size}`).send();
        return reply.code(206).header("content-range", `bytes ${start}-${end}/${size}`).header("content-length", end - start + 1).send(createReadStream(file, { start, end }));
      }
      if ((req.query as { download?: string }).download) reply.header("content-disposition", `attachment; filename="rowjow-video-${id.slice(0, 8)}-v${version}.mp4"`);
      return reply.header("content-length", size).send(createReadStream(file));
    });

    app.get("/tasks/:id/media/:version/captions", async (req, reply) => {
      const { id, version } = Version.parse(req.params);
      const file = path.join(mediaDirFor(mediaDir, id, version), "captions.srt");
      if (!existsSync(file)) return reply.code(404).send({ error: "no_captions" });
      return reply.header("content-type", "text/plain; charset=utf-8").header("content-disposition", `attachment; filename="rowjow-video-${id.slice(0, 8)}-v${version}.srt"`).send(readFileSync(file, "utf8"));
    });
  };
}

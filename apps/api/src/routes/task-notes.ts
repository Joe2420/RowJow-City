import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import { recordAudit } from "../audit.js";
import { requireOwner } from "../auth.js";
import { withTransaction } from "../db.js";
import { cleanName, fileText, MAX_FILE_BYTES, MAX_FILES } from "../task-notes.js";

const Id = z.object({ id: z.string().uuid() });
const One = Id.extend({ noteId: z.string().uuid() });

/** The owner's comments and files on a task. */
export function taskNoteRoutes({ db }: AppDeps): FastifyPluginAsync {
  return async (app) => {
    // Before the body is read, so nobody else can send this app large files.
    app.addHook("onRequest", requireOwner(db));
    // Files come in raw. Like JSON, this type can't be sent from another site without a preflight, which is never answered.
    app.addContentTypeParser("application/octet-stream", { parseAs: "buffer", bodyLimit: MAX_FILE_BYTES }, (_req, body, done) => done(null, body));

    app.get("/tasks/:id/notes", async (req) => {
      const { id } = Id.parse(req.params);
      const [comments, files] = await Promise.all([
        db.query("SELECT id, body, created_at FROM task_comments WHERE task_id = $1 ORDER BY created_at", [id]),
        db.query("SELECT id, name, octet_length(content) AS bytes, text <> '' AS readable, created_at FROM task_files WHERE task_id = $1 ORDER BY created_at", [id]),
      ]);
      return { comments: comments.rows, files: files.rows };
    });

    app.post("/tasks/:id/comments", async (req, reply) => {
      const { id } = Id.parse(req.params);
      const { body } = z.object({ body: z.string().trim().min(1).max(2000) }).parse(req.body);
      const row = await withTransaction(db, async (tx) => {
        if (!(await tx.query("SELECT 1 FROM tasks WHERE id = $1", [id])).rowCount) return null;
        const r = await tx.query<{ id: string }>("INSERT INTO task_comments (task_id, body) VALUES ($1, $2) RETURNING id, body, created_at", [id, body]);
        await recordAudit(tx, { actorType: "owner", actorId: req.principal!.id, action: "task.comment.add", targetType: "task", targetId: id, args: { commentId: r.rows[0]!.id }, outcome: "succeeded" });
        return r.rows[0]!;
      });
      return row ? reply.code(201).send(row) : reply.code(404).send({ error: "task_not_found" });
    });

    app.post("/tasks/:id/files", { bodyLimit: MAX_FILE_BYTES }, async (req, reply) => {
      const { id } = Id.parse(req.params);
      const name = cleanName(z.object({ name: z.string().min(1).max(1000) }).parse(req.query).name);
      if (!Buffer.isBuffer(req.body) || !req.body.length) return reply.code(400).send({ error: "empty_file", detail: "The file is empty." });
      const bytes = req.body;
      const text = await fileText(name, new Uint8Array(bytes));
      const out = await withTransaction(db, async (tx) => {
        // Locked, so two uploads at once can't pass the limit together.
        if (!(await tx.query("SELECT 1 FROM tasks WHERE id = $1 FOR UPDATE", [id])).rowCount) return "missing" as const;
        const n = (await tx.query<{ n: number }>("SELECT count(*)::int AS n FROM task_files WHERE task_id = $1", [id])).rows[0]!.n;
        if (n >= MAX_FILES) return "full" as const;
        const r = await tx.query<{ id: string }>("INSERT INTO task_files (task_id, name, content, text) VALUES ($1, $2, $3, $4) RETURNING id, name, octet_length(content) AS bytes, text <> '' AS readable, created_at", [id, name, bytes, text]);
        await recordAudit(tx, { actorType: "owner", actorId: req.principal!.id, action: "task.file.add", targetType: "task", targetId: id, args: { fileId: r.rows[0]!.id, name, bytes: bytes.length }, outcome: "succeeded" });
        return r.rows[0]!;
      });
      if (out === "missing") return reply.code(404).send({ error: "task_not_found" });
      if (out === "full") return reply.code(409).send({ error: "too_many_files", detail: `A task can hold ${MAX_FILES} files. Remove one first.` });
      return reply.code(201).send(out);
    });

    app.get("/tasks/:id/files/:noteId", async (req, reply) => {
      const { id, noteId } = One.parse(req.params);
      const f = (await db.query<{ name: string; content: Buffer }>("SELECT name, content FROM task_files WHERE id = $1 AND task_id = $2", [noteId, id])).rows[0];
      if (!f) return reply.code(404).send({ error: "file_not_found" });
      const name = encodeURIComponent(f.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
      return reply.header("content-type", "application/octet-stream").header("content-disposition", `attachment; filename*=UTF-8''${name}`).header("cache-control", "private, no-store").send(f.content);
    });

    for (const [part, table, action] of [["comments", "task_comments", "task.comment.remove"], ["files", "task_files", "task.file.remove"]] as const) {
      app.delete(`/tasks/:id/${part}/:noteId`, async (req, reply) => {
        const { id, noteId } = One.parse(req.params);
        const gone = await withTransaction(db, async (tx) => {
          const r = await tx.query(`DELETE FROM ${table} WHERE id = $1 AND task_id = $2`, [noteId, id]);
          if (r.rowCount) await recordAudit(tx, { actorType: "owner", actorId: req.principal!.id, action, targetType: "task", targetId: id, args: { id: noteId }, outcome: "succeeded" });
          return !!r.rowCount;
        });
        return gone ? { ok: true } : reply.code(404).send({ error: "not_found" });
      });
    }
  };
}

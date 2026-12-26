import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { queueVideo } from "../channel/desk.js";
import { mp4Ms } from "../channel/plan.js";
import { noChannelWriter } from "../channel/texts.js";
import { loadConfig } from "../config.js";
import { createPool, withTransaction } from "../db.js";
import { loadDotEnv } from "../env.js";
import { tagRender } from "../media/videolab.js";
import { mediaDirFor } from "../routes/media.js";

// Puts finished videos from a folder on the channel's schedule: pnpm channel:add <folder>
// The folder holds the mp4s and a posts.json with each one's words. Running it again adds nothing twice.
loadDotEnv();
const config = loadConfig();
const folder = process.argv[2];
if (!folder) throw new Error("Which folder? pnpm channel:add <folder>");
const Posts = z.array(z.object({
  file: z.string().regex(/^[\w.-]+\.mp4$/), who: z.enum(["rex", "koda"]), video: z.string().min(1).max(190),
  title: z.string().min(1).max(100), caption: z.string().max(1000), hashtags: z.array(z.string()).max(5),
  scenes: z.array(z.object({ heading: z.string(), narration: z.string() })).min(1),
}));
// The town runs from apps/api, so a relative folder counts from where the command was typed.
const dir = path.resolve(process.env.INIT_CWD ?? process.cwd(), folder);
const posts = Posts.parse(JSON.parse(readFileSync(path.join(dir, "posts.json"), "utf8")));
const mediaDir = config.MEDIA_DIR ?? path.resolve("../../videos");
const db = createPool(config.APP_DATABASE_URL);
try {
  const dept = (await db.query<{ id: string; agent: string }>(
    `SELECT d.id, a.id AS agent FROM departments d JOIN agents a ON a.department_id = d.id AND a.status <> 'retired'
      WHERE d.name = 'Video and Media' ORDER BY (a.role = 'specialist') DESC, a.created_at LIMIT 1`)).rows[0];
  if (!dept) throw new Error("Video and Media has no agent yet; run agents:setup once.");
  for (const p of posts) {
    const from = path.join(dir, p.file), data = readFileSync(from), sha = createHash("sha256").update(data).digest("hex"), ms = mp4Ms(data);
    const known = (await db.query("SELECT 1 FROM task_media_renders WHERE file_sha256 = $1", [sha])).rowCount;
    if (known) { console.log(`${p.file}: already in the Town`); continue; }
    const taskId = await withTransaction(db, async (tx) => {
      const id = (await tx.query<{ id: string }>(
        `INSERT INTO tasks (title, purpose, requested_by, department_id, status, reviewer_outcome, inputs) VALUES ($1, 'A finished video for the channel.', 'system:channel', $2, 'completed', $3, $4) RETURNING id`,
        [p.video, dept.id, JSON.stringify({ verdict: "own_script", notes: "Made in the Rex and Koda studio before the channel desk existed." }), JSON.stringify({ ownScript: true, studio: true, imported: true })])).rows[0]!.id;
      const to = mediaDirFor(mediaDir, id, 1);
      mkdirSync(to, { recursive: true });
      copyFileSync(from, path.join(to, "video.mp4"));
      await tx.query(
        `INSERT INTO task_media_renders (task_id, agent_id, version, title, script, voice, script_hash, ok, bytes, file_sha256, duration_ms, format) VALUES ($1,$2,1,$3,$4,$5,$6,true,$7,$8,$9,'vertical')`,
        [id, dept.agent, p.video, JSON.stringify(p.scenes), p.who, createHash("sha256").update(JSON.stringify(p.scenes)).digest("hex"), data.length, sha, ms]);
      if (ms) await tagRender(tx, id, 1, p.scenes[0]!.heading, ms);
      return id;
    });
    const post = await queueVideo({ db, channelWriter: noChannelWriter }, taskId, 1, new Date(), { title: p.title, caption: p.caption, hashtags: p.hashtags });
    const at = post ? (await db.query<{ goes_at: Date; look_first: string | null }>("SELECT goes_at, look_first FROM channel_posts WHERE id = $1", [post])).rows[0] : null;
    console.log(`${p.file}: ${at ? `planned for ${at.goes_at.toLocaleString("en-GB", { timeZone: "Europe/Luxembourg" })}${at.look_first ? `, but waits for your OK: ${at.look_first}` : ""}` : "not planned"}`);
  }
} finally { await db.end(); }

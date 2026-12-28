import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { recordAudit } from "../audit.js";
import { withTransaction, type Db } from "../db.js";
import { tagRender } from "../media/videolab.js";
import { mediaDirFor } from "../routes/media.js";
import { mp4Ms } from "./plan.js";
import { lookFirst, type ScriptScene } from "./texts.js";

/**
 * A newer version of a planned video takes its place, with the same words and date (joe, 28 Dec 2026: "the next ones
 * should be the actual latest versions"). The old post is cancelled, and the running Town takes it back from the posting
 * service in its next round. Until that is done the new one is held, so the two are never both on their way.
 */
export const HOLD = "the older version is still being taken back from Buffer";

interface Planned { id: string; task_id: string; version: number; title: string; caption: string; hashtags: string[]; goes_at: Date; look_first: string | null }

export async function swapVideo(db: Db, mediaDir: string, video: string, file: string, now = new Date()): Promise<{ postId: string; goesAt: Date; again: boolean }> {
  const data = readFileSync(file), sha = createHash("sha256").update(data).digest("hex"), ms = mp4Ms(data);
  if (!ms) throw new Error("This is not a video the Town can read.");
  return withTransaction(db, async (tx) => {
    const found = (await tx.query<Planned & { file_sha256: string }>(
      `SELECT p.* FROM channel_posts p JOIN tasks t ON t.id = p.task_id WHERE p.state = 'queued' AND $1 IN (t.title, p.title) FOR UPDATE OF p`, [video])).rows;
    if (found.length !== 1) throw new Error(found.length ? `More than one planned video is called "${video}".` : `No planned video is called "${video}".`);
    const old = found[0]!;
    if (old.file_sha256 === sha) return { postId: old.id, goesAt: old.goes_at, again: true };
    if ((await tx.query("SELECT 1 FROM channel_deliveries WHERE post_id = $1 AND status = 'posted'", [old.id])).rowCount) throw new Error("It is already posted.");
    if (old.goes_at.getTime() < now.getTime() + 3_600_000) throw new Error("It goes out within the hour, which is too late to swap it.");
    const r = (await tx.query<{ agent_id: string; title: string; script: ScriptScene[]; voice: string; next: number }>(
      `SELECT r.agent_id, r.title, r.script, r.voice, (SELECT max(version) + 1 FROM task_media_renders WHERE task_id = r.task_id) AS next
         FROM task_media_renders r WHERE r.task_id = $1 AND r.version = $2`, [old.task_id, old.version])).rows[0]!;
    const dir = mediaDirFor(mediaDir, old.task_id, r.next);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "video.mp4"), data);
    await tx.query(
      `INSERT INTO task_media_renders (task_id, agent_id, version, title, script, voice, script_hash, ok, bytes, file_sha256, duration_ms, format) VALUES ($1,$2,$3,$4,$5,$6,$7,true,$8,$9,$10,'vertical')`,
      [old.task_id, r.agent_id, r.next, r.title, JSON.stringify(r.script), r.voice, createHash("sha256").update(JSON.stringify(r.script)).digest("hex"), data.length, sha, ms]);
    await tagRender(tx, old.task_id, r.next, r.script[0]?.heading ?? "", ms);
    await tx.query("UPDATE channel_posts SET state = 'cancelled', updated_at = now() WHERE id = $1", [old.id]);
    const id = (await tx.query<{ id: string }>(
      `INSERT INTO channel_posts (task_id, version, file_sha256, title, caption, hashtags, goes_at, look_first) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [old.task_id, r.next, sha, old.title, old.caption, old.hashtags, old.goes_at, HOLD])).rows[0]!.id;
    await recordAudit(tx, { actorType: "system", action: "channel.swap", targetType: "channel_post", targetId: id, args: { title: old.title, instead: old.id, version: r.next }, outcome: "succeeded" });
    return { postId: id, goesAt: old.goes_at, again: false };
  });
}

/** Lets the new version go out once nothing of the older one is left at the service. True when it is free. */
export async function freeSwap(db: Db, postId: string): Promise<boolean> {
  const p = (await db.query<Planned & { script: ScriptScene[]; duration_ms: number }>(
    "SELECT p.*, r.script, r.duration_ms FROM channel_posts p JOIN task_media_renders r USING (task_id, version) WHERE p.id = $1", [postId])).rows[0];
  if (!p) return false;
  if (p.look_first !== HOLD) return true;
  // A hand-over that was cut off counts too: an upload in progress shows as a try of the last minutes.
  const left = await db.query(
    `SELECT 1 FROM channel_deliveries d JOIN channel_posts o ON o.id = d.post_id
      WHERE o.task_id = $1 AND o.id <> $2 AND (d.status IN ('sending','scheduled') OR (d.status = 'waiting' AND d.tried_at > now() - interval '10 minutes')) LIMIT 1`, [p.task_id, postId]);
  if (left.rowCount) return false;
  await db.query("UPDATE channel_posts SET look_first = $2, updated_at = now() WHERE id = $1 AND look_first = $3", [postId, lookFirst(p, p.script, p.duration_ms), HOLD]);
  return true;
}

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { AppDeps } from "../app.js";
import { recordAudit } from "../audit.js";
import type { Db } from "../db.js";
import { READY_SCRIPTS, type ReadyScript } from "./ready-scripts.js";
import { PRACTICE_TOPICS } from "../media/practice.js";
import { updateRules } from "../media/videolab.js";
import { makingVideo, mediaDirFor, startStudio } from "../routes/media.js";
import { readStop } from "../stop.js";
import { Refused, type Account, type Platform, type ServicePost } from "./buffer.js";
import { localTime, nextSlot } from "./plan.js";
import { bodyFor, checkedTopics, lookFirst, tidyTags, writeTexts, type PostTexts, type ScriptScene } from "./texts.js";

/**
 * The channel desk (joe, 26 Dec 2026: "the twn needs to do that automatically"). Every few minutes it
 * does what is due: make a video when few are ready, write its texts, put it on the next free date, hand
 * it to the posting service, check that it went out and read back how it did. Fixed rules in code decide;
 * no agent can reach any of this. Everything is in the database, so it goes on where it was after a stop.
 */
export type DeskDeps = Pick<AppDeps, "config" | "db" | "mediaDir" | "writer" | "motion" | "publisher" | "channelWriter" | "gpuIdle"> & Partial<Pick<AppDeps, "pcUnused">> & { readyScripts?: ReadyScript[] };
type Log = (what: string, error?: unknown) => void;

export interface Settings {
  auto_publish: boolean; auto_make: boolean; platforms: Platform[]; days: number[]; post_time: string; timezone: string; theme: string;
  keep_ready: number; make_from: number; make_to: number; service: { at: string; accounts: Account[]; error: string | null } | null;
}
export interface Post extends PostTexts {
  id: string; task_id: string; version: number; file_sha256: string; goes_at: Date; state: "queued" | "cancelled"; look_first: string | null; approved_at: Date | null;
}
export interface Delivery {
  post_id: string; platform: Platform; status: "waiting" | "sending" | "scheduled" | "posted" | "failed"; account_id: string | null; asset_id: string | null; service_id: string | null;
  body: string | null; due_at: Date | null; tried_at: Date | null; attempts: number; error: string | null; url: string | null; posted_at: Date | null; results_at: Date | null;
}

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
/** Handed over this long before its date: the PC may be off at the date itself, and most posts can still be stopped here. */
export const HAND_OVER = 48 * HOUR;
/** A new video never goes out sooner than this, so there is time to see it first. */
export const TIME_TO_LOOK = 12 * HOUR;
const MAX_TRIES = 5;
const say = (e: unknown) => (e as Error).message.slice(0, 300);

export async function settingsOf(db: Db): Promise<Settings> {
  return (await db.query<Settings>("SELECT * FROM channel_settings")).rows[0]!;
}
export const mayGoOut = (s: Settings, p: Pick<Post, "look_first" | "approved_at">): boolean => Boolean(p.approved_at) || (s.auto_publish && !p.look_first);

/** Nothing new happens, and what is scheduled is taken back, while the owner has the Town or the department stopped. */
async function halted(deps: DeskDeps): Promise<boolean> {
  const stop = await readStop(deps.db, deps.config.STOP_FILE);
  if (stop.globalStop || stop.stopFile) return true;
  return Boolean((await deps.db.query(
    `SELECT 1 FROM kill_switches k JOIN departments d ON k.scope_type = 'department' AND k.scope_id = d.id::text
      WHERE k.active AND d.name = 'Video and Media' LIMIT 1`)).rowCount);
}

export async function freeSlot(db: Db, s: Settings, after: Date): Promise<Date> {
  const taken = await db.query<{ goes_at: Date }>("SELECT goes_at FROM channel_posts WHERE state = 'queued' AND goes_at > $1", [after]);
  return nextSlot(s, after, taken.rows.map((r) => r.goes_at));
}

/** Puts a finished video on the next free date. Returns null when it can't or already is there. */
export async function queueVideo(deps: Pick<DeskDeps, "db" | "channelWriter">, taskId: string, version: number, now: Date, given?: PostTexts): Promise<string | null> {
  const { db } = deps;
  const r = (await db.query<{ title: string; script: ScriptScene[]; file_sha256: string | null; duration_ms: number }>(
    "SELECT t.title, r.script, r.file_sha256, r.duration_ms FROM task_media_renders r JOIN tasks t ON t.id = r.task_id WHERE r.task_id = $1 AND r.version = $2 AND r.ok", [taskId, version])).rows[0];
  if (!r?.file_sha256) return null;
  if ((await db.query("SELECT 1 FROM channel_posts WHERE task_id = $1 AND state = 'queued'", [taskId])).rowCount) return null;
  const t = given ?? await writeTexts(deps.channelWriter, r.title, r.script);
  const s = await settingsOf(db);
  const goesAt = await freeSlot(db, s, new Date(now.getTime() + TIME_TO_LOOK));
  const made = await db.query<{ id: string }>(
    `INSERT INTO channel_posts (task_id, version, file_sha256, title, caption, hashtags, goes_at, look_first) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT DO NOTHING RETURNING id`,
    [taskId, version, r.file_sha256, t.title, t.caption, tidyTags(t.hashtags), goesAt, lookFirst(t, r.script, r.duration_ms)]);
  const id = made.rows[0]?.id ?? null;
  if (id) await recordAudit(db, { actorType: "system", action: "channel.queue", targetType: "task", targetId: taskId, args: { post: id, version, title: t.title, goesAt }, outcome: "succeeded" });
  return id;
}

/** joe's pick when he made one, else the character that wasn't used last. */
async function versionFor(db: Db, taskId: string): Promise<number | null> {
  const ready = (await db.query<{ version: number; voice: string; pick: string | null }>(
    "SELECT r.version, r.voice, t.inputs->>'studioPick' AS pick FROM task_media_renders r JOIN tasks t ON t.id = r.task_id WHERE r.task_id = $1 AND r.ok ORDER BY r.version", [taskId])).rows;
  const last = (await db.query<{ voice: string }>(
    "SELECT r.voice FROM channel_posts p JOIN task_media_renders r USING (task_id, version) WHERE p.state = 'queued' ORDER BY p.goes_at DESC LIMIT 1")).rows[0]?.voice;
  return (ready.find((r) => r.voice === r.pick) ?? ready.find((r) => r.voice !== last) ?? ready[0])?.version ?? null;
}

// ---- the posting service

export async function lookAtService(deps: Pick<DeskDeps, "db" | "publisher">, now: Date): Promise<Settings["service"]> {
  let service: NonNullable<Settings["service"]>;
  try { service = { at: now.toISOString(), accounts: await deps.publisher.accounts(), error: null }; } catch (e) { service = { at: now.toISOString(), accounts: [], error: say(e) }; }
  await deps.db.query("UPDATE channel_settings SET service = $1", [JSON.stringify(service)]);
  return service;
}

const setDelivery = (db: Db, d: Pick<Delivery, "post_id" | "platform">, set: Partial<Delivery>) => {
  const keys = Object.keys(set);
  return db.query(`UPDATE channel_deliveries SET ${keys.map((k, i) => `${k} = $${i + 3}`).join(", ")} WHERE post_id = $1 AND platform = $2`, [d.post_id, d.platform, ...Object.values(set)]);
};

/** Takes a scheduled post back from the service. The video can then be changed, moved or sent again. */
export async function takeBack(deps: Pick<DeskDeps, "db" | "publisher">, d: Delivery, why: string): Promise<void> {
  await deps.publisher.remove(d.service_id!);
  await setDelivery(deps.db, d, { status: "waiting", service_id: null, due_at: null, tried_at: null, attempts: 0, error: null });
  await recordAudit(deps.db, { actorType: "system", action: "channel.take_back", targetType: "channel_post", targetId: d.post_id, args: { platform: d.platform, why }, outcome: "succeeded" });
}

const openDeliveries = async (db: Db) => (await db.query<Delivery & { post: Pick<Post, "state" | "look_first" | "approved_at"> }>(
  `SELECT d.*, jsonb_build_object('state', p.state, 'look_first', p.look_first, 'approved_at', p.approved_at) AS post
     FROM channel_deliveries d JOIN channel_posts p ON p.id = d.post_id WHERE d.status IN ('sending','scheduled') ORDER BY d.due_at`)).rows;

/** Takes back every scheduled post that should not go out any more: stopped, cancelled, platform off, or no OK. */
export async function takeBackUnwanted(deps: DeskDeps, now: Date, log: Log = () => undefined): Promise<{ took: number; left: number }> {
  const stop = await halted(deps), s = await settingsOf(deps.db);
  let took = 0, left = 0;
  for (const d of await openDeliveries(deps.db)) {
    if (!stop && d.post.state === "queued" && mayGoOut(s, d.post) && s.platforms.includes(d.platform)) continue;
    // "sending": not known yet whether it exists; the next round finds out first.
    if (d.status === "sending") { left++; continue; }
    if (d.due_at! <= now) continue;
    try { await takeBack(deps, d, stop ? "stopped" : "no longer wanted"); took++; } catch (e) { left++; log("a post could not be taken back", e); }
  }
  return { took, left };
}

/**
 * An answer from the service was lost (a stop, a crash, no internet), so the post may or may not exist.
 * The Town looks for it there and never sends it again before it is sure.
 */
async function settleSending(deps: DeskDeps, d: Delivery, now: Date): Promise<void> {
  const tried = d.tried_at!.getTime();
  // The service may tidy the text, so the same moment on the same account counts as well.
  const flat = (t: string) => t.replace(/\s+/g, " ").trim();
  const found = (await deps.publisher.since(d.account_id!, new Date(tried - 10 * MIN)))
    .find((p) => flat(p.text) === flat(d.body!) || (p.dueAt !== null && Math.abs(Date.parse(p.dueAt) - d.due_at!.getTime()) < MIN));
  if (found) await setDelivery(deps.db, d, { status: "scheduled", service_id: found.id, error: null });
  // Only after a while: the service may still have been working on it.
  else if (now.getTime() - tried > 15 * MIN) await setDelivery(deps.db, d, { status: "waiting" });
}

/** After its date: did it go out? Returns true once it is public. */
async function followUp(deps: DeskDeps, d: Delivery, p: ServicePost | null, now: Date): Promise<boolean> {
  if (!p || p.status === "error") {
    await setDelivery(deps.db, d, { status: "failed", error: p ? p.error ?? "The platform refused the post." : "The post is gone from Buffer. Someone removed it there." });
    return false;
  }
  if (p.status !== "sent") {
    if (now.getTime() - d.due_at!.getTime() > 6 * HOUR && !d.error) await setDelivery(deps.db, d, { error: "It should have gone out by now, but Buffer hasn't posted it." });
    return false;
  }
  await setDelivery(deps.db, d, { status: "posted", url: p.url, posted_at: p.sentAt ? new Date(p.sentAt) : now, error: null });
  await recordAudit(deps.db, { actorType: "system", action: "channel.posted", targetType: "channel_post", targetId: d.post_id, args: { platform: d.platform, url: p.url }, outcome: "succeeded" });
  return true;
}

async function handOver(deps: DeskDeps, post: Post, platform: Platform, account: Account, now: Date): Promise<void> {
  const { db, publisher } = deps;
  await db.query("INSERT INTO channel_deliveries (post_id, platform) VALUES ($1, $2) ON CONFLICT DO NOTHING", [post.id, platform]);
  const d = (await db.query<Delivery>("SELECT * FROM channel_deliveries WHERE post_id = $1 AND platform = $2", [post.id, platform])).rows[0]!;
  if (d.status !== "waiting") return;
  if (d.tried_at && now.getTime() - d.tried_at.getTime() < Math.min(6, 2 ** d.attempts / 4) * HOUR) return;
  await setDelivery(db, d, { tried_at: now, attempts: d.attempts + 1, account_id: account.id });
  let sending = false;
  try {
    let asset = d.asset_id;
    if (!asset) {
      const file = path.join(mediaDirFor(deps.mediaDir, post.task_id, post.version), "video.mp4");
      const sha = await readFile(file).then((b) => createHash("sha256").update(b).digest("hex"), () => null);
      if (sha !== post.file_sha256) {
        await setDelivery(db, d, { status: "failed", error: sha ? "The video file was changed after it was planned, so it was not sent." : "The video file is gone." });
        return;
      }
      asset = await publisher.upload(file);
      await setDelivery(db, d, { asset_id: asset });
    }
    // The upload took a while: look again whether it still may go out, and with which words.
    const fresh = (await db.query<Post>("SELECT * FROM channel_posts WHERE id = $1", [post.id])).rows[0]!;
    const s = await settingsOf(db);
    if (await halted(deps) || fresh.state !== "queued" || !mayGoOut(s, fresh) || !s.platforms.includes(platform)) return;
    const body = bodyFor(platform, fresh);
    const due = new Date(Math.max(fresh.goes_at.getTime(), now.getTime() + 15 * MIN));
    sending = true;
    await setDelivery(db, d, { status: "sending", body, due_at: due });
    const id = await publisher.schedule({ accountId: account.id, platform, assetId: asset, text: body, title: fresh.title, dueAt: due });
    await setDelivery(db, d, { status: "scheduled", service_id: id, error: null });
    await recordAudit(db, { actorType: "system", action: "channel.hand_over", targetType: "channel_post", targetId: post.id, args: { platform, account: account.name, dueAt: due, approvedByOwner: Boolean(fresh.approved_at), standingOk: s.auto_publish }, outcome: "succeeded" });
  } catch (e) {
    const no = e instanceof Refused;
    // After a real "no", or before the post was asked for, nothing exists there. Otherwise it stays "sending" until that is known.
    // No internet or a limit is only a matter of time; the same refusal five times is not.
    const status = sending && !no ? "sending" : no && !e.later && d.attempts + 1 >= MAX_TRIES ? "failed" : "waiting";
    // An uploaded file the service no longer has is sent again.
    await setDelivery(db, d, { status, error: say(e), ...(sending && no && !e.later ? { asset_id: null } : {}) });
    await recordAudit(db, { actorType: "system", action: "channel.hand_over", targetType: "channel_post", targetId: post.id, args: { platform, error: say(e) }, outcome: "failed" });
  }
}

/** Views and likes of what went out, once a day for a month. The newest numbers count in the Video Lab. */
async function readResults(deps: DeskDeps, now: Date, log: Log): Promise<number> {
  const due = (await deps.db.query<Delivery & { task_id: string; version: number }>(
    `SELECT d.*, p.task_id, p.version FROM channel_deliveries d JOIN channel_posts p ON p.id = d.post_id
      WHERE d.status = 'posted' AND d.posted_at > $1::timestamptz - interval '30 days' AND COALESCE(d.results_at, d.posted_at) < $1::timestamptz - interval '1 day' LIMIT 20`, [now])).rows;
  let n = 0;
  for (const d of due) {
    try {
      const p = await deps.publisher.get(d.service_id!);
      await setDelivery(deps.db, d, { results_at: now, ...(p?.url ? { url: p.url } : {}) });
      if (!p || p.metrics.views === null) continue;
      await deps.db.query(
        "INSERT INTO media_results (task_id, version, platform, views, likes, shares, comments, hours_live, entered_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'system:channel')",
        [d.task_id, d.version, d.platform, p.metrics.views, p.metrics.likes, p.metrics.shares, p.metrics.comments, Math.round((now.getTime() - d.posted_at!.getTime()) / HOUR)]);
      n++;
    } catch (e) { log("reading results failed", e); }
  }
  if (n) await updateRules(deps.db);
  return n;
}

// ---- making new videos

export async function nextTopic(deps: Pick<DeskDeps, "db" | "channelWriter">, s: Settings): Promise<{ id: string; topic: string; notes: string } | null> {
  const pick = async () => (await deps.db.query<{ id: string; topic: string; notes: string }>(
    "SELECT id, topic, notes FROM channel_topics WHERE status = 'new' ORDER BY made_by = 'owner' DESC, created_at, id LIMIT 1")).rows[0] ?? null;
  const waiting = await pick();
  if (waiting) return waiting;
  const used = (await deps.db.query<{ t: string }>(
    "SELECT topic AS t FROM channel_topics UNION SELECT title FROM channel_posts UNION SELECT t.title FROM tasks t JOIN channel_posts p ON p.task_id = t.id")).rows.map((r) => r.t);
  const best = (await deps.db.query<{ title: string }>(
    "SELECT p.title FROM channel_posts p JOIN media_results m USING (task_id, version) GROUP BY p.id ORDER BY max(m.views) DESC LIMIT 5")).rows.map((r) => r.title);
  let ideas = deps.channelWriter.enabled ? checkedTopics(await deps.channelWriter.topics(s.theme, used, best).catch(() => null), used) : [];
  if (!ideas.length) ideas = checkedTopics({ topics: PRACTICE_TOPICS }, used).slice(0, 1);
  for (const t of ideas) await deps.db.query("INSERT INTO channel_topics (topic, made_by) VALUES ($1, 'town') ON CONFLICT DO NOTHING", [t]);
  return pick();
}

/** The next finished script that has not been made yet. The owner's own topics go first. */
export async function nextReady(db: DeskDeps["db"], scripts: ReadyScript[]): Promise<ReadyScript | null> {
  if ((await db.query("SELECT 1 FROM channel_topics WHERE status = 'new' AND made_by = 'owner' LIMIT 1")).rowCount) return null;
  const used = new Set((await db.query<{ t: string }>("SELECT lower(topic) AS t FROM channel_topics WHERE status <> 'new'")).rows.map((r) => r.t));
  return scripts.find((x) => !used.has(x.title.toLowerCase())) ?? null;
}

/** Starts the next video. The owner's button skips the night hours; the Town itself waits for a free PC. */
export async function makeNext(deps: DeskDeps, log: Log): Promise<{ ok: true; taskId: string; topic: string } | { ok: false; code: number; error: string; detail: string }> {
  // Checked before a topic is asked for, so nothing is loaded for a video that can't be made.
  if (makingVideo()) return { ok: false, code: 409, error: "already_making_a_video", detail: "A video is being made right now. One at a time." };
  if (!deps.motion.enabled || !deps.writer.enabled) return { ok: false, code: 424, error: "studio_off", detail: "The Rex and Koda studio or the free scriptwriter is not set up on this PC." };
  const ready = await nextReady(deps.db, deps.readyScripts ?? READY_SCRIPTS);
  if (ready) {
    const r = await startStudio(deps, { type: "system", id: "channel" }, { title: ready.title, scenes: ready.scenes.map((x) => ({ heading: x.heading ?? "", narration: x.narration })), notes: "" }, (e) => log("a channel video failed", e));
    if (!r.ok) return r;
    await deps.db.query("INSERT INTO channel_topics (topic, made_by, status, task_id) VALUES ($1, 'town', 'used', $2) ON CONFLICT ((lower(topic))) DO UPDATE SET status = 'used', task_id = EXCLUDED.task_id", [ready.title, r.taskId]);
    return { ...r, topic: ready.title };
  }
  const topic = await nextTopic(deps, await settingsOf(deps.db));
  if (!topic) return { ok: false, code: 409, error: "no_topic", detail: "There is no topic left. Add one." };
  const r = await startStudio(deps, { type: "system", id: "channel" }, { topic: topic.topic, notes: topic.notes }, (e) => log("a channel video failed", e));
  if (!r.ok) return r;
  await deps.db.query("UPDATE channel_topics SET status = 'used', task_id = $2 WHERE id = $1", [topic.id, r.taskId]);
  return { ...r, topic: topic.topic };
}

async function makeWhenFew(deps: DeskDeps, s: Settings, now: Date, log: Log): Promise<string | null> {
  if (!s.auto_make || makingVideo()) return null;
  const hour = localTime(now, s.timezone).hour;
  const night = hour >= s.make_from && hour < s.make_to;
  // A missed night (PC off): by day too, but only when a post in the next two days has no video yet, the PC sits
  // unused and nothing was made in the last 20 hours (joe, 27 Dec 2026: "Yes, when the PC sits unused", one a day).
  if (!night && !(await shortSoon(deps, s, now))) return null;
  const c = (await deps.db.query<{ ready: number; today: number; recent: number }>(
    `SELECT (SELECT count(*)::int FROM channel_posts WHERE state = 'queued' AND goes_at > $1) AS ready,
            (SELECT count(*)::int FROM tasks WHERE inputs->>'channel' = 'true' AND created_at > $1::timestamptz - interval '20 hours') AS today,
            (SELECT count(*)::int FROM tasks WHERE inputs->>'channel' = 'true' AND created_at > $1::timestamptz - interval '2 hours') AS recent`, [now])).rows[0]!;
  // At most two a night and not right after another, so a studio that keeps failing doesn't keep the PC busy.
  if (night ? c.ready >= s.keep_ready || c.today >= 2 || c.recent : c.today > 0) return null;
  if (!night && !(await (deps.pcUnused ?? (async () => false))())) return null;
  if (!(await deps.gpuIdle())) return null;
  const r = await makeNext(deps, log);
  return r.ok ? r.topic : null;
}

/** Whether a posting moment in the next two days, that a video made now could still reach, has no video planned for it. */
async function shortSoon(deps: DeskDeps, s: Settings, now: Date): Promise<boolean> {
  // Only moments a video made now could still fill: about an hour to make, then never sooner than TIME_TO_LOOK.
  const from = new Date(now.getTime() + TIME_TO_LOOK + 2 * HOUR), until = new Date(now.getTime() + 48 * HOUR), slots: Date[] = [];
  for (let at = nextSlot(s, from, []); at <= until && slots.length < 14; at = nextSlot(s, at, [])) slots.push(at);
  if (!slots.length) return false;
  const planned = (await deps.db.query<{ n: number }>("SELECT count(*)::int AS n FROM channel_posts WHERE state = 'queued' AND goes_at > $1 AND goes_at <= $2", [from, until])).rows[0]!.n;
  return planned < slots.length;
}

/** Videos the desk had made that aren't planned yet. */
async function queueFinished(deps: DeskDeps, now: Date): Promise<number> {
  if (makingVideo()) return 0;
  const done = (await deps.db.query<{ id: string; title: string }>(
    `SELECT t.id, t.title FROM tasks t WHERE t.inputs->>'channel' = 'true' AND t.created_at > $1::timestamptz - interval '30 days'
        AND EXISTS (SELECT 1 FROM task_media_renders r WHERE r.task_id = t.id AND r.ok) AND NOT EXISTS (SELECT 1 FROM channel_posts p WHERE p.task_id = t.id)
      ORDER BY t.created_at`, [now])).rows;
  let n = 0;
  for (const t of done) {
    const version = await versionFor(deps.db, t.id);
    if (version && await queueVideo(deps, t.id, version, now, (deps.readyScripts ?? READY_SCRIPTS).find((x) => x.title === t.title)?.post)) n++;
  }
  return n;
}

// ---- one round

export interface Pass { halted: boolean; queued: number; handedOver: number; tookBack: number; posted: number; results: number; making: string | null }

let busy: Promise<unknown> = Promise.resolve();
/** Rounds and the owner's changes to planned posts take turns, so they never work on the same post at once. */
export function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const next = busy.then(work, work);
  busy = next.catch(() => undefined);
  return next;
}

export const channelPass = (deps: DeskDeps, now = new Date(), log: Log = () => undefined): Promise<Pass> => inTurn(() => pass(deps, now, log));

async function pass(deps: DeskDeps, now: Date, log: Log): Promise<Pass> {
  const { db, publisher } = deps;
  const out: Pass = { halted: await halted(deps), queued: 0, handedOver: 0, tookBack: 0, posted: 0, results: 0, making: null };
  let s = await settingsOf(db);
  if (publisher.enabled) {
    for (const d of await openDeliveries(db)) if (d.status === "sending") await settleSending(deps, d, now).catch((e) => log("looking for a post failed", e));
    out.tookBack = (await takeBackUnwanted(deps, now, log)).took;
    for (const d of await openDeliveries(db)) {
      if (d.status !== "scheduled" || d.due_at! > now) continue;
      try { if (await followUp(deps, d, await publisher.get(d.service_id!), now)) out.posted++; } catch (e) { log("a scheduled post could not be checked", e); }
    }
  }
  if (out.halted) return out;

  out.queued = await queueFinished(deps, now);

  // A date that passed (the PC was off, or it still waits for an OK) moves to the next free one, unless it is already out somewhere.
  const late = (await db.query<{ id: string }>(
    `SELECT id FROM channel_posts p WHERE state = 'queued' AND goes_at < $1::timestamptz + interval '10 minutes'
        AND NOT EXISTS (SELECT 1 FROM channel_deliveries d WHERE d.post_id = p.id AND d.status <> 'waiting') ORDER BY goes_at`, [now])).rows;
  for (const p of late) await db.query("UPDATE channel_posts SET goes_at = $2, updated_at = now() WHERE id = $1", [p.id, await freeSlot(db, s, new Date(now.getTime() + HOUR))]);

  if (publisher.enabled) {
    const due = (await db.query<Post>(
      `SELECT * FROM channel_posts p WHERE state = 'queued' AND goes_at < $1 AND goes_at > $2::timestamptz - interval '2 days'
          AND (SELECT count(*) FROM channel_deliveries d WHERE d.post_id = p.id AND d.platform = ANY($3) AND d.status <> 'waiting') < cardinality($3::text[]) ORDER BY goes_at`,
      [new Date(now.getTime() + HAND_OVER), now, s.platforms])).rows.filter((p) => mayGoOut(s, p));
    const age = s.service ? now.getTime() - Date.parse(s.service.at) : Infinity;
    if (age > (due.length ? HOUR : DAY) || (s.service?.error && age > 15 * MIN)) s = { ...s, service: await lookAtService(deps, now) };
    for (const p of due) for (const platform of s.platforms) {
      const account = s.service?.accounts.find((a) => a.platform === platform && a.ok);
      if (!account) continue;
      await handOver(deps, p, platform, account, now);
      out.handedOver++;
    }
    out.results = await readResults(deps, now, log);
  }
  out.making = await makeWhenFew(deps, s, now, log);
  return out;
}

import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import { recordAudit } from "../audit.js";
import { requireAgent, requireOwner } from "../auth.js";
import { withTransaction } from "../db.js";
import { CHECK_NAMES, type CheckName } from "../engineering/sandbox.js";
import { blockingProblems, fixList, scanChanges, scanReportLines, type CodeScan } from "../engineering/scan.js";
import { maskPatch, scanPatch, type SecretFinding } from "../engineering/secrets.js";
import { isProtected, WorkspaceError } from "../engineering/workspace.js";
import { authorise, refuse, taskFor, taskTarget, type TaskRow } from "./gateway.js";

/**
 * Software and Engineering (Phase 7). The Engineer's tools: a private
 * workspace per task, file reads and writes inside it, named checks in the
 * no-network sandbox, and a hand-in that turns the diff and check results
 * into the task's report. Every call is policy-checked and audited.
 *
 * The owner, and only the owner, pushes an approved branch to GitHub. Nothing
 * here merges or deploys.
 */

const REPO_SCOPE = { type: "repo" as const, id: "town" };
const Uuid = z.object({ id: z.string().uuid() });
const ReadBody = z.object({ path: z.string().min(1).max(300) });
const WriteBody = z.object({ path: z.string().min(1).max(300), content: z.string().max(200_000).nullable() });
const CheckBody = z.object({ check: z.enum(CHECK_NAMES as [CheckName, ...CheckName[]]) });
const SubmitBody = z.object({ summaryMd: z.string().min(20).max(20_000) });
const ProgressBody = z.object({ step: z.string().min(1).max(200) });
const PATCH_CHARS = 150_000;

interface WsRow { task_id: string; branch: string; base_sha: string; pushed_sha: string | null; push_url: string | null; pushed_at: Date | null }
interface RunRow { check_name: string; exit_code: number; timed_out: boolean; diff_hash: string; output_tail: string; created_at: Date }

/** The latest run of each check on exactly this state of the changes. */
async function runsFor(db: AppDeps["db"], taskId: string, diffHash: string): Promise<RunRow[]> {
  return (await db.query<RunRow>(
    `SELECT DISTINCT ON (check_name) check_name, exit_code, timed_out, diff_hash, output_tail, created_at
       FROM task_code_runs WHERE task_id = $1 AND diff_hash = $2 ORDER BY check_name, created_at DESC`, [taskId, diffHash],
  )).rows;
}

const where = (f: SecretFinding) => `${f.file}:${f.line} (${f.rule})`;

function codeChecks(files: string[], hash: string, runs: RunRow[], scan: CodeScan) {
  const passed = (n: string) => runs.some((r) => r.check_name === n && r.exit_code === 0);
  const failed = runs.filter((r) => r.exit_code !== 0).map((r) => r.check_name);
  const problems = [
    ...(files.length ? [] : ["The patch is empty."]),
    ...(passed("typecheck") ? [] : ["The typecheck has not passed on the final changes."]),
    ...failed.map((n) => `${n} failed on the final changes.`),
    ...blockingProblems(scan),
  ];
  return {
    kind: "code" as const,
    ok: problems.length === 0,
    problems,
    diffHash: hash,
    files,
    protected: files.filter(isProtected),
    secrets: scan.secrets.map(({ file, line, rule }) => ({ file, line, rule })),
    semgrep: scan.semgrep.map(({ file, line, rule, severity }) => ({ file, line, rule, severity })),
    deps: scan.deps.map(({ name, version, id, severity }) => ({ name, version, id, severity })),
    lint: { errors: scan.lint.filter((f) => f.severity === "error").length, warnings: scan.lint.filter((f) => f.severity === "warning").length },
    checks: Object.fromEntries(runs.map((r) => [r.check_name, { exitCode: r.exit_code, timedOut: r.timed_out }])),
  };
}

export function agentCodeRoutes({ config, db, workspaces, sandbox, semgrep, osv }: AppDeps): FastifyPluginAsync {
  const usdPerEur = config.USD_PER_EUR;
  return async (app) => {
    app.addHook("preHandler", requireAgent(db));
    const me = (req: { principal: { id: string } | null }) => req.principal!.id;

    /** Policy check for one code action on one task, in its own transaction. */
    async function allow(agentId: string, taskId: string, capability: string, payload: unknown, opts: { write?: boolean } = {}) {
      return withTransaction(db, async (tx) => {
        const on = await taskFor(tx, agentId, taskId);
        // Changes only while the work is open: never during or after review.
        if (!on || (opts.write && (on.reviewing || !["assigned", "in_progress"].includes(on.task.status)))) return { ok: false as const, reason: "task_not_found_or_not_yours" };
        const auth = await authorise(tx, agentId, config.STOP_FILE, usdPerEur, { capability, scope: capability === "doc.draft" ? { type: "department", id: on.task.department_id } : REPO_SCOPE, payload, target: taskTarget(on.task) });
        if (!auth.ok) return auth;
        const ws = await tx.query<WsRow>("SELECT * FROM task_workspaces WHERE task_id = $1", [taskId]);
        return { ok: true as const, task: on.task, reviewing: on.reviewing, ws: ws.rows[0] ?? null };
      });
    }
    const audit = (agentId: string, taskId: string, action: string, args: Record<string, unknown>, outcome: "succeeded" | "failed" = "succeeded") =>
      recordAudit(db, { actorType: "agent", actorId: agentId, action, targetType: "task", targetId: taskId, args, outcome });
    /** Shows what the Engineer is doing right now on the task (only while it is in progress). The audit event also refreshes the town live. */
    async function progress(agentId: string, taskId: string, step: string) {
      const r = await db.query("UPDATE tasks SET status_note = $2, updated_at = now() WHERE id = $1 AND status = 'in_progress'", [taskId, step.slice(0, 200)]);
      if (r.rowCount) await audit(agentId, taskId, "task.progress", { step: step.slice(0, 200) });
    }

    app.setErrorHandler(async (err, _req, reply) => {
      if (err instanceof WorkspaceError) return reply.code(err.code === "not_found" ? 404 : 400).send({ error: err.code, detail: err.message });
      throw err;
    });

    // Open (or reopen) the task's workspace. The first call clones the repository and downloads packages for the sandbox.
    app.post("/code/:id/workspace", async (req, reply) => {
      const agentId = me(req);
      const { id } = Uuid.parse(req.params);
      if (!workspaces) return reply.code(503).send({ error: "engineering_not_configured" });
      const ok = await allow(agentId, id, "repo.read", { taskId: id, op: "workspace" }, { write: true });
      if (!ok.ok) return refuse(reply, ok.reason);
      let ws = ok.ws;
      if (!ws || !workspaces.exists(id)) {
        await progress(agentId, id, "Setting up the workspace and sandbox (the first time can take a few minutes)");
        const info = await workspaces.create(id, ok.task.title);
        await db.query(
          `INSERT INTO task_workspaces (task_id, repo, branch, base_sha, created_by) VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (task_id) DO UPDATE SET branch = EXCLUDED.branch, base_sha = EXCLUDED.base_sha`,
          [id, "town", info.branch, info.baseSha, agentId],
        );
        ws = { task_id: id, branch: info.branch, base_sha: info.baseSha, pushed_sha: null, push_url: null, pushed_at: null };
        const prep = sandbox.enabled ? await sandbox.prepare(info.dir) : null;
        await audit(agentId, id, "code.workspace", { branch: info.branch, baseSha: info.baseSha, sandbox: prep ? (prep.exitCode === 0 ? "ready" : "failed") : "off" }, prep && prep.exitCode !== 0 ? "failed" : "succeeded");
        if (prep && prep.exitCode !== 0) return reply.code(502).send({ error: "sandbox_prepare_failed", detail: prep.output.slice(-2000) });
      }
      return { branch: ws.branch, baseSha: ws.base_sha, files: await workspaces.files(id), checks: CHECK_NAMES, sandbox: sandbox.enabled };
    });

    app.post("/code/:id/progress", async (req, reply) => {
      const agentId = me(req);
      const { id } = Uuid.parse(req.params);
      const b = ProgressBody.parse(req.body);
      const on = await taskFor(db, agentId, id);
      if (!on || on.reviewing) return refuse(reply, "task_not_found_or_not_yours");
      await progress(agentId, id, b.step);
      return { ok: true };
    });

    app.get("/code/:id/files", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const ok = await allow(me(req), id, "repo.read", { taskId: id, op: "files" });
      if (!ok.ok) return refuse(reply, ok.reason);
      if (!ok.ws || !workspaces) return reply.code(404).send({ error: "no_workspace" });
      return workspaces.files(id);
    });

    app.post("/code/:id/read", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const b = ReadBody.parse(req.body);
      const ok = await allow(me(req), id, "repo.read", { taskId: id, op: "read" });
      if (!ok.ok) return refuse(reply, ok.reason);
      if (!ok.ws || !workspaces) return reply.code(404).send({ error: "no_workspace" });
      return { path: b.path, content: await workspaces.read(id, b.path) };
    });

    app.post("/code/:id/write", async (req, reply) => {
      const agentId = me(req);
      const { id } = Uuid.parse(req.params);
      const b = WriteBody.parse(req.body);
      const ok = await allow(agentId, id, "repo.branch.push", { taskId: id, path: b.path }, { write: true });
      if (!ok.ok) return refuse(reply, ok.reason);
      if (!ok.ws || !workspaces) return reply.code(404).send({ error: "no_workspace" });
      if (ok.ws.pushed_sha) return reply.code(409).send({ error: "already_pushed" });
      await workspaces.write(id, b.path, b.content);
      await audit(agentId, id, "code.write", { path: b.path, deleted: b.content === null, bytes: b.content?.length ?? 0, protected: isProtected(b.path) });
      return { ok: true };
    });

    app.get("/code/:id/diff", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const ok = await allow(me(req), id, "repo.read", { taskId: id, op: "diff" });
      if (!ok.ok) return refuse(reply, ok.reason);
      if (!ok.ws || !workspaces) return reply.code(404).send({ error: "no_workspace" });
      const d = await workspaces.diff(id, ok.ws.base_sha);
      const runs = await runsFor(db, id, d.hash);
      const scan = await scanChanges(workspaces.dirFor(id), d.patch, semgrep, osv);
      // What the Engineer should fix before handing in (secrets, blocking Semgrep findings, Biome errors).
      return { ...d, protected: d.files.filter(isProtected), secrets: scan.secrets, findings: fixList(scan), runs };
    });

    // Run one named check in the sandbox on the current state of the changes.
    app.post("/code/:id/check", async (req, reply) => {
      const agentId = me(req);
      const { id } = Uuid.parse(req.params);
      const b = CheckBody.parse(req.body);
      const ok = await allow(agentId, id, "sandbox.exec", { taskId: id, check: b.check }, { write: true });
      if (!ok.ok) return refuse(reply, ok.reason);
      if (!ok.ws || !workspaces) return reply.code(404).send({ error: "no_workspace" });
      if (!sandbox.enabled) return reply.code(503).send({ error: "sandbox_off" });
      const d = await workspaces.diff(id, ok.ws.base_sha);
      await progress(agentId, id, `Running the ${b.check} check in the sandbox`);
      const r = await sandbox.check(workspaces.dirFor(id), b.check);
      await db.query(
        "INSERT INTO task_code_runs (task_id, agent_id, check_name, diff_hash, exit_code, timed_out, output_tail, runtime_ms) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
        [id, agentId, b.check, d.hash, r.exitCode, r.timedOut, r.output, r.runtimeMs],
      );
      await audit(agentId, id, "code.check", { check: b.check, exitCode: r.exitCode, timedOut: r.timedOut, runtimeMs: r.runtimeMs, diffHash: d.hash.slice(0, 12) }, r.exitCode === 0 ? "succeeded" : "failed");
      return { check: b.check, ...r, diffHash: d.hash };
    });

    // Hand in: the report is the Engineer's summary plus what the Town itself measured (diff, checks, protected files).
    app.post("/code/:id/submit", async (req, reply) => {
      const agentId = me(req);
      const { id } = Uuid.parse(req.params);
      const b = SubmitBody.parse(req.body);
      const ok = await allow(agentId, id, "doc.draft", { taskId: id, op: "submit" }, { write: true });
      if (!ok.ok) return refuse(reply, ok.reason);
      if (!ok.ws || !workspaces) return reply.code(404).send({ error: "no_workspace" });
      const d = await workspaces.diff(id, ok.ws.base_sha);
      const runs = await runsFor(db, id, d.hash);
      await progress(agentId, id, "The Town is scanning the changes (secrets, Semgrep, Biome)");
      const scan = await scanChanges(workspaces.dirFor(id), d.patch, semgrep, osv);
      const secrets = scan.secrets;
      const checks = codeChecks(d.files, d.hash, runs, scan);
      const shown = maskPatch(d.patch, secrets);
      const patch = shown.length > PATCH_CHARS ? `${shown.slice(0, PATCH_CHARS)}\n[…patch truncated; ${shown.length} characters in total]` : shown;
      const body = [
        b.summaryMd.trim(),
        "",
        "## Changes",
        `Branch \`${ok.ws.branch}\`, from \`${ok.ws.base_sha.slice(0, 7)}\`.`,
        "",
        "```",
        d.stat || "(no changes)",
        "```",
        ...(checks.protected.length ? ["", `**Protected files changed** (the Town's own controls): ${checks.protected.map((f) => `\`${f}\``).join(", ")}`] : []),
        "",
        "## Checks (run by the Town, on exactly these changes)",
        ...(runs.length ? runs.map((r) => `- ${r.check_name}: ${r.exit_code === 0 ? "passed" : r.timed_out ? "timed out" : `failed (exit ${r.exit_code})`}`) : ["- none run"]),
        ...scanReportLines(scan),
        "",
        "## Patch",
        "```diff",
        patch.replace(/```/g, "ˋˋˋ"),
        "```",
      ].join("\n");
      const row = await withTransaction(db, async (tx) => {
        const v = await tx.query<{ n: number }>("SELECT COALESCE(max(version), 0) + 1 AS n FROM task_reports WHERE task_id = $1", [id]);
        const r = await tx.query(
          "INSERT INTO task_reports (task_id, version, author_id, body_md, checks) VALUES ($1, $2, $3, $4, $5) RETURNING id, version, checks",
          [id, v.rows[0]!.n, agentId, body, JSON.stringify(checks)],
        );
        await recordAudit(tx, { actorType: "agent", actorId: agentId, action: "report.submit", targetType: "task", targetId: id, args: { version: v.rows[0]!.n, kind: "code", files: d.files.length, checksOk: checks.ok, protected: checks.protected.length, secrets: secrets.length, semgrep: scan.semgrep.length, lint: scan.lint.length }, outcome: "succeeded" });
        return r.rows[0];
      });
      return reply.code(201).send(row);
    });
  };
}

export function ownerCodeRoutes({ db, workspaces }: AppDeps): FastifyPluginAsync {
  return async (app) => {
    app.addHook("preHandler", requireOwner(db));
    const owner = (req: { principal: { id: string } | null }) => req.principal!.id;

    app.get("/tasks/:id/code", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      const ws = await db.query<WsRow>("SELECT task_id, branch, base_sha, pushed_sha, push_url, pushed_at FROM task_workspaces WHERE task_id = $1", [id]);
      if (!ws.rowCount) return reply.code(404).send({ error: "no_workspace" });
      const runs = await db.query("SELECT check_name, exit_code, timed_out, runtime_ms, diff_hash, created_at FROM task_code_runs WHERE task_id = $1 ORDER BY created_at DESC LIMIT 30", [id]);
      return { workspace: ws.rows[0], runs: runs.rows };
    });

    // Push the approved branch to GitHub. Only the exact changes the Auditor reviewed, and never to the default branch.
    app.post("/tasks/:id/code/push", async (req, reply) => {
      const { id } = Uuid.parse(req.params);
      if (!workspaces) return reply.code(503).send({ error: "engineering_not_configured" });
      const t = await db.query<TaskRow & { status: string; reviewer_outcome: { verdict?: string } | null }>("SELECT * FROM tasks WHERE id = $1", [id]);
      const task = t.rows[0];
      if (!task) return reply.code(404).send({ error: "task_not_found" });
      if (!["approved", "completed"].includes(task.status) || task.reviewer_outcome?.verdict !== "accepted") return reply.code(409).send({ error: "needs_accepted_review" });
      const ws = (await db.query<WsRow>("SELECT * FROM task_workspaces WHERE task_id = $1", [id])).rows[0];
      if (!ws) return reply.code(404).send({ error: "no_workspace" });
      if (ws.pushed_sha) return { branch: ws.branch, sha: ws.pushed_sha, url: ws.push_url, already: true };
      const rep = await db.query<{ checks: { kind?: string; diffHash?: string; semgrep?: Array<{ file: string; line: number; rule: string; severity: string }>; deps?: Array<{ name: string; version: string; id: string; severity: string }> } }>("SELECT checks FROM task_reports WHERE task_id = $1 ORDER BY version DESC LIMIT 1", [id]);
      const d = await workspaces.diff(id, ws.base_sha);
      if (rep.rows[0]?.checks.kind !== "code" || rep.rows[0].checks.diffHash !== d.hash) {
        await recordAudit(db, { actorType: "owner", actorId: owner(req), action: "repo.branch.push", targetType: "task", targetId: id, args: { reason: "changed_since_review" }, outcome: "refused" });
        return reply.code(409).send({ error: "changed_since_review" });
      }
      // Never push code the Town's own scan blocked, whatever the review said.
      const c = rep.rows[0].checks;
      const blocked = [
        ...(c.semgrep ?? []).filter((f) => f.severity === "error").map((f) => `${f.file}:${f.line} (${f.rule})`),
        ...(c.deps ?? []).filter((d) => d.severity === "critical" || d.severity === "high").map((d) => `${d.name}@${d.version} (${d.id})`),
      ];
      if (blocked.length) {
        await recordAudit(db, { actorType: "owner", actorId: owner(req), action: "repo.branch.push", targetType: "task", targetId: id, args: { reason: "blocked_by_code_scan", at: blocked }, outcome: "refused" });
        return reply.code(409).send({ error: "blocked_by_code_scan", at: blocked });
      }
      // Never push a secret, whatever the review said.
      const secrets = await scanPatch(d.patch);
      if (secrets.length) {
        await recordAudit(db, { actorType: "owner", actorId: owner(req), action: "repo.branch.push", targetType: "task", targetId: id, args: { reason: "secret_in_changes", at: secrets.map(where) }, outcome: "refused" });
        return reply.code(409).send({ error: "secret_in_changes", at: secrets.map(where) });
      }
      try {
        const out = await workspaces.commitAndPush(id, ws.branch, `${task.title}\n\nWritten by the Rowjow City Engineer for task ${id}; reviewed by the Auditor and approved by the owner.`);
        await db.query("UPDATE task_workspaces SET pushed_sha = $2, push_url = $3, pushed_at = now() WHERE task_id = $1", [id, out.sha, out.url]);
        await recordAudit(db, { actorType: "owner", actorId: owner(req), action: "repo.branch.push", targetType: "task", targetId: id, args: { branch: ws.branch, sha: out.sha }, outcome: "succeeded" });
        return { branch: ws.branch, ...out };
      } catch (e) {
        await recordAudit(db, { actorType: "owner", actorId: owner(req), action: "repo.branch.push", targetType: "task", targetId: id, args: { branch: ws.branch, error: (e as Error).message.slice(0, 300) }, outcome: "failed" });
        return reply.code(502).send({ error: "push_failed", detail: (e as Error).message.slice(0, 500) });
      }
    });
  };
}

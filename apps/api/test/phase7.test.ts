import type { SemgrepRunner } from "../src/engineering/scan.js";
import type { AddressInfo } from "node:net";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ModelClient } from "../src/gateway/model.js";
import type { CheckName, CheckResult, Sandbox } from "../src/engineering/sandbox.js";
import { Workspaces, safeRelPath } from "../src/engineering/workspace.js";
import { setupResearchDepartment } from "../src/setup-research.js";
import { townClient } from "../../worker/src/town.js";
import { workPass } from "../../worker/src/work.js";
import { login, setup, type TestCtx } from "./helpers.js";

/**
 * Phase 7, Software and Engineering. Build plan: "Each passes its own
 * permission tests; no live trading path exists." A real git repository and
 * real workspaces; the sandbox and the model are scripted (the Docker sandbox
 * itself is checked by hand, see OPERATIONS).
 */
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

let review: "accepted" | "rejected" = "accepted";
/** When set, the Engineer's test file carries a (fake) GitHub token. */
let leak = false;
/** When set, the Engineer's change calls eval and leaves a debugger statement. */
let risky = false;
const FAKE_TOKEN = `ghp_${"a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"}`;
const model: ModelClient = {
  enabled: true,
  model: "claude-opus-5-5",
  complete: async (r) => {
    let text: string;
    if (r.system.includes("Plan the smallest change")) text = JSON.stringify({ approach: "Add a greet function and a test.", read: ["src/greet.ts", ".env", "../outside.txt"] });
    else if (r.system.includes("Write the code change")) {
      const fixing = r.messages[0]!.content.includes("fails these checks");
      text = JSON.stringify({
        summary: "# Greet by name\n\nAdds a name to the greeting.",
        changes: [
          { path: "src/greet.ts", action: "write", content: fixing ? "export const greet = (n: string) => `hi ${n}`; // typed\n" : "export const greet = (n) => `hi ${n}`;\n" },
          { path: "test/greet.test.ts", action: "write", content: leak ? `// test\nconst token = "${FAKE_TOKEN}";\n` : risky ? "// test\nexport function run(code: string) {\n  debugger;\n  return eval(code);\n}\n" : "// test\n" },
        ],
      });
    } else if (r.system.includes("code change written by the company's Engineer")) {
      text = JSON.stringify({ verdict: review, notes: review === "accepted" ? "Small and correct." : "Unsafe.", issues: [] });
    } else throw new Error(`unexpected prompt: ${r.system.slice(0, 50)}`);
    return { id: `msg_${Math.random().toString(36).slice(2)}`, model: "claude-opus-5-5", text, stopReason: "end_turn", usage: { input_tokens: 2000, output_tokens: 400 } };
  },
};

/** Stands in for the Semgrep container: flags eval like the Town's eval-or-new-function rule. */
const semgrepRuns: string[][] = [];
const semgrep: SemgrepRunner = async (dir, files) => {
  semgrepRuns.push(files);
  const findings = files.flatMap((f) => readFileSync(path.join(dir, f), "utf8").split("\n").flatMap((l, i) => (l.includes("eval(") ? [{ file: f, line: i + 1, rule: "eval-or-new-function", severity: "error" as const, message: "eval and new Function run strings as code. Do not use them." }] : [])));
  return { findings };
};

/** Typecheck "fails" until the code is typed; records every run. */
const ran: string[] = [];
const sandbox: Sandbox = {
  enabled: true,
  prepare: async () => ({ exitCode: 0, timedOut: false, output: "prepared", runtimeMs: 1 }),
  check: async (dir: string, name: CheckName): Promise<CheckResult> => {
    ran.push(name);
    const src = readFileSync(path.join(dir, "src/greet.ts"), "utf8");
    const ok = name !== "typecheck" || src.includes("n: string");
    return { exitCode: ok ? 0 : 2, timedOut: false, output: ok ? "ok" : "src/greet.ts(1,23): error TS7006: Parameter 'n' implicitly has an 'any' type.", runtimeMs: 5 };
  },
};

let ctx: TestCtx;
let cookie: string;
let api: string;
let tmp: string;
let remote: string;
let staff: Awaited<ReturnType<typeof setupResearchDepartment>>;

beforeAll(async () => {
  // A "GitHub" bare repository, and the owner's checkout of it.
  tmp = mkdtempSync(path.join(tmpdir(), "rowjow-eng-"));
  remote = path.join(tmp, "github.git");
  const repo = path.join(tmp, "repo");
  git(tmp, "init", "--quiet", "--bare", "-b", "main", remote);
  git(tmp, "clone", "--quiet", remote, repo);
  git(repo, "config", "user.email", "t@example.invalid");
  git(repo, "config", "user.name", "t");
  execFileSync("mkdir", ["-p", path.join(repo, "src")]);
  writeFileSync(path.join(repo, "src/greet.ts"), "export const greet = () => 'hi';\n");
  writeFileSync(path.join(repo, ".env"), "SECRET=never-show-me\n");
  writeFileSync(path.join(repo, ".gitignore"), "node_modules\n");
  git(repo, "add", "src/greet.ts", ".gitignore");
  git(repo, "commit", "--quiet", "-m", "base");
  git(repo, "push", "--quiet", "origin", "main");
  const workspaces = new Workspaces(repo, path.join(tmp, "work"));

  ctx = await setup(`/tmp/rowjow-test-stop-p7-${process.pid}`, { model, sandbox, workspaces, semgrep });
  cookie = await login(ctx.app);
  await ctx.app.listen({ port: 0, host: "127.0.0.1" });
  api = `http://127.0.0.1:${(ctx.app.server.address() as AddressInfo).port}`;
  staff = await setupResearchDepartment(ctx.ownerDb);
});
afterAll(async () => {
  rmSync(ctx.config.STOP_FILE, { force: true });
  await ctx.close();
  rmSync(tmp, { recursive: true, force: true });
});
const owner = (method: "GET" | "POST", url: string, payload?: Record<string, unknown>) => ctx.app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
const engineer = () => townClient(api, staff.agents.engineer.token);
const researcher = () => townClient(api, staff.agents.researcher.token);
const auditor = () => townClient(api, staff.agents.auditor.token);
async function newTask(title: string, assignee = staff.agents.engineer.id) {
  const id = (await owner("POST", "/api/tasks", { title, departmentId: staff.engineeringId })).json().id as string;
  await owner("POST", `/api/tasks/${id}/transition`, { to: "ready" });
  await owner("POST", `/api/tasks/${id}/assign`, { assignees: [assignee] });
  return id;
}
const status = async (code: Promise<unknown>) => code.then(() => 200, (e: { status: number }) => e.status);

describe("Phase 7: Software and Engineering", () => {
  it("staffs the department with an Engineering Lead and two Engineers", async () => {
    const a = await ctx.ownerDb.query("SELECT display_name, role FROM agents WHERE department_id = $1 ORDER BY display_name", [staff.engineeringId]);
    expect(a.rows).toEqual([{ display_name: "Engineer", role: "specialist" }, { display_name: "Engineer 2", role: "specialist" }, { display_name: "Engineering Lead", role: "department_head" }]);
  });

  it("runs a task end to end: workspace, write, checks, fix, hand-in, review, owner push of a branch", async () => {
    const id = await newTask("Greet people by name");
    const r = await workPass(researcher(), auditor(), () => {}, { engineer: engineer() });
    expect(r.halted).toBeNull();
    // Typecheck failed once, was fixed, then passed; the patch was handed in and reviewed.
    expect(ran.slice(0, 2)).toEqual(["typecheck", "typecheck"]);
    let d = (await owner("GET", `/api/tasks/${id}`)).json();
    expect(d.task.status).toBe("approved");
    expect(d.report.checks).toMatchObject({ kind: "code", ok: true, files: ["src/greet.ts", "test/greet.test.ts"], protected: [] });
    expect(d.report.body_md).toMatch(/## Patch/);
    expect(d.report.body_md).toMatch(/\+export const greet = \(n: string\)/);
    expect(d.report.body_md).toMatch(/typecheck: passed/);
    expect(d.report.body_md).not.toMatch(/never-show-me/); // .env was asked for and refused
    expect(d.cost.modelCalls).toBe(4); // plan, write, fix, review

    // The owner's own checkout and main are untouched until the owner pushes.
    const ws = (await owner("GET", `/api/tasks/${id}/code`)).json().workspace;
    expect(ws.branch).toMatch(/^agent\/greet-people-by-name-/);
    expect(git(remote, "branch", "--list")).toBe("* main");

    const pushed = (await owner("POST", `/api/tasks/${id}/code/push`)).json();
    expect(pushed.branch).toBe(ws.branch);
    expect(git(remote, "branch", "--list", "agent/*")).toContain(ws.branch);
    expect(git(remote, "show", `${ws.branch}:src/greet.ts`)).toContain("n: string");
    expect(git(remote, "show", "main:src/greet.ts")).toBe("export const greet = () => 'hi';");
    d = (await owner("POST", `/api/tasks/${id}/code/push`)).json();
    expect(d.already).toBe(true);

    const acts = (await ctx.ownerDb.query("SELECT action, outcome FROM audit_events WHERE target_id = $1 AND action LIKE 'code.%' OR (target_id = $1 AND action = 'repo.branch.push') ORDER BY seq_no", [id])).rows.map((x) => x.action);
    expect(acts).toEqual(expect.arrayContaining(["code.workspace", "code.write", "code.check", "repo.branch.push"]));
    // Each step showed on the task while it ran; the note is cleared once the work moves on.
    const steps = (await ctx.ownerDb.query("SELECT args_summary->>'step' AS step FROM audit_events WHERE target_id = $1 AND action = 'task.progress' ORDER BY seq_no", [id])).rows.map((x) => x.step);
    expect(steps[0]).toMatch(/Setting up the workspace/);
    expect(steps).toEqual(expect.arrayContaining(["Planning the change", "Writing the code", "Running the typecheck check in the sandbox", "Fixing a failed check (attempt 1 of 2)", "Handing in for review"]));
    expect((await owner("GET", `/api/tasks/${id}`)).json().task.status_note ?? "").toBe("");
    expect((await ctx.ownerDb.query("SELECT * FROM audit_verify()")).rowCount).toBe(0);
  });

  describe("permission tests", () => {
    it("paths cannot leave the workspace or reach secrets", () => {
      for (const p of ["../outside.txt", "/etc/passwd", "C:/Windows/x", ".env", ".env.local", ".git/config", ".rowjow/agents.json", "a/../../b", "keys/id_rsa"]) {
        expect(() => safeRelPath(p), p).toThrow();
      }
      expect(safeRelPath("./src//a.ts")).toBe("src/a.ts");
    });

    it("an agent not on the task gets nothing; the engineer cannot read secrets", async () => {
      const id = await newTask("Second change");
      expect(await status(researcher().codeWorkspace(id))).toBe(404);
      await engineer().move(id, "in_progress");
      await engineer().codeWorkspace(id);
      expect(await status(engineer().readFile(id, ".env"))).toBe(400);
      expect(await status(engineer().writeFile(id, "../escape.ts", "x"))).toBe(400);
      expect(await status(researcher().readFile(id, "src/greet.ts"))).toBe(404);
      // The researcher has no repo or sandbox grants, even on a task it is assigned to.
      const rid = await newTask("Research but with code", staff.agents.researcher.id);
      expect(await status(researcher().codeWorkspace(rid))).toBe(403);
      // Nor can it move a task outside its own department.
      expect(await status(researcher().move(rid, "in_progress"))).toBe(403);
    });

    it("no changes once the work is handed in, and a push only of exactly what was reviewed", async () => {
      const id = await newTask("Third change");
      review = "accepted";
      await workPass(researcher(), auditor(), () => {}, { engineer: engineer() });
      expect((await owner("GET", `/api/tasks/${id}`)).json().task.status).toBe("approved");
      expect(await status(engineer().writeFile(id, "src/greet.ts", "sneaky"))).toBe(404);
      // Something changes the workspace behind the review's back: the push is refused.
      writeFileSync(path.join(tmp, "work", id, "src/greet.ts"), "tampered\n");
      const res = await owner("POST", `/api/tasks/${id}/code/push`);
      expect(res.statusCode).toBe(409);
      expect(res.json().error).toBe("changed_since_review");
    });

    it("a secret in the changes is flagged, hidden in the report, and can never be pushed", async () => {
      const id = await newTask("Fifth change");
      review = "accepted";
      leak = true;
      try {
        await workPass(researcher(), auditor(), () => {}, { engineer: engineer() });
      } finally {
        leak = false;
      }
      const d = (await owner("GET", `/api/tasks/${id}`)).json();
      expect(d.report.checks.ok).toBe(false);
      expect(d.report.checks.secrets).toEqual([{ file: "test/greet.test.ts", line: 2, rule: "github" }]);
      expect(d.report.checks.problems).toEqual(expect.arrayContaining([expect.stringMatching(/Possible secret added at test\/greet\.test\.ts:2 \(github\)/)]));
      expect(d.report.body_md).toMatch(/secret scan \(Secretlint, on the added lines\): \*\*1 possible secret\*\*/);
      expect(d.report.body_md).toContain("+[line hidden by the Town: possible secret]");
      expect(d.report.body_md).not.toContain(FAKE_TOKEN);
      // Even if it were accepted, the push is refused.
      await ctx.ownerDb.query(`UPDATE tasks SET status = 'approved', reviewer_outcome = '{"verdict":"accepted"}' WHERE id = $1`, [id]);
      const res = await owner("POST", `/api/tasks/${id}/code/push`);
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ error: "secret_in_changes", at: ["test/greet.test.ts:2 (github)"] });
      expect(git(remote, "branch", "--list", "agent/fifth-change*")).toBe("");
      // The Engineer was told about the secret and tried to fix it before handing in.
      const steps = (await ctx.ownerDb.query("SELECT args_summary->>'step' AS step FROM audit_events WHERE target_id = $1 AND action = 'task.progress'", [id])).rows.map((x) => x.step);
      expect(steps).toContain("Fixing a failed check (attempt 1 of 2)");
    });

    it("the Town's code scan: Semgrep blocks eval, Biome flags debugger, the Engineer is told, and the push is refused", async () => {
      const id = await newTask("Sixth change");
      review = "accepted";
      risky = true;
      try {
        await workPass(researcher(), auditor(), () => {}, { engineer: engineer() });
      } finally {
        risky = false;
      }
      expect(semgrepRuns.at(-1)).toEqual(expect.arrayContaining(["test/greet.test.ts"]));
      const d = (await owner("GET", `/api/tasks/${id}`)).json();
      expect(d.report.checks.ok).toBe(false);
      expect(d.report.checks.semgrep).toEqual([{ file: "test/greet.test.ts", line: 4, rule: "eval-or-new-function", severity: "error" }]);
      expect(d.report.checks.lint.errors).toBeGreaterThanOrEqual(1);
      expect(d.report.body_md).toMatch(/code scan \(Semgrep, the Town's rules\): \*\*1 blocking\*\*/);
      expect(d.report.body_md).toMatch(/test\/greet\.test\.ts:3 \(suspicious\/noDebugger\)/);
      const steps = (await ctx.ownerDb.query("SELECT args_summary->>'step' AS step FROM audit_events WHERE target_id = $1 AND action = 'task.progress'", [id])).rows.map((x) => x.step);
      expect(steps).toContain("Fixing a failed check (attempt 1 of 2)");
      await ctx.ownerDb.query(`UPDATE tasks SET status = 'approved', reviewer_outcome = '{"verdict":"accepted"}' WHERE id = $1`, [id]);
      const res = await owner("POST", `/api/tasks/${id}/code/push`);
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ error: "blocked_by_code_scan", at: ["test/greet.test.ts:4 (eval-or-new-function)"] });
    });

    it("a rejected change can never be pushed", async () => {
      const id = await newTask("Fourth change");
      review = "rejected";
      await workPass(researcher(), auditor(), () => {}, { engineer: engineer() });
      expect((await owner("GET", `/api/tasks/${id}`)).json().task.status).toBe("rejected");
      expect((await owner("POST", `/api/tasks/${id}/code/push`)).json().error).toBe("needs_accepted_review");
      review = "accepted";
    });

    it("the emergency stop halts the engineer before any check runs", async () => {
      const id = await newTask("Fifth change");
      const before = ran.length;
      writeFileSync(ctx.config.STOP_FILE, "stop");
      try {
        const r = await workPass(researcher(), auditor(), () => {}, { engineer: engineer() });
        expect(r.halted).toMatch(/emergency stop/);
      } finally {
        rmSync(ctx.config.STOP_FILE, { force: true });
      }
      expect(ran.length).toBe(before);
      expect((await owner("GET", `/api/tasks/${id}`)).json().task.status).not.toBe("blocked");
    });

    it("a task that needs approval gates waits for the owner instead of being parked", async () => {
      const id = (await owner("POST", "/api/tasks", { title: "Gated change", departmentId: staff.engineeringId, requiredGates: ["G4", "G7"] })).json().id as string;
      await owner("POST", `/api/tasks/${id}/transition`, { to: "ready" });
      await owner("POST", `/api/tasks/${id}/assign`, { assignees: [staff.agents.engineer.id] });
      const waited: string[] = [];
      await workPass(researcher(), auditor(), () => {}, { engineer: engineer(), onWait: (x) => waited.push(x) });
      expect(waited).toEqual([id]);
      expect((await owner("GET", `/api/tasks/${id}`)).json().task.status).toBe("assigned");
      let pending = (await owner("GET", "/api/approvals?status=pending")).json().filter((a: { task_id: string }) => a.task_id === id);
      // G4 doesn't hold up the start: the Engineer only changes its sandbox branch (joe, 20 Dec 2026). G7 still does.
      expect(pending.map((a: { gate: string }) => a.gate).sort()).toEqual(["G7"]);
      // Asking again files nothing new.
      await workPass(researcher(), auditor(), () => {}, { engineer: engineer(), onWait: () => {} });
      pending = (await owner("GET", "/api/approvals?status=pending")).json().filter((a: { task_id: string }) => a.task_id === id);
      expect(pending).toHaveLength(1);
      for (const a of pending) expect((await owner("POST", `/api/approvals/${a.id}/decide`, { decision: "approve" })).statusCode).toBe(200);
      await workPass(researcher(), auditor(), () => {}, { engineer: engineer() });
      expect((await owner("GET", `/api/tasks/${id}`)).json().task.status).toBe("approved");
    });

    it("an Engineer task marked only G4 starts without the owner's click; G4 elsewhere still asks", async () => {
      const id = (await owner("POST", "/api/tasks", { title: "Small sandboxed change", departmentId: staff.engineeringId, requiredGates: ["G4"] })).json().id as string;
      await owner("POST", `/api/tasks/${id}/transition`, { to: "ready" });
      await owner("POST", `/api/tasks/${id}/assign`, { assignees: [staff.agents.engineer.id] });
      const waited: string[] = [];
      await workPass(researcher(), auditor(), () => {}, { engineer: engineer(), onWait: (x) => waited.push(x) });
      expect(waited).toEqual([]);
      expect((await owner("GET", "/api/approvals?status=pending")).json().filter((a: { task_id: string }) => a.task_id === id)).toEqual([]);
      expect(["review", "approved"]).toContain((await owner("GET", `/api/tasks/${id}`)).json().task.status);
      const { ownerGatesAtStart } = await import("../src/start-gates.js");
      const research = (await ctx.ownerDb.query<{ id: string }>("SELECT id FROM departments WHERE name = 'Research and Strategy'")).rows[0]!.id;
      expect(await ownerGatesAtStart(ctx.ownerDb, research, ["G4"])).toEqual(["G4"]);
      expect(await ownerGatesAtStart(ctx.ownerDb, staff.engineeringId, ["G4", "G2"])).toEqual(["G2"]);
    });

    it("no capability, role or route lets an engineer trade", async () => {
      const g = await ctx.ownerDb.query("SELECT capability FROM permission_grants WHERE agent_id = $1 AND revoked_at IS NULL", [staff.agents.engineer.id]);
      const caps = g.rows.map((r) => r.capability as string);
      expect(caps.sort()).toEqual(["doc.draft", "model.invoke", "repo.branch.push", "repo.read", "sandbox.exec", "task.update"]);
      expect(caps.some((c) => /trade|broker|spend|merge|deploy|send|publish/.test(c))).toBe(false);
    });
  });
});

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

/**
 * An Engineer's workspace: a private clone of the repository on one branch,
 * kept outside the owner's own checkout. The Engineer can list, read and
 * write files here (through the Town API), never anything else on the PC.
 */

/** Files an agent may never read or write, wherever they are. */
const SECRET = [/^\.env(\..*)?$/i, /^\.rowjow(\/|$)/, /\.pem$/i, /\.key$/i, /^\.git(\/|$)/, /(^|\/)\.npmrc$/i, /id_(rsa|ed25519)/i];
/** Changes here weaken the Town's own controls: allowed, but shown to the Auditor and owner as protected. */
export const PROTECTED = [
  /^packages\/policy\//, /^apps\/api\/migrations\//, /^apps\/api\/src\/(auth|audit|facts|stop)\.ts$/,
  /^apps\/api\/src\/routes\/(gateway|townhall|tasks|owner|auth)\.ts$/, /^apps\/api\/src\/engineering\//,
  /^sandbox\//, /^\.github\//, /^package\.json$/, /^pnpm-(lock|workspace)\.yaml$/, /(^|\/)package\.json$/,
];
export const MAX_FILE_BYTES = 200_000;

export class WorkspaceError extends Error {
  constructor(readonly code: string, message?: string) {
    super(message ?? code);
  }
}

/** A repository-relative path, normalised with forward slashes; refuses escapes and secrets. */
export function safeRelPath(p: string): string {
  const norm = path.posix.normalize(p.replace(/\\/g, "/").replace(/^\.\/+/, ""));
  if (!norm || norm === "." || norm.startsWith("../") || norm === ".." || path.posix.isAbsolute(norm) || /^[a-z]:/i.test(norm) || norm.includes("\0")) {
    throw new WorkspaceError("bad_path", `Not a path inside the repository: ${p}`);
  }
  if (SECRET.some((r) => r.test(norm))) throw new WorkspaceError("path_not_allowed", `Agents may not touch ${norm}`);
  return norm;
}

export const isProtected = (rel: string) => PROTECTED.some((r) => r.test(rel));

async function git(cwd: string, args: string[], opts: { maxBuffer?: number; timeoutMs?: number } = {}): Promise<string> {
  const { stdout } = await run("git", args, { cwd, maxBuffer: opts.maxBuffer ?? 20 * 1024 * 1024, timeout: opts.timeoutMs ?? 120_000, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  return stdout;
}

export interface WorkspaceInfo { dir: string; branch: string; baseSha: string }

export class Workspaces {
  constructor(readonly repo: string, readonly root: string, readonly baseRef = "origin/main") {}

  dirFor(taskId: string): string {
    if (!/^[0-9a-f-]{36}$/.test(taskId)) throw new WorkspaceError("bad_task");
    return path.join(this.root, taskId);
  }

  /** Clone the repository at the base branch into a fresh workspace on a new agent branch. */
  async create(taskId: string, title: string): Promise<WorkspaceInfo> {
    const dir = this.dirFor(taskId);
    // Start from the latest published main when GitHub is reachable; otherwise from the last one fetched.
    if (this.baseRef.startsWith("origin/")) await git(this.repo, ["fetch", "--quiet", "origin", this.baseRef.slice(7)], { timeoutMs: 30_000 }).catch(() => "");
    const baseSha = (await git(this.repo, ["rev-parse", "--verify", `${this.baseRef}^{commit}`])).trim();
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "task";
    const branch = `agent/${slug}-${taskId.slice(0, 8)}`;
    await mkdir(this.root, { recursive: true });
    if (existsSync(dir)) await rm(dir, { recursive: true, force: true });
    await git(this.root, ["clone", "--quiet", "--config", "core.autocrlf=false", "--config", "core.eol=lf", "--no-checkout", "--no-hardlinks", this.repo, dir]);
    // A clone copies branches only; the base is a remote-tracking ref, so bring those too.
    await git(dir, ["fetch", "--quiet", this.repo, "+refs/remotes/origin/*:refs/remotes/upstream/*"]);
    await git(dir, ["checkout", "--quiet", "-b", branch, baseSha]);
    // Pushing (owner only) goes to the same place as the owner's own checkout.
    const url = (await git(this.repo, ["remote", "get-url", "origin"]).catch(() => "")).trim();
    await git(dir, ["remote", "remove", "origin"]);
    if (url) await git(dir, ["remote", "add", "github", url]);
    await git(dir, ["config", "user.name", "Rowjow City Engineer"]);
    await git(dir, ["config", "user.email", "engineer@rowjow.city.invalid"]);
    return { dir, branch, baseSha };
  }

  exists(taskId: string): boolean {
    return existsSync(path.join(this.dirFor(taskId), ".git"));
  }

  async files(taskId: string): Promise<string[]> {
    const dir = this.dirFor(taskId);
    const out = await git(dir, ["ls-files", "--cached", "--others", "--exclude-standard"]);
    return [...new Set(out.split("\n").map((s) => s.trim()).filter(Boolean))].filter((f) => {
      try { safeRelPath(f); return true; } catch { return false; }
    }).sort();
  }

  async read(taskId: string, rel: string): Promise<string> {
    const p = path.join(this.dirFor(taskId), safeRelPath(rel));
    const s = await stat(p).catch(() => null);
    if (!s?.isFile()) throw new WorkspaceError("not_found", `No such file: ${rel}`);
    if (s.size > MAX_FILE_BYTES) throw new WorkspaceError("too_large", `${rel} is larger than ${MAX_FILE_BYTES} bytes`);
    return readFile(p, "utf8");
  }

  /** Write or delete (content null) one file. */
  async write(taskId: string, rel: string, content: string | null): Promise<void> {
    const safe = safeRelPath(rel);
    const p = path.join(this.dirFor(taskId), safe);
    if (content === null) {
      await rm(p, { force: true });
      return;
    }
    if (Buffer.byteLength(content) > MAX_FILE_BYTES) throw new WorkspaceError("too_large");
    await mkdir(path.dirname(p), { recursive: true });
    await writeFile(p, content, "utf8");
  }

  /** The changes against the base commit, the files they touch, and a hash that names this exact state. */
  async diff(taskId: string, baseSha: string): Promise<{ patch: string; files: string[]; stat: string; hash: string }> {
    const dir = this.dirFor(taskId);
    await git(dir, ["add", "--all", "--intent-to-add"]);
    const patch = await git(dir, ["diff", "--no-color", "--no-ext-diff", baseSha]);
    const names = (await git(dir, ["diff", "--name-only", baseSha])).split("\n").map((s) => s.trim()).filter(Boolean);
    const st = await git(dir, ["diff", "--stat=100", baseSha]);
    return { patch, files: names, stat: st.trim(), hash: createHash("sha256").update(patch).digest("hex") };
  }

  /** Owner only: commit the approved changes and push the branch. Never touches the default branch. */
  async commitAndPush(taskId: string, branch: string, message: string): Promise<{ sha: string; url: string | null }> {
    const dir = this.dirFor(taskId);
    if (!/^agent\//.test(branch)) throw new WorkspaceError("bad_branch");
    await git(dir, ["add", "--all"]);
    const status = await git(dir, ["status", "--porcelain"]);
    if (status.trim()) await git(dir, ["commit", "--quiet", "-m", message]);
    const sha = (await git(dir, ["rev-parse", "HEAD"])).trim();
    const remote = (await git(dir, ["remote", "get-url", "github"]).catch(() => "")).trim();
    if (!remote) throw new WorkspaceError("no_remote", "The repository has no GitHub remote to push to.");
    await git(dir, ["push", "--quiet", "github", `HEAD:refs/heads/${branch}`]);
    const m = /github\.com[:/]([^/]+)\/([^/.]+?)(\.git)?$/.exec(remote);
    return { sha, url: m ? `https://github.com/${m[1]}/${m[2]}/compare/${encodeURIComponent(branch).replace(/%2F/g, "/")}?expand=1` : null };
  }
}

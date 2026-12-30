import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { availableParallelism } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Runs an Engineer's checks in a throwaway Docker container.
 *
 * Two steps, so the agent's code never runs with a network:
 *  1. prepare (once per workspace, before the agent has changed anything):
 *     downloads the packages named in the base lockfile into a shared store
 *     volume. Only the lockfile and workspace manifest are visible to it.
 *  2. check (every run): no network, all capabilities dropped, memory and
 *     process limits. The workspace is mounted read-only and copied inside;
 *     packages install offline from the store, then one named check runs.
 *
 * The workspace on disk never gets node_modules, and nothing in the container
 * can write back to it.
 */

/** The only commands an agent can run. Each is a fixed argv, never a shell string from the agent. */
export const CHECKS = {
  typecheck: "pnpm -r --if-present run typecheck",
  "test:policy": "pnpm --filter @rowjow/policy exec vitest run",
  "test:worker": "pnpm --filter @rowjow/worker exec vitest run",
  "test:web": "pnpm --filter @rowjow/web exec vitest run",
  "test:trading-lab": "pnpm --filter @rowjow/trading-lab exec vitest run",
  /** Opens the built console in a real browser (Playwright image) and checks for errors and accessibility problems. */
  "web:pages": "pnpm --filter @rowjow/web run build && node /town/check-pages.mjs apps/web",
} as const;
export type CheckName = keyof typeof CHECKS;
export const CHECK_NAMES = Object.keys(CHECKS) as CheckName[];

export interface CheckResult { exitCode: number; timedOut: boolean; output: string; runtimeMs: number }

export interface Sandbox {
  readonly enabled: boolean;
  prepare(dir: string): Promise<CheckResult>;
  check(dir: string, name: CheckName): Promise<CheckResult>;
}

/** The Town's own page-check script and its baseline, mounted read-only: an Engineer's change cannot edit them. */
export const TOWN_PAGES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../sandbox/pages");

const OUTPUT_TAIL = 12_000;
const tail = (s: string) => (s.length > OUTPUT_TAIL ? `[…]\n${s.slice(-OUTPUT_TAIL)}` : s);

/** Runs one throwaway container, honouring the emergency stop file and a time limit. */
export function runDocker(args: string[], name: string, stopFile: string, timeoutMs: number, opts: { stdoutOnly?: boolean } = {}): Promise<CheckResult> {
  const started = Date.now();
  return new Promise((resolve) => {
    if (existsSync(stopFile)) {
      resolve({ exitCode: 75, timedOut: false, output: "Emergency stop is on; the sandbox did not start.", runtimeMs: 0 });
      return;
    }
    const p = spawn("docker", ["run", "--rm", "--name", name, ...args], { windowsHide: true });
    let out = "";
    const add = (b: Buffer) => { out = tail(out + b.toString("utf8")); };
    if (opts.stdoutOnly) {
      // Machine-readable output (JSON): kept whole up to 4 MB, never cut from the front.
      p.stdout.on("data", (b: Buffer) => { if (out.length < 4_000_000) out += b.toString("utf8"); });
      p.stderr.resume();
    } else {
      p.stdout.on("data", add);
      p.stderr.on("data", add);
    }
    let timedOut = false;
    const kill = () => spawn("docker", ["kill", name], { windowsHide: true }).on("error", () => {});
    const timer = setTimeout(() => { timedOut = true; kill(); }, timeoutMs);
    // The out-of-band stop file halts a running check within about a second.
    const watch = setInterval(() => { if (existsSync(stopFile)) { out += "\nEmergency stop: sandbox stopped."; kill(); } }, 1000);
    p.on("error", (e) => { out += `\n${e.message}`; });
    p.on("close", (code) => {
      clearTimeout(timer);
      clearInterval(watch);
      resolve({ exitCode: code ?? 1, timedOut, output: opts.stdoutOnly ? out : tail(out), runtimeMs: Date.now() - started });
    });
  });
}

/** Lets this many jobs run at once; the others start in the order they came. */
export function atMost(max: number): <T>(job: () => Promise<T>) => Promise<T> {
  let running = 0;
  const waiting: Array<() => void> = [];
  return async (job) => {
    if (running >= max) await new Promise<void>((go) => waiting.push(go));
    else running++;
    try {
      return await job();
    } finally {
      const next = waiting.shift();
      if (next) next(); // it takes over this place
      else running--;
    }
  };
}

/** Three checks at once, each with up to a quarter of the processor and 2 GB: a quarter stays free for everything else. */
const CHECKS_AT_ONCE = 3;
const CHECK_CPUS = String(Math.max(1, Math.floor(availableParallelism() / 4)));

/** Two Engineers can run a check at the same moment. */
const containerName = (what: string) => `rowjow-${what}-${randomUUID()}`;

export class DockerSandbox implements Sandbox {
  readonly enabled = true;
  private readonly turn = atMost(CHECKS_AT_ONCE);
  constructor(
    private readonly image: string,
    private readonly stopFile: string,
    /** Only for the prepare step (package download): e.g. a proxy and its CA on a locked-down build machine. */
    private readonly prepareNet: { network?: string; env?: Record<string, string>; caFile?: string } = {},
    private readonly store = "rowjow-pnpm-store",
    private readonly timeoutMs = 10 * 60_000,
    /** Playwright's image (Chromium inside) for the "web:pages" check; empty turns that check off. */
    private readonly pagesImage = "",
  ) {}

  private docker(args: string[], name: string): Promise<CheckResult> {
    return runDocker(args, name, this.stopFile, this.timeoutMs);
  }

  private base(network: boolean, user = "node"): string[] {
    const n = this.prepareNet;
    return [
      ...(network
        ? [
          ...(n.network ? ["--network", n.network] : []),
          ...Object.entries(n.env ?? {}).flatMap(([k, v]) => ["-e", `${k}=${v}`]),
          ...(n.caFile ? ["-v", `${n.caFile}:/etc/rowjow-ca.crt:ro`, "-e", "NODE_EXTRA_CA_CERTS=/etc/rowjow-ca.crt"] : []),
        ]
        : ["--network", "none"]),
      "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
      "--memory", "2g", "--cpus", CHECK_CPUS, "--pids-limit", "512", "--read-only",
      "--tmpfs", "/tmp:rw,exec,size=256m,uid=1000,gid=1000", "--tmpfs", "/work:rw,exec,size=1500m,uid=1000,gid=1000",
      "-e", "COREPACK_HOME=/store/corepack", "-e", "npm_config_store_dir=/store/pnpm", "-e", "HOME=/tmp", "-e", "CI=1", "-e", "NO_COLOR=1", "-e", "FORCE_COLOR=0",
      "-v", `${this.store}:/store`,
      "--user", user,
    ];
  }

  async prepare(dir: string): Promise<CheckResult> {
    // The store volume starts owned by root; hand it to the unprivileged node user once.
    const own = await this.docker([
      "--network", "none", "--cap-drop", "ALL", "--cap-add", "CHOWN", "--security-opt", "no-new-privileges",
      "-v", `${this.store}:/store`, this.image, "sh", "-c", "mkdir -p /store/pnpm /store/corepack /store/prepared && if [ \"$(stat -c %U /store/pnpm)\" != node ]; then chown -R node:node /store; fi && chown node:node /store /store/pnpm /store/corepack /store/prepared",
    ], containerName("own"));
    if (own.exitCode !== 0) return own;
    // Only the manifests are copied in: no code from the workspace runs while the network is on.
    const script = [
      "set -e",
      "cd /work",
      // Skip the download when this exact lockfile was already fetched into the store.
      "key=$(sha256sum /src/pnpm-lock.yaml /src/package.json | sha256sum | cut -c1-32)",
      "if [ -f /store/prepared/$key ]; then echo already prepared; exit 0; fi",
      "cp /src/package.json /src/pnpm-lock.yaml /src/pnpm-workspace.yaml .",
      "corepack install",
      "corepack pnpm fetch --frozen-lockfile --reporter=silent",
      "touch /store/prepared/$key",
      "echo prepared",
    ].join(" && ");
    return this.docker([...this.base(true), "-v", `${dir}:/src:ro`, "-w", "/work", this.image, "sh", "-c", script], containerName("prep"));
  }

  check(dir: string, name: CheckName): Promise<CheckResult> {
    return this.turn(() => (name === "web:pages" ? this.pages(dir) : this.suite(dir, name)));
  }

  private suite(dir: string, name: CheckName): Promise<CheckResult> {
    const script = [
      "set -e",
      "cp -R /src/. /work/",
      "cd /work",
      "rm -rf .git node_modules",
      "export COREPACK_ENABLE_NETWORK=0",
      "corepack pnpm install --offline --frozen-lockfile --ignore-scripts --reporter=silent",
      // Shared packages are imported from their build output.
      "corepack pnpm --filter @rowjow/policy --filter @rowjow/trading-lab run build >/dev/null",
      `corepack ${CHECKS[name]}`,
    ].join(" && ");
    return this.docker([...this.base(false), "-v", `${dir}:/src:ro`, "-w", "/work", this.image, "sh", "-c", script], containerName("check"));
  }

  /**
   * Same rules as the other checks (no network, read-only, limits), in
   * Playwright's image. That image has no corepack, so pnpm runs from the copy
   * the prepare step put in the store. uid 1000 owns the store in both images.
   */
  private async pages(dir: string): Promise<CheckResult> {
    if (!this.pagesImage) return { exitCode: 1, timedOut: false, output: "The page check is off (SANDBOX_PAGES_IMAGE is empty).", runtimeMs: 0 };
    if (!existsSync(path.join(TOWN_PAGES, "check-pages.mjs"))) return { exitCode: 1, timedOut: false, output: "The Town's page check script is missing.", runtimeMs: 0 };
    const script = [
      "set -e",
      "cp -R /src/. /work/",
      "cd /work",
      "rm -rf .git node_modules",
      "PNPM=$(ls /store/corepack/v1/pnpm/*/bin/pnpm.cjs | tail -n 1)",
      "node \"$PNPM\" install --offline --frozen-lockfile --ignore-scripts --reporter=silent",
      "node \"$PNPM\" --filter @rowjow/policy --filter @rowjow/trading-lab run build >/dev/null",
      "node \"$PNPM\" --filter @rowjow/web run build >/dev/null",
      "node /town/check-pages.mjs apps/web",
    ].join(" && ");
    return this.docker([
      ...this.base(false, "1000:1000"), "--shm-size", "256m", "-v", `${dir}:/src:ro`, "-v", `${TOWN_PAGES}:/town:ro`, "-w", "/work",
      this.pagesImage, "sh", "-c", script,
    ], containerName("pages"));
  }
}

export const disabledSandbox: Sandbox = {
  enabled: false,
  prepare: async () => ({ exitCode: 1, timedOut: false, output: "No sandbox configured.", runtimeMs: 0 }),
  check: async () => ({ exitCode: 1, timedOut: false, output: "No sandbox configured.", runtimeMs: 0 }),
};

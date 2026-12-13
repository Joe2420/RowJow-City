import { spawn } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import path from "node:path";

/**
 * Runs a Postgres client tool. By default it runs inside the Docker "db"
 * service, so joe's PC needs no local Postgres install. Set PG_BIN_DIR to use
 * local binaries instead (CI and the cloud test environment do this).
 */
export function pgTool(
  tool: "pg_dump" | "pg_restore" | "createdb" | "dropdb",
  args: string[],
  dbUrl: string,
  io: { stdinFile?: string; stdoutFile?: string } = {},
): Promise<void> {
  const url = new URL(dbUrl);
  const conn = ["-h", url.hostname, "-p", url.port || "5432", "-U", decodeURIComponent(url.username)];
  const local = process.env.PG_BIN_DIR;
  const [cmd, fullArgs] = local
    ? [path.join(local, tool), [...conn, ...args]]
    : ["docker", ["compose", "exec", "-T", "db", tool, "-U", decodeURIComponent(url.username), ...args]];
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, fullArgs, {
      env: { ...process.env, PGPASSWORD: decodeURIComponent(url.password) },
      stdio: [io.stdinFile ? "pipe" : "ignore", io.stdoutFile ? "pipe" : "inherit", "inherit"],
    });
    if (io.stdinFile) createReadStream(io.stdinFile).pipe(child.stdin!);
    if (io.stdoutFile) child.stdout!.pipe(createWriteStream(io.stdoutFile));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`${tool} exited with code ${code}`))));
  });
}

export function withDatabase(dbUrl: string, name: string): string {
  const url = new URL(dbUrl);
  url.pathname = `/${name}`;
  return url.toString();
}

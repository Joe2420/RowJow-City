import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { addedLines } from "./secrets.js";

/**
 * Biome (MIT / Apache-2.0) lint of the Engineer's changes, run by the Town.
 *
 * Only problems on lines the change adds are reported, so old code never blocks new work.
 * The Town's own rules file is used (recommended rules, formatter off): a biome.json the
 * agent writes into its workspace is ignored. Biome only reads the files; it runs no code.
 */
export interface LintFinding { file: string; line: number; rule: string; severity: "error" | "warning"; message: string }

const require = createRequire(import.meta.url);
const CONFIG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../biome-town.json");
const LINTED = /\.(?:[cm]?[jt]sx?|json|jsonc|css|graphql)$/i;
const MAX_FINDINGS = 40;

function biomeBin(): string | null {
  try {
    return require.resolve("@biomejs/biome/bin/biome");
  } catch {
    return null;
  }
}

/** Runs Biome on the changed files in dir; resolves to the diagnostics on added lines. */
export async function lintPatch(dir: string, patch: string, timeoutMs = 60_000): Promise<LintFinding[]> {
  const bin = biomeBin();
  const added = addedLines(patch);
  const files = [...added.keys()].filter((f) => LINTED.test(f) && !f.split("/").includes("..") && existsSync(path.join(dir, f)));
  if (!bin || !files.length) return [];
  const out = await new Promise<string>((resolve) => {
    const p = spawn(process.execPath, [bin, "lint", `--config-path=${CONFIG}`, "--reporter=json", "--diagnostic-level=warn", "--max-diagnostics=200", "--", ...files], { cwd: dir, windowsHide: true });
    let s = "";
    p.stdout.on("data", (b: Buffer) => { if (s.length < 2_000_000) s += b.toString("utf8"); });
    p.stderr.resume();
    const timer = setTimeout(() => p.kill(), timeoutMs);
    p.on("error", () => resolve(""));
    p.on("close", () => { clearTimeout(timer); resolve(s); });
  });
  let report: { diagnostics?: Array<{ severity: string; message: string; category?: string; location?: { path?: string; start?: { line?: number } } }> };
  try {
    report = JSON.parse(out.slice(out.indexOf("{")));
  } catch {
    return [];
  }
  const findings: LintFinding[] = [];
  for (const d of report.diagnostics ?? []) {
    const file = (d.location?.path ?? "").replace(/\\/g, "/").replace(/^\.\//, "");
    const line = d.location?.start?.line ?? 0;
    if (!added.get(file)?.some((l) => l.n === line)) continue;
    if (d.severity !== "error" && d.severity !== "warning") continue;
    findings.push({ file, line, rule: (d.category ?? "lint").replace(/^lint\//, ""), severity: d.severity, message: d.message.slice(0, 200) });
    if (findings.length >= MAX_FINDINGS) break;
  }
  return findings;
}

import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { addedPackages, noOsv, type DepFinding, type OsvLookup } from "./deps.js";
import { lintPatch, type LintFinding } from "./lint.js";
import { runDocker } from "./sandbox.js";
import { addedLines, scanPatch, type SecretFinding } from "./secrets.js";

/**
 * The Town's own review of an Engineer's changes, before any model reads them. All free:
 *  - Secretlint: secrets (blocks).
 *  - Semgrep CE with the Town's own rules (sandbox/semgrep/town-rules.yml), in a container
 *    with no network: "error" findings block like a failed check, "warning" ones are listed.
 *  - Biome: lint (listed; errors go back to the Engineer to fix).
 *  - OSV.dev: known vulnerabilities in packages the change adds to the lockfile
 *    (critical and high block).
 * Only lines the change adds count, so old code never blocks new work.
 */
export interface SemgrepFinding { file: string; line: number; rule: string; severity: "error" | "warning"; message: string }
export interface CodeScan { secrets: SecretFinding[]; semgrep: SemgrepFinding[]; lint: LintFinding[]; deps: DepFinding[]; notes: string[] }
export type SemgrepRunner = (dir: string, files: string[]) => Promise<{ findings: SemgrepFinding[]; note?: string }>;

const here = path.dirname(fileURLToPath(import.meta.url));
/** From src/engineering or dist/engineering up to the repository root. */
export const TOWN_RULES = path.resolve(here, "../../../../sandbox/semgrep/town-rules.yml");
const SCANNED = /\.(?:[cm]?[jt]sx?)$/i;

/** Parses `semgrep --json` output into findings. */
export function parseSemgrep(json: string): SemgrepFinding[] {
  const start = json.indexOf("{");
  if (start < 0) throw new Error("no JSON from Semgrep");
  const out = JSON.parse(json.slice(start)) as { results?: Array<{ check_id: string; path: string; start: { line: number }; extra: { severity: string; message: string } }> };
  return (out.results ?? []).map((r) => ({
    file: r.path.replace(/\\/g, "/").replace(/^(\.\/|\/src\/)/, ""),
    line: r.start.line,
    rule: r.check_id.split(".").pop() ?? r.check_id,
    severity: r.extra.severity === "ERROR" ? "error" as const : "warning" as const,
    message: r.extra.message.slice(0, 300),
  }));
}

/** Semgrep CE in its official image (pinned by digest), read-only, no network, no metrics. */
export function dockerSemgrep(image: string, stopFile: string, rules = TOWN_RULES): SemgrepRunner {
  return async (dir, files) => {
    if (!existsSync(rules)) return { findings: [], note: "Semgrep rules file is missing; scan skipped." };
    const r = await runDocker([
      "--network", "none", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
      "--memory", "1g", "--pids-limit", "256", "--read-only", "--tmpfs", "/tmp:rw,size=256m",
      "-e", "HOME=/tmp", "-e", "SEMGREP_SEND_METRICS=off", "-e", "SEMGREP_ENABLE_VERSION_CHECK=0",
      "-v", `${dir}:/src:ro`, "-v", `${rules}:/rules/town-rules.yml:ro`, "-w", "/src",
      "--entrypoint", "semgrep", image,
      "scan", "--config", "/rules/town-rules.yml", "--json", "--metrics=off", "--disable-version-check", "--no-git-ignore", "--quiet", "--timeout", "30", "--", ...files,
    ], `rowjow-semgrep-${Date.now()}`, stopFile, 5 * 60_000, { stdoutOnly: true });
    try {
      return { findings: parseSemgrep(r.output) };
    } catch {
      return { findings: [], note: `Semgrep did not finish (exit ${r.exitCode}${r.timedOut ? ", timed out" : ""}); scan skipped.` };
    }
  };
}

export const noSemgrep: SemgrepRunner = async () => ({ findings: [], note: "Semgrep is off (no Docker sandbox)." });

export async function scanChanges(dir: string, patch: string, semgrep: SemgrepRunner, osv: OsvLookup = noOsv): Promise<CodeScan> {
  const added = addedLines(patch);
  const onAdded = (f: { file: string; line: number }) => added.get(f.file)?.some((l) => l.n === f.line) ?? false;
  const files = [...added.keys()].filter((f) => SCANNED.test(f) && !f.split("/").includes("..") && existsSync(path.join(dir, f)));
  const none: { findings: SemgrepFinding[]; note?: string } = { findings: [] };
  const pkgs = addedPackages(patch);
  const [secrets, lint, sg, dep] = await Promise.all([
    scanPatch(patch),
    lintPatch(dir, patch).catch(() => [] as LintFinding[]),
    files.length ? semgrep(dir, files).catch((e: Error) => ({ findings: [], note: `Semgrep failed: ${e.message.slice(0, 200)}` })) : Promise.resolve(none),
    pkgs.length ? osv(pkgs).catch((e: Error) => ({ findings: [] as DepFinding[], note: `OSV check failed: ${e.message.slice(0, 150)}` })) : Promise.resolve({ findings: [] as DepFinding[] } as { findings: DepFinding[]; note?: string }),
  ]);
  return {
    secrets,
    semgrep: sg.findings.filter(onAdded).slice(0, 40),
    lint,
    deps: dep.findings,
    notes: [sg.note, dep.note].filter((n): n is string => Boolean(n)),
  };
}

const at = (f: { file: string; line: number; rule: string }) => `${f.file}:${f.line} (${f.rule})`;

/** Problems that block the hand-in like a failed check. */
export function blockingProblems(s: CodeScan): string[] {
  return [
    ...s.secrets.map((f) => `Possible secret added at ${at(f)}: remove it and read it from the environment instead.`),
    ...s.semgrep.filter((f) => f.severity === "error").map((f) => `Semgrep: ${f.message} At ${at(f)}.`),
    ...s.deps.filter((d) => d.severity === "critical" || d.severity === "high").map((d) => `Dependency ${d.name}@${d.version} has a ${d.severity} vulnerability (${d.id}${d.summary ? `: ${d.summary}` : ""}). Use a fixed version or another package.`),
  ];
}

/** What the Engineer is asked to fix before handing in: the blocking problems plus Biome errors. */
export function fixList(s: CodeScan): string[] {
  return [...blockingProblems(s), ...s.lint.filter((f) => f.severity === "error").map((f) => `Biome: ${f.message} At ${at(f)}.`)];
}

/** Markdown lines for the report's checks section. */
export function scanReportLines(s: CodeScan): string[] {
  const list = (xs: Array<{ file: string; line: number; rule: string; message?: string }>) => xs.slice(0, 15).map((f) => `  - ${at(f)}${f.message ? `: ${f.message}` : ""}`);
  const sgErr = s.semgrep.filter((f) => f.severity === "error");
  const sgWarn = s.semgrep.filter((f) => f.severity === "warning");
  return [
    `- secret scan (Secretlint, on the added lines): ${s.secrets.length ? `**${s.secrets.length} possible secret${s.secrets.length === 1 ? "" : "s"}** at ${s.secrets.map(at).join(", ")}` : "clean"}`,
    `- code scan (Semgrep, the Town's rules): ${sgErr.length || sgWarn.length ? `${sgErr.length ? `**${sgErr.length} blocking**` : "0 blocking"}, ${sgWarn.length} to look at` : s.notes.some((n) => n.startsWith("Semgrep")) ? "skipped" : "clean"}`,
    ...list([...sgErr, ...sgWarn]),
    `- lint (Biome, on the added lines): ${s.lint.length ? `${s.lint.filter((f) => f.severity === "error").length} errors, ${s.lint.filter((f) => f.severity === "warning").length} warnings` : "clean"}`,
    ...list(s.lint),
    `- dependencies (OSV.dev, packages this change adds): ${s.deps.length ? `**${s.deps.length} known vulnerabilit${s.deps.length === 1 ? "y" : "ies"}**` : "none known"}`,
    ...s.deps.slice(0, 15).map((d) => `  - ${d.name}@${d.version}: ${d.severity}, [${d.id}](https://osv.dev/vulnerability/${encodeURIComponent(d.id)})${d.summary ? `, ${d.summary}` : ""}`),
    ...s.notes.map((n) => `- note: ${n}`),
  ];
}

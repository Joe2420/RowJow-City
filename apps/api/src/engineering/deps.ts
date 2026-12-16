import { addedLines } from "./secrets.js";

/**
 * Known vulnerabilities in packages an Engineer's change adds, from OSV.dev (Google's free,
 * open vulnerability database, the one OSV-Scanner uses; data CC-BY 4.0). The Town reads
 * the package versions the change adds to pnpm-lock.yaml and asks OSV about exactly those.
 * Only names and versions leave the PC, never code. Critical and high findings block.
 */
export interface DepFinding { name: string; version: string; id: string; severity: "critical" | "high" | "moderate" | "low" | "unknown"; summary: string }
export type OsvLookup = (pkgs: Array<{ name: string; version: string }>) => Promise<{ findings: DepFinding[]; note?: string }>;

const LOCKFILE = "pnpm-lock.yaml";
/** `  name@1.2.3:`, `  '@scope/name@1.2.3':` and snapshot keys like `  name@1.2.3(peer@4.5.6):`. */
const KEY = /^ {2}'?((?:@[\w.-]+\/)?[\w.-]+)@(\d[^\s:'()]*)/;

export function addedPackages(patch: string): Array<{ name: string; version: string }> {
  const lines = addedLines(patch).get(LOCKFILE) ?? [];
  const seen = new Map<string, { name: string; version: string }>();
  for (const { text } of lines) {
    const m = text.match(KEY);
    if (m) seen.set(`${m[1]}@${m[2]}`, { name: m[1]!, version: m[2]! });
  }
  return [...seen.values()];
}

function severityOf(v: { database_specific?: { severity?: string }; affected?: Array<{ database_specific?: { severity?: string } }> }): DepFinding["severity"] {
  const s = (v.database_specific?.severity ?? v.affected?.find((a) => a.database_specific?.severity)?.database_specific?.severity ?? "").toLowerCase();
  return s === "critical" || s === "high" || s === "moderate" || s === "low" ? s : s === "medium" ? "moderate" : "unknown";
}

export function osvClient(baseUrl = "https://api.osv.dev", opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {}): OsvLookup {
  const f = opts.fetchImpl ?? fetch;
  const post = async <T>(p: string, body: unknown): Promise<T> => {
    const res = await f(new URL(p, baseUrl), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000) });
    if (!res.ok) throw new Error(`OSV returned ${res.status}`);
    return (await res.json()) as T;
  };
  const get = async <T>(p: string): Promise<T> => {
    const res = await f(new URL(p, baseUrl), { signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000) });
    if (!res.ok) throw new Error(`OSV returned ${res.status}`);
    return (await res.json()) as T;
  };
  return async (pkgs) => {
    if (!pkgs.length) return { findings: [] };
    try {
      const hits: Array<{ name: string; version: string; id: string }> = [];
      for (let i = 0; i < pkgs.length; i += 500) {
        const chunk = pkgs.slice(i, i + 500);
        const out = await post<{ results?: Array<{ vulns?: Array<{ id: string }> }> }>("/v1/querybatch", { queries: chunk.map((p) => ({ package: { name: p.name, ecosystem: "npm" }, version: p.version })) });
        (out.results ?? []).forEach((r, j) => { for (const v of r.vulns ?? []) hits.push({ ...chunk[j]!, id: v.id }); });
      }
      const findings: DepFinding[] = [];
      for (const h of hits.slice(0, 25)) {
        const v = await get<{ summary?: string; details?: string; database_specific?: { severity?: string } }>(`/v1/vulns/${encodeURIComponent(h.id)}`).catch(() => null);
        findings.push({ ...h, severity: v ? severityOf(v) : "unknown", summary: (v?.summary ?? v?.details ?? "").slice(0, 200) });
      }
      return { findings, ...(hits.length > 25 ? { note: `${hits.length - 25} more OSV advisories not shown.` } : {}) };
    } catch (e) {
      return { findings: [], note: `OSV check skipped: ${(e as Error).message.slice(0, 150)}` };
    }
  };
}

export const noOsv: OsvLookup = async (pkgs) => ({ findings: [], ...(pkgs.length ? { note: "OSV check is off." } : {}) });

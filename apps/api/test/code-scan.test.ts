import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { addedPackages, osvClient, type OsvLookup } from "../src/engineering/deps.js";
import { blockingProblems, noSemgrep, scanChanges, scanReportLines } from "../src/engineering/scan.js";

const lockPatch = `diff --git a/pnpm-lock.yaml b/pnpm-lock.yaml
--- a/pnpm-lock.yaml
+++ b/pnpm-lock.yaml
@@ -10,6 +10,12 @@ importers:
   apps/api:
     dependencies:
+      lodash:
+        specifier: 4.17.20
+        version: 4.17.20
@@ -100,3 +106,9 @@ packages:
   zod@4.6.7:
     resolution: {integrity: sha512-x}
+  lodash@4.17.20:
+    resolution: {integrity: sha512-y}
+
+  '@scope/tool@1.2.3':
+    resolution: {integrity: sha512-z}
@@ -200,3 +212,5 @@ snapshots:
+  lodash@4.17.20: {}
+  '@scope/tool@1.2.3(zod@4.6.7)': {}
`;

describe("dependency check (OSV.dev)", () => {
  it("finds exactly the package versions a change adds to the lockfile", () => {
    expect(addedPackages(lockPatch)).toEqual([{ name: "lodash", version: "4.17.20" }, { name: "@scope/tool", version: "1.2.3" }]);
    expect(addedPackages("diff --git a/x.ts b/x.ts\n+++ b/x.ts\n@@ -1 +1 @@\n+  lodash@4.17.20:\n")).toEqual([]);
  });

  it("asks OSV about those packages only and grades the advisories", async () => {
    const calls: string[] = [];
    const fake = (async (url: URL, init?: { body?: string }) => {
      calls.push(`${init?.body ? "POST" : "GET"} ${url.pathname}`);
      if (url.pathname === "/v1/querybatch") {
        const q = JSON.parse(init!.body!) as { queries: Array<{ package: { name: string; ecosystem: string }; version: string }> };
        expect(q.queries).toEqual([{ package: { name: "lodash", ecosystem: "npm" }, version: "4.17.20" }, { package: { name: "@scope/tool", ecosystem: "npm" }, version: "1.2.3" }]);
        return Response.json({ results: [{ vulns: [{ id: "GHSA-35jh-r3h4-6jhm" }] }, {}] });
      }
      return Response.json({ id: "GHSA-35jh-r3h4-6jhm", summary: "Command Injection in lodash", database_specific: { severity: "HIGH" } });
    }) as unknown as typeof fetch;
    const out = await osvClient("https://osv.example", { fetchImpl: fake })(addedPackages(lockPatch));
    expect(out.findings).toEqual([{ name: "lodash", version: "4.17.20", id: "GHSA-35jh-r3h4-6jhm", severity: "high", summary: "Command Injection in lodash" }]);
    expect(calls).toEqual(["POST /v1/querybatch", "GET /v1/vulns/GHSA-35jh-r3h4-6jhm"]);

    const down = osvClient("https://osv.example", { fetchImpl: (async () => { throw new Error("offline"); }) as unknown as typeof fetch });
    expect(await down([{ name: "lodash", version: "4.17.20" }])).toEqual({ findings: [], note: "OSV check skipped: offline" });
  });

  it("a high or critical advisory blocks; the report links it", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "rowjow-scan-"));
    try {
      writeFileSync(path.join(dir, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
      const osv: OsvLookup = async (pkgs) => ({ findings: pkgs.map((p) => ({ ...p, id: "GHSA-test", severity: p.name === "lodash" ? "high" as const : "low" as const, summary: "bad" })) });
      const scan = await scanChanges(dir, lockPatch, noSemgrep, osv);
      expect(scan.deps.map((d) => `${d.name}:${d.severity}`)).toEqual(["lodash:high", "@scope/tool:low"]);
      const problems = blockingProblems(scan);
      expect(problems).toHaveLength(1);
      expect(problems[0]).toMatch(/^Dependency lodash@4\.17\.20 has a high vulnerability \(GHSA-test: bad\)/);
      expect(scanReportLines(scan).join("\n")).toContain("[GHSA-test](https://osv.dev/vulnerability/GHSA-test)");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

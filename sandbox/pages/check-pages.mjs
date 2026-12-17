// The Town's page check for the Engineer ("web:pages"): opens the console in a
// real browser (Chromium via Playwright) with a stand-in Town API, and fails on
//  - JavaScript errors on the page or in the browser console,
//  - files of the app that fail to load,
//  - serious or critical accessibility problems (axe-core) that are not in
//    the Town's baseline of problems the app already had.
// This file and its baseline are mounted read-only from the Town's own copy,
// so an Engineer's change cannot loosen the check. No network: the app is
// served from its build on 127.0.0.1 inside the sandbox.
//
//   node check-pages.mjs <app dir with dist/> [--update-baseline]
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const appDir = path.resolve(process.argv[2] ?? "apps/web");
const update = process.argv.includes("--update-baseline");
const here = path.dirname(fileURLToPath(import.meta.url));
const baselineFile = path.join(here, "axe-baseline.json");
const req = createRequire(path.join(appDir, "package.json"));
const { chromium } = req("playwright-core");
const axeSource = readFileSync(req.resolve("axe-core/axe.min.js"), "utf8");
const { preview } = await import(req.resolve("vite"));

// A stand-in Town API with one of everything the console shows.
const now = new Date().toISOString();
const owner = { id: "o1", username: "owner" };
const routes = {
  "/api/departments": [{ id: "d1", name: "Research and Strategy" }, { id: "d2", name: "Software and Engineering" }],
  "/api/agents": [{ id: "a1", display_name: "Scout", role: "specialist", department_id: "d1", status: "active", mission: "Research", parent_agent_id: null, runtime_agent_id: null }],
  "/api/tasks": [{ id: "t1", title: "Compare free backtesting tools", status: "in_progress", department_id: "d1", lead_agent_id: null, assignees: ["a1"], priority: 2, risk_level: "low", required_gates: [], reviewer_outcome: null, updated_at: now, status_note: "reading sources" }],
  "/api/approvals": [{ id: "ap1", requested_by_agent_id: "a1", gate: "G2", capability: "email.send", exact_action_summary: "Send the digest", reason: "weekly", risk: "medium", consequences: "", cost_estimate: null, status: "pending", expires_at: new Date(Date.now() + 72 * 3600_000).toISOString(), created_at: now, task_id: null }],
  "/api/system/stop": { globalStop: false, stopFile: false },
  "/api/kill-switches": [],
  "/api/audit": [],
  "/api/townhall": [],
};

const problems = [];
const a11y = [];

async function visit(browser, name, loggedIn, act) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("pageerror", (e) => problems.push(`${name}: page error: ${e.message}${process.env.PAGES_DEBUG ? `\n${e.stack}` : ""}`));
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const t = m.text();
    // The stand-in API answers 404 for data it does not have; that is not the app's fault.
    if (/Failed to load resource.*(404|Not Found)/i.test(t) || /EventSource/i.test(t)) return;
    problems.push(`${name}: console error: ${t.slice(0, 300)}`);
  });
  page.on("requestfailed", (r) => {
    const u = new URL(r.url());
    if (!u.pathname.startsWith("/api/") && !u.pathname.startsWith("/auth/")) problems.push(`${name}: failed to load ${u.pathname}`);
  });
  page.on("response", (r) => {
    const u = new URL(r.url());
    if (r.status() >= 400 && !u.pathname.startsWith("/api/") && !u.pathname.startsWith("/auth/")) problems.push(`${name}: ${u.pathname} answered ${r.status()}`);
  });
  await page.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === "/auth/session") return route.fulfill({ json: { owner: loggedIn ? owner : null } });
    if (u.pathname === "/api/events") return route.fulfill({ status: 204, body: "" });
    if (u.pathname.startsWith("/api/") || u.pathname.startsWith("/auth/")) {
      const body = routes[u.pathname];
      return body === undefined ? route.fulfill({ status: 404, json: { error: "not_found" } }) : route.fulfill({ json: body });
    }
    return route.continue();
  });
  await page.goto(base, { waitUntil: "networkidle" });
  if (act) await act(page);
  await page.waitForTimeout(800);
  await page.addScriptTag({ content: axeSource });
  const res = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ["violations"], rules: { "color-contrast": { enabled: true } } })).violations);
  for (const v of res) {
    if (v.impact !== "serious" && v.impact !== "critical") continue;
    for (const n of v.nodes) a11y.push({ page: name, rule: v.id, impact: v.impact, target: n.target.join(" "), help: v.help });
  }
  await page.close();
}

const server = await preview({ root: appDir, logLevel: "error", preview: { host: "127.0.0.1", port: 4173, strictPort: true, open: false } });
const base = "http://127.0.0.1:4173/";
const browser = await chromium.launch({
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
  args: ["--disable-dev-shm-usage", "--disable-gpu"],
});
try {
  await visit(browser, "login page", false);
  await visit(browser, "console", true, async (p) => {
    await p.getByRole("button", { name: /^Console/ }).click().catch(() => {});
    await p.getByText("Send the digest").first().waitFor({ timeout: 5000 }).catch(() => problems.push("console: the approval never showed"));
  });
  await visit(browser, "town", true, async (p) => {
    await p.getByRole("button", { name: "Town" }).click().catch(() => {});
    await p.waitForTimeout(1500);
  });
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}

const key = (x) => `${x.page}|${x.rule}|${x.target}`;
if (update) {
  writeFileSync(baselineFile, `${JSON.stringify(a11y.map(key).sort(), null, 2)}\n`);
  console.log(`Baseline updated: ${a11y.length} known accessibility problems.`);
  process.exit(0);
}
let known = new Set();
try { known = new Set(JSON.parse(readFileSync(baselineFile, "utf8"))); } catch { /* no baseline: everything counts */ }
const fresh = a11y.filter((x) => !known.has(key(x)));
for (const x of fresh) problems.push(`${x.page}: accessibility (${x.impact}) ${x.rule} at ${x.target}: ${x.help}`);

if (problems.length) {
  console.log(`Page check FAILED (${problems.length}):`);
  for (const p of problems) console.log(`- ${p}`);
  process.exit(1);
}
console.log(`Page check passed: login page, console and town open without errors; no new serious accessibility problems (${a11y.length} known ones in the baseline).`);

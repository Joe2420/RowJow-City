import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { useTown } from "../src/store";
import { VideoLab } from "../src/console/VideoLab";
import { DepartmentSettings, DepartmentsPanel } from "../src/console/Departments";
import { MoneyPanel } from "../src/console/Money";
import { Alerts } from "../src/console/Alerts";
import { Knowledge } from "../src/console/Knowledge";
import { TaskDetailView, TaskRow } from "../src/console/Panels";
import { Repeats } from "../src/console/Repeats";
import { Settings } from "../src/console/Settings";
import { TaskNotes } from "../src/console/TaskNotes";
import { ProjectsPanel } from "../src/console/Projects";

type Handler = (method: string, body: unknown) => [number, unknown];
let routes: Record<string, Handler>;
const calls: string[] = [];

beforeEach(() => {
  calls.length = 0;
  useTown.setState({ me: null, checked: false, error: null, approvals: [], agents: [], tasks: [], departments: [], stop: null, events: [], meetings: [] });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const path = url.split("?")[0]!;
    const method = init?.method ?? "GET";
    calls.push(`${method} ${path}`);
    const h = routes[`${method} ${path}`] ?? routes[path];
    const [status, body] = h ? h(method, init?.body ? (init.body instanceof Blob ? init.body : JSON.parse(String(init.body))) : undefined) : [404, { error: "not_found" }];
    return new Response(JSON.stringify(body), { status });
  }));
  // jsdom has no EventSource or WebGL: the console must still work.
  vi.stubGlobal("EventSource", class { addEventListener() {} close() {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const loggedIn: Record<string, Handler> = {
  "/auth/session": () => [200, { owner: { id: "o1", username: "joe" } }],
  "/api/departments": () => [200, [{ id: "d1", name: "Research and Strategy" }]],
  "/api/agents": () => [200, [{ id: "a1", display_name: "Scout", role: "specialist", department_id: "d1", status: "active", mission: "", parent_agent_id: null, runtime_agent_id: null }]],
  "/api/tasks": () => [200, []],
  "/api/approvals": () => [200, [{ id: "ap1", requested_by_agent_id: "a1", gate: "G2", capability: "email.send", exact_action_summary: "Send the digest", reason: "", risk: "medium", consequences: "", cost_estimate: null, status: "pending", expires_at: new Date(Date.now() + 72 * 3600_000).toISOString(), created_at: "", task_id: null }]],
  "/api/system/stop": () => [200, { globalStop: false, stopFile: false }],
  "/api/kill-switches": () => [200, []],
  "/api/audit": () => [200, []],
  "/api/townhall": () => [200, []],
};

describe("alerts", () => {
  const alert = (id: string, title: string, open: object = { kind: "task", id: "t1" }) => ({ id, level: "warn", title, detail: "Why", open });
  beforeEach(() => localStorage.clear());

  it("counts only what the owner hasn't seen yet, and opens what an alert is about", async () => {
    let list = [alert("a", "Blocked: Compare fees"), alert("b", "Project paused: Shop", { kind: "projects" })];
    routes = { "/api/alerts": () => [200, list] };
    let went = "";
    const { unmount } = render(<Alerts onView={(v) => { went = v; }} />);
    fireEvent.click(await screen.findByRole("button", { name: "Alerts, 2 new" }));
    fireEvent.click(screen.getByRole("button", { name: /Compare fees/ }));
    expect(useTown.getState().selection).toEqual({ kind: "task", id: "t1" });
    unmount();
    list = [...list, alert("c", "The last backup failed", { kind: "settings" })];
    render(<Alerts onView={(v) => { went = v; }} />);
    fireEvent.click(await screen.findByRole("button", { name: "Alerts, 1 new" }));
    fireEvent.click(screen.getByRole("button", { name: /backup failed/ }));
    expect(went).toBe("settings");
  });

  it("says so when all is well", async () => {
    routes = { "/api/alerts": () => [200, []] };
    render(<Alerts onView={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Alerts" }));
    expect(screen.getByText(/Nothing needs you/)).toBeTruthy();
  });
});

describe("settings", () => {
  const budget = { scope_type: "provider", scope_id: "anthropic", period: "monthly", currency: "USD", limit_amount: "15", spent_actual: "14.96", committed: "0", warn_at_pct: 80, hard_stop: true };
  const base: Record<string, Handler> = {
    "/api/costs": () => [200, { budgets: [budget], topTasks: [] }],
    "/api/settings": () => [200, { models: [{ use: "Writing", model: "claude-opus-5-5" }], taskLimit: { calls: 40, usd: 2 }, backups: { everyHours: 24, files: [{ name: "rowjow-auto-x.dump", automatic: true, at: "2026-12-23T13:16:24Z", bytes: 944176 }] } }],
    "/api/services": () => [200, [{ name: "Web search", for: "Research", state: "not running" }]],
    "/api/townhall-autopilot": () => [200, { autopilot: true, idleWork: true, maxAutoTasksPerDay: 6, autoTasksToday: 0, pace: { ok: true, spent: 0, allowedByToday: 1, cap: 15 } }],
  };

  it("asks again before it raises a spending limit, but not before it lowers one", async () => {
    const sent: unknown[] = [];
    routes = { ...base, "POST /api/budgets/limit": (_m, b) => { sent.push(b); return [200, { ok: true }]; } };
    render(<Settings />);
    const limit = await screen.findByLabelText("Monthly limit for model calls (anthropic)");
    fireEvent.change(limit, { target: { value: "25" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(sent).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Yes, allow up to $25.00 a month" }));
    await waitFor(() => expect(sent).toEqual([{ scopeType: "provider", scopeId: "anthropic", limit: 25, warnAtPct: 80 }]));
    fireEvent.change(limit, { target: { value: "10" } });
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent).toHaveLength(2));
  });

  it("shows services, backups and the export, and makes a backup", async () => {
    routes = { ...base, "POST /api/backups": () => [201, { name: "rowjow-y.dump", bytes: 1 }] };
    render(<Settings />);
    expect(await screen.findByText("not running")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Download everything/ }).getAttribute("href")).toBe("/api/export");
    fireEvent.click(screen.getByRole("button", { name: "Back up now" }));
    await waitFor(() => expect(calls).toContain("POST /api/backups"));
    expect(await screen.findByText(/Backup made/)).toBeTruthy();
  });
});

describe("stopping the Town from Settings", () => {
  const base: Record<string, Handler> = {
    "/api/costs": () => [200, { budgets: [], topTasks: [] }],
    "/api/settings": () => [200, { models: [], taskLimit: { calls: 40, usd: 2 }, backups: { everyHours: 24, files: [] } }],
    "/api/services": () => [200, []],
    "/api/townhall-autopilot": () => [200, { autopilot: true, idleWork: true, maxAutoTasksPerDay: 6, autoTasksToday: 0, pace: { ok: true, spent: 0, allowedByToday: 1, cap: 15 } }],
  };
  it("stops it for a few hours, or until the owner starts it, and says how it comes back", async () => {
    const sent: unknown[] = [];
    routes = { ...base, "/api/town": () => [200, { kept: true }], "POST /api/town/stop": (_m, b) => { sent.push(b); return [202, { ok: true, until: (b as { hours: number | null }).hours ? "2026-12-26T23:30:00Z" : null }]; } };
    render(<Settings />);
    fireEvent.click(await screen.findByRole("button", { name: "Stop the Town" }));
    await waitFor(() => expect(sent).toEqual([{ hours: 3 }]));
    expect(await screen.findByText(/starts again by itself/)).toBeTruthy();
  });
  it("offers no button when the Town was started another way", async () => {
    routes = { ...base, "/api/town": () => [200, { kept: false }] };
    render(<Settings />);
    expect(await screen.findByText(/in its own window/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Stop the Town" })).toBeNull();
  });
});

describe("repeating tasks and tasks that wait", () => {
  const dept = { id: "d1", name: "Research and Strategy", status: "active" };
  const rep = { id: "r1", title: "Check prices", purpose: "", departmentId: "d1", projectId: null, project: null, every: "week", firstOn: "2027-01-04", nextOn: "2027-01-04", active: true, lastTaskId: "t1", runs: 2, waits: "its last task isn't finished yet" };
  const task = (o: Record<string, unknown>) => ({ id: "t1", title: "First", status: "ready", department_id: "d1", lead_agent_id: null, assignees: [], priority: 3, risk_level: "low", required_gates: [], reviewer_outcome: null, updated_at: "2026-12-25T10:00:00Z", dependencies: [], start_when_ready: false, ...o });
  beforeEach(() => useTown.setState({ departments: [dept] as never, agents: [], tasks: [] }));

  it("plans a repeating task for this department", async () => {
    let sent: unknown = null;
    routes = { "/api/repeats": () => [200, []], "POST /api/repeats": (_m, b) => { sent = b; return [201, { id: "r2" }]; } };
    render(<Repeats departmentId="d1" />);
    fireEvent.change(await screen.findByLabelText("Repeating task"), { target: { value: "Check prices" } });
    fireEvent.change(screen.getByLabelText("How often"), { target: { value: "month" } });
    fireEvent.change(screen.getByLabelText("First on"), { target: { value: "2027-01-31" } });
    fireEvent.click(screen.getByRole("button", { name: "Plan it" }));
    await waitFor(() => expect(sent).toEqual({ title: "Check prices", purpose: "", departmentId: "d1", every: "month", firstOn: "2027-01-31" }));
  });

  it("shows what comes next and why one waits, and pauses or removes it", async () => {
    const sent: unknown[] = [];
    routes = { "/api/repeats": () => [200, [rep, { ...rep, id: "r9", title: "Elsewhere", departmentId: "d2" }]], "PATCH /api/repeats/r1": (_m, b) => { sent.push(b); return [200, { ok: true }]; }, "DELETE /api/repeats/r1": () => [200, { ok: true }] };
    render(<Repeats departmentId="d1" />);
    expect(await screen.findByText(/every week/)).toBeTruthy();
    expect(screen.getByText(/its last task isn't finished yet/)).toBeTruthy();
    expect(screen.queryByText("Elsewhere")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Pause: Check prices" }));
    await waitFor(() => expect(sent).toEqual([{ active: false }]));
    fireEvent.click(screen.getByRole("button", { name: "Remove: Check prices" }));
    await waitFor(() => expect(calls).toContain("DELETE /api/repeats/r1"));
  });

  it("lets the owner choose what waits for half price, and shows what it saved", async () => {
    let mode = "town";
    routes = {
      ...routes,
      "/api/settings": () => [200, { models: [], halfPrice: { mode, available: true, calls: 3, savedUsd: 0.42 }, taskLimit: { calls: 40, usd: 2 }, backups: { everyHours: 24, files: [] } }],
      "/api/costs": () => [200, { budgets: [], topTasks: [] }],
      "/api/townhall-autopilot": () => [200, { autopilot: true, idleWork: true, maxAutoTasksPerDay: 4, autoTasksToday: 0, pace: { ok: true, spent: 0, allowedByToday: 1, cap: 15 } }],
      "/api/services": () => [200, []],
      "/api/town": () => [200, { kept: true }],
      "POST /api/settings/half-price": (_m, b) => { mode = (b as { mode: string }).mode; return [200, { ok: true }]; },
    };
    render(<Settings />);
    const pick = await screen.findByLabelText("What waits for half price") as HTMLSelectElement;
    expect(pick.value).toBe("town");
    expect(screen.getByText("Saved $0.42 this month on 3 answers.")).toBeTruthy();
    fireEvent.change(pick, { target: { value: "all" } });
    await waitFor(() => expect((screen.getByLabelText("What waits for half price") as HTMLSelectElement).value).toBe("all"));
  });

  it("shows where a stopped task goes on", async () => {
    let status = "blocked";
    routes = {
      "/api/tasks/t2": () => [200, { task: task({ id: "t2", title: "Second", status }), savedStep: { step: "Draft written", savedAt: "2026-12-26T02:00:00Z" }, report: null, sources: [], cost: { usd: 0.3, modelCalls: 3 } }],
      "/api/tasks/t2/notes": () => [200, { comments: [], files: [] }],
    };
    const first = render(<TaskDetailView id="t2" />);
    expect(await screen.findByText(/Saved so far: draft written\. The next try goes on from there/)).toBeTruthy();
    first.unmount();
    // While the agent is at work, its current step is shown instead.
    status = "in_progress";
    render(<TaskDetailView id="t2" />);
    await screen.findByText("Second");
    expect(screen.queryByText(/Saved so far/)).toBeNull();
  });

  it("says what happens to a stuck task, and lets joe take up work that was set aside", async () => {
    let t = task({ id: "t2", title: "Second", status: "blocked", status_note: "timeout" });
    const moved: unknown[] = [];
    routes = {
      "/api/tasks": () => [200, []],
      "/api/tasks/t2": () => [200, { task: t, stuck: t.status === "blocked" ? { next: "town", text: "The Town tries it once more by itself." } : null, report: null, sources: [], cost: { usd: 0, modelCalls: 0 } }],
      "/api/tasks/t2/notes": () => [200, { comments: [], files: [] }],
      "/api/tasks/t2/transition": (_m, b) => { moved.push(b); return [200, { ok: true }]; },
    };
    const first = render(<TaskDetailView id="t2" />);
    expect(await screen.findByText("The Town tries it once more by itself.")).toBeTruthy();
    first.unmount();
    t = task({ id: "t2", title: "Second", status: "cancelled", status_note: "Set aside after two tries. timeout" });
    const second = render(<TaskDetailView id="t2" />);
    expect(await screen.findByText(/Set aside after two tries/)).toBeTruthy();
    second.unmount();
    render(<ul><TaskRow t={t as never} /></ul>);
    fireEvent.click(screen.getByRole("button", { name: "Take up again" }));
    await waitFor(() => expect(moved).toEqual([{ to: "ready" }]));
  });

  it("lets a task wait for another one, and shows the wait", async () => {
    const sent: unknown[] = [];
    let waitsFor: unknown[] = [];
    useTown.setState({ tasks: [task({}), task({ id: "t2", title: "Second" }), task({ id: "t3", title: "Stopped", status: "cancelled" })] as never });
    routes = {
      "/api/tasks": () => [200, useTown.getState().tasks],
      "/api/tasks/t2": () => [200, { task: task({ id: "t2", title: "Second" }), waitsFor, report: null, sources: [], cost: { usd: 0, modelCalls: 0 } }],
      "/api/tasks/t2/notes": () => [200, { comments: [], files: [] }],
      "PUT /api/tasks/t2/waits-for": (_m, b) => { sent.push(b); waitsFor = (b as { taskIds: string[] }).taskIds.map((id) => ({ id, title: "First", state: "stopped" })); return [200, { ok: true }]; },
    };
    render(<TaskDetailView id="t2" />);
    const pick = await screen.findByLabelText("Start after");
    expect([...(pick as HTMLSelectElement).options].map((o) => o.textContent)).toEqual(["Choose a task…", "First"]);
    fireEvent.change(pick, { target: { value: "t1" } });
    await waitFor(() => expect(sent).toEqual([{ taskIds: ["t1"] }]));
    expect(await screen.findByText(/was stopped/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Don't wait for: First" }));
    await waitFor(() => expect(sent[1]).toEqual({ taskIds: [] }));
  });

  it("says in the list what a task waits for", () => {
    useTown.setState({ tasks: [task({}), task({ id: "t2", title: "Second", dependencies: ["t1"], start_when_ready: true })] as never });
    render(<ul><TaskRow t={useTown.getState().tasks[1]!} /></ul>);
    expect(screen.getByText(/starts by itself after "First"/)).toBeTruthy();
  });
});

describe("what the Town knows", () => {
  const fact = { id: "f1", text: "The cheapest feeder costs 40 euros.", sourceUrl: "https://stats.example/feeders", sourceTitle: "Feeder prices", sourceTaskId: "t9", sourceTask: "Compare feeders", checkedAt: "2026-09-01T10:00:00Z", stale: true, corrected: false };
  const view = { maxNotes: 40, notes: [{ id: "n1", text: "Write prices in euros.", department: null, project: null, createdAt: "2026-12-25T10:00:00Z" }], facts: [fact], removed: [{ id: "r1", kind: "note", text: "Old rule.", why: "You removed it.", removedAt: "2026-12-24T10:00:00Z" }] };
  const base: Record<string, Handler> = {
    "/api/knowledge": () => [200, view],
    "/api/projects": () => [200, [{ id: "p1", name: "Shop", status: "active" }, { id: "p2", name: "Dropped", status: "killed" }]],
  };
  beforeEach(() => useTown.setState({ departments: [{ id: "d1", name: "Research and Strategy" }] as never }));

  it("adds a note for everyone, one department or one project", async () => {
    const sent: unknown[] = [];
    routes = { ...base, "POST /api/knowledge": (_m, b) => { sent.push(b); return [201, { id: "n2" }]; } };
    render(<Knowledge />);
    const box = await screen.findByLabelText("New note");
    const where = screen.getByLabelText("Where it holds");
    await waitFor(() => expect([...(where as HTMLSelectElement).options].map((o) => o.textContent)).toEqual(["The whole Town", "Research and Strategy", "Shop"]));
    for (const to of ["", "d:d1", "p:p1"]) {
      fireEvent.change(box, { target: { value: "Be brief." } });
      fireEvent.change(where, { target: { value: to } });
      fireEvent.click(screen.getByRole("button", { name: "Add note" }));
      await waitFor(() => expect((box as HTMLTextAreaElement).value).toBe(""));
    }
    expect(sent).toEqual([{ text: "Be brief.", departmentId: null, projectId: null }, { text: "Be brief.", departmentId: "d1", projectId: null }, { text: "Be brief.", departmentId: null, projectId: "p1" }]);
  });

  it("shows where a fact comes from, and lets the owner confirm, correct, remove and bring back", async () => {
    const sent: unknown[] = [];
    routes = { ...base, "PATCH /api/knowledge/f1": (_m, b) => { sent.push(b); return [200, { ok: true }]; } };
    for (const a of ["f1/confirm", "f1/remove", "r1/restore"]) routes[`POST /api/knowledge/${a}`] = () => [200, { ok: true }];
    render(<Knowledge />);
    expect((await screen.findByRole("link", { name: "Feeder prices" })).getAttribute("href")).toBe("https://stats.example/feeders");
    expect(screen.getByText("May be out of date")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Compare feeders" }));
    expect(useTown.getState().selection).toEqual({ kind: "task", id: "t9" });
    fireEvent.click(screen.getByRole("button", { name: `Still true: ${fact.text}` }));
    await waitFor(() => expect(calls).toContain("POST /api/knowledge/f1/confirm"));
    fireEvent.click(screen.getByRole("button", { name: `Correct: ${fact.text}` }));
    fireEvent.change(screen.getByLabelText("Corrected text"), { target: { value: "It costs 45 euros." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent).toEqual([{ text: "It costs 45 euros." }]));
    fireEvent.click(await screen.findByRole("button", { name: `Remove: ${fact.text}` }));
    await waitFor(() => expect(calls).toContain("POST /api/knowledge/f1/remove"));
    fireEvent.click(screen.getByRole("button", { name: "Bring back: Old rule." }));
    await waitFor(() => expect(calls).toContain("POST /api/knowledge/r1/restore"));
  });

  it("never links to anything but a web page", async () => {
    routes = { ...base, "/api/knowledge": () => [200, { ...view, facts: [{ ...fact, sourceUrl: "javascript:alert(1)" }] }] };
    render(<Knowledge />);
    expect(await screen.findByText("Feeder prices")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });
});

describe("comments and files on a task", () => {
  it("adds a comment and a file, says when an agent can't read one, and removes only after a second click", async () => {
    let comments: object[] = [];
    let files: object[] = [{ id: "f1", name: "chart.png", bytes: 2048, readable: false, created_at: "2026-12-20T10:00:00Z" }];
    const sent: unknown[] = [];
    routes = {
      ...loggedIn,
      "/api/tasks/t1": () => [200, { task: { id: "t1", title: "Look up fees", status: "in_progress", assignees: [] }, report: null, sources: [], cost: { usd: 0, modelCalls: 0 } }],
      "/api/tasks/t1/notes": () => [200, { comments, files }],
      "POST /api/tasks/t1/comments": (_m, b) => { sent.push(b); comments = [{ id: "c1", body: "Only spot fees", created_at: "2026-12-20T10:00:00Z" }]; return [201, {}]; },
      "POST /api/tasks/t1/files": () => { files = [...files, { id: "f2", name: "fees.csv", bytes: 10, readable: true, created_at: "2026-12-20T10:00:00Z" }]; return [201, {}]; },
      "DELETE /api/tasks/t1/comments/c1": () => { comments = []; return [200, { ok: true }]; },
    };
    render(<TaskNotes taskId="t1" status="in_progress" />);
    expect(await screen.findByText(/agents can't read this one/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("New comment"), { target: { value: " Only spot fees " } });
    fireEvent.click(screen.getByRole("button", { name: "Add comment" }));
    expect(await screen.findByText("Only spot fees")).toBeTruthy();
    expect(sent).toEqual([{ body: "Only spot fees" }]);
    fireEvent.change(screen.getByLabelText("Add files"), { target: { files: [new File(["a,b"], "fees.csv")] } });
    const link = await screen.findByRole("link", { name: "fees.csv" });
    expect(link.getAttribute("href")).toBe("/api/tasks/t1/files/f2");
    fireEvent.click(screen.getByRole("button", { name: "Remove this comment" }));
    expect(calls).not.toContain("DELETE /api/tasks/t1/comments/c1");
    fireEvent.click(screen.getByRole("button", { name: "Really remove?" }));
    await waitFor(() => expect(screen.queryByText("Only spot fees")).toBeNull());
  });
});

describe("search", () => {
  const hit = (kind: string, title: string, open: object, snippet = "") => ({ kind, id: `${kind}-${title}`, title, snippet, status: "", at: "2026-12-20T10:00:00Z", open });
  const type = async (text: string) => fireEvent.change(await screen.findByLabelText("Search the Town"), { target: { value: text } });

  it("finds a report as you type and opens it", async () => {
    routes = {
      ...loggedIn,
      "/api/search": () => [200, [hit("report", "Walrus feeders", { kind: "task", id: "t9" }, "The cheapest one"), hit("project", "Walrus shop", { kind: "projects" })]],
      "/api/tasks/t9": () => [200, { task: { id: "t9", title: "Walrus feeders", status: "completed", assignees: [] }, report: null, sources: [], cost: { usd: 0, modelCalls: 0 } }],
    };
    render(<App />);
    await type("walrus");
    fireEvent.click(await screen.findByRole("button", { name: /Walrus feeders/ }));
    // An old task isn't in the console's own list, so its window names it itself.
    expect(await screen.findByRole("heading", { name: "Walrus feeders" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Walrus shop/ })).toBeNull();
  });

  it("says so when nothing is found, and closes with Escape", async () => {
    routes = { ...loggedIn, "/api/search": () => [200, []] };
    render(<App />);
    await type("giraffe");
    expect(await screen.findByText(/Nothing found/)).toBeTruthy();
    fireEvent.keyDown(screen.getByLabelText("Search the Town"), { key: "Escape" });
    expect(screen.queryByText(/Nothing found/)).toBeNull();
  });
});

describe("owner console", () => {
  it("shows the login form when not logged in, and a clear message on a wrong password", async () => {
    routes = { "/auth/session": () => [200, { owner: null }], "POST /auth/login": () => [401, { error: "invalid_credentials" }] };
    render(<App />);
    fireEvent.change(await screen.findByLabelText("Username"), { target: { value: "joe" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "nope" } });
    fireEvent.click(screen.getByRole("button", { name: "Enter the town" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Wrong username or password.");
    expect((screen.getByLabelText("Password") as HTMLInputElement).value).toBe("");
  });

  it("falls back to the 2D console without WebGL and lets the owner approve", async () => {
    let decided: unknown = null;
    routes = { ...loggedIn, "POST /api/approvals/ap1/decide": (_m, b) => { decided = b; return [200, { id: "ap1", status: "approved" }]; } };
    render(<App />);
    expect(await screen.findByText("Send the digest")).toBeTruthy();
    expect(screen.getByText("Scout")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(decided).toEqual({ decision: "approve", note: "" }));
  });

  it("the stop button asks once, then sets the emergency stop", async () => {
    let stopped = false;
    routes = {
      ...loggedIn,
      "/api/system/stop": (m) => {
        if (m === "POST") stopped = true;
        return [200, { globalStop: stopped, stopFile: false }];
      },
    };
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Emergency stop" }));
    fireEvent.click(screen.getByRole("button", { name: "Stop everything" }));
    expect(await screen.findByText("EMERGENCY STOP ON")).toBeTruthy();
    expect(calls).toContain("POST /api/system/stop");
  });
});

describe("townhall", () => {
  const meeting = {
    meeting: { id: "m1", title: "Townhall 2026-12-14", status: "open", chief_summary: "One report came in.", audit_notes: "One proposal lacks a gate.", minutes_md: "", created_at: "", closed_at: null },
    items: [{ id: "i1", position: 1, kind: "report", department_id: "d1", source_task_id: "t1", title: "Backtesting tools", body_md: "Use tool X." }],
    proposals: [
      { id: "p1", item_id: "i1", department_id: "d1", department_name: "Research and Strategy", kind: "implement", title: "Compare the two cheapest tools", purpose: "Pick one.", required_gates: [], auditor_stance: "agree", decision: "pending", decision_note: "", follow_up_task_id: null },
      { id: "p2", item_id: "i1", department_id: "d2", department_name: "Trading Lab", kind: "decide", title: "Buy a data feed", purpose: "Better data.", required_gates: [], auditor_stance: "dissent", decision: "pending", decision_note: "", follow_up_task_id: null },
    ],
    dissent: [{ id: "x1", proposal_id: "p2", agent_id: "a2", body: "Spending needs G1.", created_at: "" }],
    cost: { usd: 0.05, modelCalls: 2 },
  };

  it("shows proposals with the auditor's dissent and sends the owner's decision", async () => {
    let decided: unknown = null;
    routes = {
      ...loggedIn,
      "/api/approvals": () => [200, []],
      "/api/townhall": () => [200, [{ id: "m1", title: "Townhall 2026-12-14", status: "open", created_at: "", closed_at: null, proposals: 2, pending: 2, dissent: 1 }]],
      "/api/townhall/m1": () => [200, meeting],
      "POST /api/townhall/m1/proposals/p1/decide": (_m, b) => { decided = b; return [200, { taskId: "t9", assignedTo: "a1" }]; },
    };
    render(<App />);
    expect(await screen.findByText("Compare the two cheapest tools")).toBeTruthy();
    expect(screen.getByText("Dissent: Spending needs G1.")).toBeTruthy();
    expect(screen.getByText("Ready for your decisions.", { exact: false })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Close the meeting" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getAllByRole("button", { name: "Approve" })[0]!);
    await waitFor(() => expect(decided).toEqual({ decision: "approved", note: "" }));
  });

  it("offers to call a Townhall when none is running", async () => {
    routes = { ...loggedIn, "/api/approvals": () => [200, []] };
    render(<App />);
    expect(await screen.findByRole("button", { name: "Call a Townhall" })).toBeTruthy();
  });
  it("shows money by department, keeps forecasts apart, and books an actual amount only with a source", async () => {
    const fig = (o: Partial<Record<string, number>>) => ({ revenue: 0, costs: 0, internalIn: 0, internalOut: 0, net: 0, avoidedCost: 0, ownerTransfers: 0, forecastRevenue: 0, forecastCosts: 0, ...o });
    let booked: unknown = null;
    routes = {
      ...loggedIn,
      "/api/money/pnl": () => [200, {
        currency: "EUR", usdPerEur: 1.1, from: "2026-12-01T00:00:00.000Z", to: "2027-01-01T00:00:00.000Z",
        departments: [
          { departmentId: "d1", name: "Research and Strategy", parentId: null, own: fig({ revenue: 20, costs: 2.5, net: 17.5, forecastRevenue: 300 }), total: fig({ revenue: 20, costs: 2.5, net: 17.5, forecastRevenue: 300 }), trailing30Net: 17.5, sign: "green" },
          { departmentId: null, name: "Town (shared)", parentId: null, own: fig({ costs: 0.4, net: -0.4 }), total: fig({ costs: 0.4, net: -0.4 }), trailing30Net: -0.4, sign: "red" },
        ],
        town: fig({ revenue: 20, costs: 2.9, net: 17.1 }),
      }],
      "POST /api/money/entries": (_m, b) => { booked = b; return [201, { id: "l1" }]; },
    };
    render(<App />);
    expect(await screen.findByText(/Money by department, December 2026/)).toBeTruthy();
    expect(screen.getByText("€17.50")).toBeTruthy();
    expect(screen.getByText("+€300.00 / −–")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Amount in euros"), { target: { value: "12.5" } });
    fireEvent.click(screen.getByRole("button", { name: "Book" }));
    expect(booked).toBeNull();
    expect(await screen.findByText(/needs a source/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Money department"), { target: { value: "d1" } });
    fireEvent.change(screen.getByLabelText("Source"), { target: { value: "Ghost payout 42" } });
    fireEvent.change(screen.getByLabelText("Reference"), { target: { value: "ghost:42" } });
    fireEvent.click(screen.getByRole("button", { name: "Book" }));
    await waitFor(() => expect(booked).toEqual({ departmentId: "d1", kind: "revenue", status: "actual", amount: 12.5, currency: "EUR", source: "Ghost payout 42", externalRef: "ghost:42", note: "" }));
  });

  it("keeps working against an API without the ledger", async () => {
    routes = loggedIn;
    render(<App />);
    expect(await screen.findByText("Send the digest")).toBeTruthy();
    expect(screen.queryByText(/Money by department/)).toBeNull();
  });
  it("shows what the bots' demo trades prove per pair, labelled as not income", async () => {
    routes = {
      ...loggedIn,
      "/api/lab/playbook": () => [200, {
        id: "1", created_at: "2026-12-15T08:00:00Z", trades_seen: 526,
        playbook: {
          generatedAt: "2026-12-15T08:00:00Z", tradesSeen: 526,
          keep: [{ asset: "BTCUSDT", indicators: "ROWJOW 30min", trades: 31, wins: 19, losses: 12, winRate: 0.61, expectancy: 0.42, recentExpectancy: 0.3, unit: "R", verdict: "keep", reason: "profitable overall and lately" }],
          testing: [], dump: [],
          avoid: [{ asset: "ETHUSDT", indicators: "RSI(14)", direction: "short", timeframe: "5m", session: null, trades: 4, losses: 4, lastLossAt: "2026-12-14T10:00:00Z" }],
        },
      }],
    };
    render(<App />);
    expect(await screen.findByText("What the bots' demo trades show")).toBeTruthy();
    expect(await screen.findByText("ROWJOW 30min")).toBeTruthy();
    expect(screen.getByText("61%")).toBeTruthy();
    expect(screen.getByText("+0.42 R")).toBeTruthy();
    expect(screen.getByText(/ETHUSDT · RSI\(14\) · short · 5m: lost 4 of 4/)).toBeTruthy();
  });
  it("shows which bots are ready for a tiny real account and which filters held up", async () => {
    routes = {
      ...loggedIn,
      "/api/lab/playbook": () => [200, {
        id: "2", created_at: "2026-12-16T08:00:00Z", trades_seen: 575,
        playbook: {
          generatedAt: "2026-12-16T08:00:00Z", tradesSeen: 575, keep: [], testing: [], dump: [], avoid: [],
          research: {
            outOfSample: [],
            readiness: [{ bot: "ROWJOW 30min AI v1 · v4 rejected", asset: "ALL", status: "forward_testing", reasons: ["passed every backtest bar on 2026-12-10", "forward test: 7 of 20 trades since"], stats: { trades: 98, expectancy: 0.1, winRate: 0.55, profitFactor: 1.3, maxDrawdownR: 5.5, worstLosingRun: 5, totalR: 9.8 }, checkExp: 0.12, qualifiedAt: "2026-12-10T00:00:00Z", forwardTrades: 7, forwardExp: 0.2 }],
            filters: [{ family: "ROWJOW 30min", filter: "longs only", keeps: 0.55, checkTrades: 40, checkExp: 0.31, checkExpWithout: 0.1, result: "helps" }],
          },
        },
      }],
    };
    render(<App />);
    expect(await screen.findByText("Ready for a tiny real account?")).toBeTruthy();
    expect(screen.getByText("Forward test")).toBeTruthy();
    expect(screen.getByText(/forward test: 7 of 20 trades since/)).toBeTruthy();
    expect(screen.getByText(/ROWJOW 30min, longs only \(keeps 55%\): \+0.31 R on unseen trades vs \+0.10 R without/)).toBeTruthy();
  });
  it("shows the Video Lab playbook and lets joe type in a video's real numbers", async () => {
    let posted: unknown = null;
    routes = {
      "/api/video-lab": () => [200, {
        topics: ["trading psychology"], youtubeKey: true,
        study: { id: "s1", videos: 116, created_at: "2026-12-16T10:00:00Z" },
        winners: [{ video_id: "abcdef1", title: "Are you making these 3 mistakes?", duration_s: 24, views_per_day: "199800" }],
        rules: [
          { key: "hook_question", label: "The hook is a question", kind: "hook", status: "keep", trend_lift: "6.5", reason: "watched 31 points longer with it (71% vs 40%)" },
          { key: "len_45_60", label: "45 to 60 seconds", kind: "length", status: "dump", trend_lift: "0.2", reason: "watched 31 points less with it" },
          { key: "hook_how", label: "How or why hook", kind: "hook", status: "testing", trend_lift: null, reason: "", score: { reason: "needs a week of views from 5 videos with it and 5 without (has 2 and 4)", withVideos: 2, withoutVideos: 4, withScore: null, withoutScore: null, by: "views" } },
        ],
        hosts: { videos: { rex: 6, koda: 5 }, said: "Koda gets 1.8x the views" },
        videos: [{ task_id: "t1", version: 2, title: "Journal habits", duration_ms: 26000, rules: ["hook_question", "len_15_30"], results: [] }],
      }],
      "POST /api/tasks/t1/media/2/results": (_m, b) => { posted = b; return [200, { ok: true, ruleChanges: ["15 to 30 seconds: testing -> keep (watched 8 points longer)"] }]; },
    };
    render(<VideoLab />);
    expect(await screen.findByText("Video playbook")).toBeTruthy();
    expect(screen.getByText("Proven: use it")).toBeTruthy();
    expect(screen.getByText("Dropped: avoid")).toBeTruthy();
    expect(screen.getByText(/needs a week of views from 5 videos with it/)).toBeTruthy();
    expect(screen.getByText("Koda gets 1.8x the views")).toBeTruthy();
    expect(screen.getByText("hits use it 6.5x more than flops")).toBeTruthy();
    expect(screen.getByText(/Next: wait for the first posted videos/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Views for Journal habits"), { target: { value: "1500" } });
    fireEvent.change(screen.getByLabelText("Watched % for Journal habits"), { target: { value: "64" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(posted).toEqual({ platform: "youtube", views: 1500, avgViewPct: 64 }));
    expect(await screen.findByText(/Playbook changed: 15 to 30 seconds: testing -> keep/)).toBeTruthy();
  });
  it("shows the Townhall autopilot and lets joe decide what it left for him", async () => {
    let decided: unknown = null;
    let set: unknown = null;
    routes = {
      ...loggedIn,
      "/api/townhall-autopilot": (m, b) => { if (m === "POST") set = b; return [200, { autopilot: true, idleWork: true, maxAutoTasksPerDay: 4, autoTasksToday: 1, pace: { ok: true, spent: 2.29, allowedByToday: 7.2, cap: 15 } }]; },
      "/api/townhall-waiting": () => [200, [{ id: "p1", meeting_id: "m1", meeting_title: "Townhall (autopilot)", meeting_status: "closed", department_id: "d1", department_name: "Research and Strategy", kind: "implement", title: "Post the findings on X", purpose: "", required_gates: ["G2"], auditor_stance: "agree", waiting_reason: "needs your approval (G2)", created_at: "" }]],
      "POST /api/townhall/m1/proposals/p1/decide": (_m, b) => { decided = b; return [200, { taskId: "t9", assignedTo: null }]; },
    };
    render(<App />);
    expect(await screen.findByText("Post the findings on X")).toBeTruthy();
    expect(screen.getByText("Why you: needs your approval (G2).")).toBeTruthy();
    expect(screen.getByText(/Today: 1 of 4 automatic tasks/)).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Approve" }).at(-1)!);
    await waitFor(() => expect(decided).toEqual({ decision: "approved", note: "" }));
    fireEvent.click(screen.getByLabelText("Townhall decides by itself"));
    await waitFor(() => expect(set).toEqual({ autopilot: false }));
  });
  it("shows projects with their budget and stop rule, and turns an idea into a research task", async () => {
    const posts: string[] = [];
    useTown.setState({ departments: [{ id: "d2", name: "Video and Media" }] as never });
    routes = {
      "/api/opportunities": () => [200, [{ id: "o1", title: "Shorts channel", problem: "Tilt", customer: "New traders", idea: "", department_id: null, department_name: null, evidence: [], confidence: "medium", expected_cost_eur: "12.50", expected_upside: "", risks: [], validation_steps: [], status: "idea", decision_note: "", research_task_id: null, research_status: null, project_id: null }]],
      "/api/projects": () => [200, [{ id: "p1", name: "Psychology shorts", department_id: "d2", department_name: "Video and Media", target_problem: "x", status: "paused", owner_name: "owner", validation_milestone: "3 shorts over 40% watched", success_metrics: [], risk_register: [], kill_criteria: "", monthly_budget_eur: "5", kill_by: "2026-12-01", max_spend_eur: "20", validated_at: null, status_note: "Stop rule: missed its validation deadline (2026-12-01).", spend: { totalEur: 3.2, monthEur: 1 }, money: { earnedEur: 0, netEur: 0, last30NetEur: 0 }, reinvest: null, stopRule: null, stopped: true, openTasks: 1, doneTasks: 2 }]],
      "POST /api/opportunities/o1/research": () => { posts.push("research"); return [201, { taskId: "t9", assigned: true }]; },
    };
    render(<ProjectsPanel />);
    expect(await screen.findByText("Psychology shorts")).toBeTruthy();
    expect(screen.getByText(/Stop rule: missed its validation deadline/)).toBeTruthy();
    expect(screen.getByText(/estimated cost €12.50/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Resume" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Ask Research to check it" }));
    await waitFor(() => expect(posts).toEqual(["research"]));
  });
  it("shows what a project earned, and lets joe answer the budget suggestion", async () => {
    const answers: unknown[] = [];
    useTown.setState({ departments: [{ id: "d2", name: "Video and Media" }] as never });
    routes = {
      "/api/opportunities": () => [200, []],
      "/api/projects": () => [200, [{ id: "p1", name: "Checklists", department_id: "d2", department_name: "Video and Media", target_problem: "x", status: "active", owner_name: "owner", validation_milestone: "200 downloads", success_metrics: [], risk_register: [], kill_criteria: "", monthly_budget_eur: "10", kill_by: "2099-01-01", max_spend_eur: "20", validated_at: null, status_note: "", spend: { totalEur: 8, monthEur: 8 }, money: { earnedEur: 12, netEur: 4, last30NetEur: 4 },
        reinvest: { kind: "raise", from: 10, to: 12, maxSpendEur: 44, why: "It earned more than it cost." }, stopRule: null, stopped: false, openTasks: 0, doneTasks: 2, missing: [], fill_task_id: null, researchStatus: null }]],
      "POST /api/projects/p1/reinvest": (_m, b) => { answers.push(b); return [200, { ok: true }]; },
    };
    render(<ProjectsPanel />);
    expect(await screen.findByText("€12.00")).toBeTruthy();
    expect(screen.getByText("+€4.00")).toBeTruthy();
    expect(screen.getByText(/It earned more than it cost./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Raise to €12.00 a month" }));
    await waitFor(() => expect(answers).toEqual([{ accept: true, monthlyBudgetEur: 12 }]));
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    await waitFor(() => expect(answers.at(-1)).toEqual({ accept: false }));
  });
  it("adds a department, and brings a closed one back", async () => {
    const sent: unknown[] = [];
    useTown.setState({ departments: [{ id: "d2", name: "Video and Media", parent_id: null }, { id: "d3", name: "Refunds", parent_id: "d2" }] as never });
    routes = {
      "/api/departments": (m, b) => { if (m === "POST") { sent.push(b); return [201, { id: "d4" }]; } return [200, [{ id: "d9", name: "Old shop", purpose: "" }]]; },
      "POST /api/departments/d9/reopen": () => { sent.push("reopen"); return [200, { ok: true }]; },
    };
    render(<DepartmentsPanel />);
    fireEvent.change(await screen.findByLabelText("Department name"), { target: { value: "Customer Care" } });
    fireEvent.change(screen.getByLabelText("What it is for"), { target: { value: "Answers customers." } });
    expect(screen.queryByRole("option", { name: /Refunds/ })).toBeNull(); // a house can't have houses
    fireEvent.click(screen.getByRole("button", { name: "Add department" }));
    await waitFor(() => expect(sent).toEqual([{ name: "Customer Care", purpose: "Answers customers.", parentId: null, successMetrics: [], operatingRules: "", riskNotes: "" }]));
    fireEvent.click(screen.getByRole("button", { name: "Reopen" }));
    await waitFor(() => expect(sent.at(-1)).toBe("reopen"));
  });
  it("drafts a department from a sentence into the form; Add saves it with its goals and hires its agent", async () => {
    const sent: unknown[] = [];
    useTown.setState({ departments: [{ id: "d2", name: "Video and Media", parent_id: null }] as never });
    routes = {
      "POST /api/departments/draft": (_m, b) => { sent.push(b); return [200, { by: "plain", note: "The local model did not answer.", overlaps: { id: "d2", name: "Video and Media" }, draft: { name: "Newsletter", purpose: "Writes a letter.", agentName: "Letter writer", parentId: "d2", successMetrics: ["One a week", "No complaints"], operatingRules: "Cite numbers", riskNotes: "Advice" } }]; },
      "POST /api/departments/d4/hire": (_m, b) => { sent.push(b); return [201, { id: "a9", name: "Letter writer" }]; },
      "/api/departments": (m, b) => { if (m === "POST") { sent.push(b); return [201, { id: "d4" }]; } return [200, []]; },
    };
    render(<DepartmentsPanel />);
    fireEvent.change(await screen.findByLabelText("Describe a department"), { target: { value: "Someone who writes a weekly letter" } });
    fireEvent.click(screen.getByRole("button", { name: "Draft it" }));
    expect(await screen.findByDisplayValue("Newsletter")).toBeTruthy();
    expect(screen.getByText(/The local model did not answer/)).toBeTruthy();
    expect(screen.getByText(/may overlap with Video and Media/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Rules it follows"), { target: { value: "Cite every number" } });
    expect(sent).toHaveLength(1); // nothing is made until joe says so
    fireEvent.click(screen.getByLabelText(/Hire its agent now/));
    fireEvent.click(screen.getByRole("button", { name: "Add department" }));
    await waitFor(() => expect(sent).toEqual([
      { wish: "Someone who writes a weekly letter" },
      { name: "Newsletter", purpose: "Writes a letter.", parentId: "d2", successMetrics: ["One a week", "No complaints"], operatingRules: "Cite every number", riskNotes: "Advice" },
      { name: "Letter writer" },
    ]));
  });
  it("changes a department's goals and rules, but a built-in one has none to fill in", async () => {
    let sent: unknown = null;
    useTown.setState({ agents: [] as never });
    routes = { "PATCH /api/departments/d4": (_m, b) => { sent = b; return [200, { ok: true }]; }, "/api/departments": () => [200, []] };
    const d = { id: "d4", name: "Letters", purpose: "Writes.", success_metrics: ["One a week"], operating_rules: "Cite", risk_notes: "" };
    const { unmount } = render(<DepartmentSettings d={d} />);
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/^Goals/), { target: { value: "One a week\n\n Two readers " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent).toEqual({ name: "Letters", purpose: "Writes.", successMetrics: ["One a week", "Two readers"], operatingRules: "Cite", riskNotes: "" }));
    unmount();
    render(<DepartmentSettings d={{ ...d, built_in: true }} />);
    expect(screen.queryByLabelText(/^Goals/)).toBeNull();
  });
  it("books money to a project", async () => {
    let booked: Record<string, unknown> | null = null;
    useTown.setState({ departments: [{ id: "d2", name: "Video and Media" }] as never, pnl: { currency: "EUR", usdPerEur: 1.1, from: "2026-12-01T00:00:00Z", to: "2027-01-01T00:00:00Z", departments: [], town: { revenue: 0, costs: 0, internalIn: 0, internalOut: 0, net: 0, avoidedCost: 0, ownerTransfers: 0, forecastRevenue: 0, forecastCosts: 0 } } as never });
    routes = {
      "/api/projects": () => [200, [{ id: "p1", name: "Checklists", department_id: "d2", status: "active" }, { id: "p2", name: "Not approved", department_id: "d2", status: "proposed" }]],
      "POST /api/money/entries": (_m, b) => { booked = b as Record<string, unknown>; return [201, {}]; },
    };
    render(<MoneyPanel />);
    expect(await screen.findByRole("option", { name: "Checklists" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Not approved" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Money project"), { target: { value: "p1" } });
    fireEvent.change(screen.getByLabelText("Amount in euros"), { target: { value: "9" } });
    fireEvent.change(screen.getByLabelText("Source"), { target: { value: "Payout 1" } });
    fireEvent.click(screen.getByRole("button", { name: "Book" }));
    await waitFor(() => expect(booked).toMatchObject({ projectId: "p1", departmentId: null, amount: 9 }));
  });
  it("shows the Town's own ideas with why they were dropped, and points a tested one to its project", async () => {
    useTown.setState({ departments: [{ id: "d2", name: "Video and Media" }] as never });
    const idea = { problem: "", customer: "", idea: "", department_id: null, department_name: null, evidence: [], confidence: "high", expected_cost_eur: null, expected_upside: "", risks: [], validation_steps: [], research_task_id: "t1", research_status: "completed", created_by: "agent:a1" };
    routes = {
      "/api/opportunities": () => [200, [
        { ...idea, id: "o1", title: "Tilt checklist", status: "validating", decision_note: "Research said test it: people ask weekly.", project_id: "p1" },
        { ...idea, id: "o2", title: "Fee table", status: "dropped", decision_note: "Research said no: free tables exist.", project_id: null },
      ]],
      "/api/projects": () => [200, []],
    };
    render(<ProjectsPanel />);
    expect(await screen.findByText("Research said no: free tables exist.")).toBeTruthy();
    expect(screen.getAllByText(/the Town's own idea/).length).toBe(2);
    expect(screen.getByText(/It is a project now/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Make it a project" })).toBeNull();
  });
  it("proposes a project with only a name; Research fills the rest and approve waits for a whole plan", async () => {
    let sent: Record<string, unknown> | null = null;
    useTown.setState({ departments: [{ id: "d2", name: "Video and Media" }] as never });
    routes = {
      "/api/opportunities": () => [200, []],
      "/api/projects": () => [200, [{ id: "p2", name: "Robot fights", department_id: "d2", department_name: "Video and Media", target_problem: "", status: "proposed", owner_name: "owner", validation_milestone: "", success_metrics: [], risk_register: [], kill_criteria: "", monthly_budget_eur: null, kill_by: null, max_spend_eur: null, validated_at: null, status_note: "Research is filling in the problem.", spend: { totalEur: 0, monthEur: 0 }, money: { earnedEur: 0, netEur: 0, last30NetEur: 0 }, reinvest: null, stopRule: null, stopped: false, openTasks: 1, doneTasks: 0, missing: ["targetProblem"], fill_task_id: "t5", researchStatus: "in_progress" }]],
      "POST /api/projects": (_m, b) => { sent = b as Record<string, unknown>; return [201, { id: "p3", research: { taskId: "t6", missing: [] } }]; },
    };
    render(<ProjectsPanel />);
    expect(await screen.findByText("Research is filling in the problem.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Approve" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Ask Research to fill the rest" })).toBeNull(); // already running
    fireEvent.click(screen.getByRole("button", { name: "New project" }));
    expect(screen.getByText(/Only the name is needed/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: "Animated robot fights" } });
    fireEvent.click(screen.getByRole("button", { name: "Propose project" }));
    await waitFor(() => expect(sent).toMatchObject({ name: "Animated robot fights", departmentId: "d2", targetProblem: "", successMetrics: [], killBy: null, maxSpendEur: null, monthlyBudgetEur: null }));
  });
  it("keeps proposals that only wait for room apart from what really needs joe", async () => {
    routes = {
      ...loggedIn,
      "/api/townhall-autopilot": () => [200, { autopilot: true, idleWork: false, maxAutoTasksPerDay: 4, autoTasksToday: 4, pace: { ok: false, spent: 3.1, allowedByToday: 0.6, cap: 15 }, nextTownhall: { why: "No finished reports are waiting.", reportsWaiting: 0 } }],
      "/api/townhall-waiting": () => [200, [
        { id: "p1", meeting_id: "m1", meeting_title: "T", meeting_status: "closed", department_id: "d1", department_name: "Trading OS", kind: "implement", title: "Review paper results", purpose: "", required_gates: [], auditor_stance: "agree", waiting_reason: "the daily limit for automatic tasks is reached", created_at: "" },
        { id: "p2", meeting_id: "m1", meeting_title: "T", meeting_status: "closed", department_id: "d1", department_name: "Software", kind: "decide", title: "Mark demo accounts", purpose: "", required_gates: ["G4"], auditor_stance: "dissent", waiting_reason: "a decision for you", created_at: "" },
      ]],
    };
    render(<App />);
    expect(await screen.findByText("Next up, starts by itself (1)")).toBeTruthy();
    expect(screen.getAllByText("Waiting for you (1)").length).toBeGreaterThan(0);
    expect(screen.getByText(/Starts by itself once there is room: the daily limit/)).toBeTruthy();
    expect(screen.getByText(/Finished reports still get their Townhall/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start now" })).toBeTruthy();
    expect(screen.getByText("No finished reports are waiting.")).toBeTruthy();
  });
});

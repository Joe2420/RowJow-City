import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReportBody, TaskDetailView } from "../src/console/Panels";
import { useTown } from "../src/store";
import { PaperDesk } from "../src/console/PaperDesk";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("report view", () => {
  it("renders agent Markdown as text, never as HTML", () => {
    const { container } = render(<ReportBody md={"# Title\n\nA claim [1]. <img src=x onerror=alert(1)>\n\n## Sources\n\n[1] Page - https://a.example/"} />);
    expect(screen.getByText("Title").tagName).toBe("H3");
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("<img src=x onerror=alert(1)>");
  });

  it("renders bold, star bullets and nested lists like the real reports", () => {
    const { container } = render(<ReportBody md={"**Summary:** short [1].\n\n* **Freqtrade:** bot [1].\n* QuantConnect:\n  * one view [2]\n  * another [3]\n\n## Sources\n\n* [1] A - https://a.example/"} />);
    expect(container.querySelector("strong")!.textContent).toBe("Summary:");
    expect(container.querySelectorAll("li")).toHaveLength(5);
    expect(container.textContent).not.toContain("**");
    expect((container.querySelectorAll("li")[2] as HTMLElement).style.marginLeft).toBe("1.2em");
  });

  it("shows checks, verdict, sources and cost, and lets the owner complete an approved task", async () => {
    const task = { id: "t1", title: "AI Act brief", status: "approved", department_id: "d", lead_agent_id: null, assignees: ["a1"], priority: 3, risk_level: "low", required_gates: [], reviewer_outcome: { verdict: "accepted", notes: "Claims match the sources." }, reviewed_by: "agent:a2", updated_at: "x" };
    useTown.setState({ tasks: [task], agents: [{ id: "a1", display_name: "Researcher", role: "specialist", department_id: "d", status: "active", mission: "", parent_agent_id: null, runtime_agent_id: null }, { id: "a2", display_name: "Auditor", role: "auditor", department_id: "d", status: "active", mission: "", parent_agent_id: null, runtime_agent_id: null }] });
    const posted: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") { posted.push(`${url} ${String(init.body)}`); return new Response("{}", { status: 200 }); }
      if (url === "/api/tasks/t1") return new Response(JSON.stringify({ task, report: { id: "r", version: 2, author_id: "a1", body_md: "Text [1].", checks: { ok: true, cited: [1], problems: [], citedParagraphShare: 1 }, created_at: "x" }, sources: [{ id: "s", url: "https://a.example/", final_url: "javascript:alert(1)", title: "Bad link", chars: 10, fetched_at: "x" }], cost: { usd: 0.084, modelCalls: 8 } }));
      return new Response(url.endsWith("/notes") ? `{"comments":[],"files":[]}` : "[]");
    }));
    render(<TaskDetailView id="t1" />);
    await screen.findByText("Report v2");
    expect(screen.getByText(/Citation check passed: 100%/)).toBeTruthy();
    expect(screen.getByText(/Audit & Review: accepted/)).toBeTruthy();
    expect(screen.getByText("by Auditor")).toBeTruthy();
    expect(screen.getByText("$0.084")).toBeTruthy();
    expect(screen.getByText("Bad link").getAttribute("href")).toBeNull();
    fireEvent.click(screen.getByText("Mark done now"));
    await waitFor(() => expect(posted[0]).toContain('/api/tasks/t1/transition {"to":"completed"}'));
  });

  it("lets the owner send an accepted answer back with notes, or reject it", async () => {
    const task = { id: "t2", title: "Tools brief", status: "approved", department_id: "d", lead_agent_id: null, assignees: ["a1"], priority: 3, risk_level: "low", required_gates: [], reviewer_outcome: { verdict: "accepted", notes: "" }, reviewed_by: "agent:a2", updated_at: "x" };
    useTown.setState({ tasks: [task], agents: [] });
    const posted: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") { posted.push(`${url} ${String(init.body)}`); return new Response("{}", { status: 200 }); }
      if (url === "/api/tasks/t2") return new Response(JSON.stringify({ task, report: null, sources: [], cost: { usd: 0, modelCalls: 0 } }));
      return new Response(url.endsWith("/notes") ? `{"comments":[],"files":[]}` : "[]");
    }));
    render(<TaskDetailView id="t2" />);
    fireEvent.change(await screen.findByLabelText("What should change"), { target: { value: "Compare prices too" } });
    fireEvent.click(screen.getByText("Send back to redo"));
    await waitFor(() => expect(posted[0]).toContain('/api/tasks/t2/transition {"to":"in_progress","note":"Compare prices too"}'));
    fireEvent.click(screen.getByText("Reject answer"));
    await waitFor(() => expect(posted[1]).toContain('/api/tasks/t2/transition {"to":"rejected"}'));
  });
});

describe("console task view", () => {
  it("opens the report in the details window when a task title is clicked in the 2D console", async () => {
    const { Console } = await import("../src/console/Panels");
    const { SidePanel } = await import("../src/console/Drawer");
    const task = { id: "t9", title: "Backtesting tools", status: "approved", department_id: "d", lead_agent_id: null, assignees: [], priority: 3, risk_level: "low", required_gates: [], reviewer_outcome: { verdict: "accepted" }, updated_at: "x" };
    useTown.setState({ tasks: [task], agents: [], departments: [{ id: "d", name: "Research and Strategy" }], approvals: [], stop: null, selection: null });
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/tasks/t9") return new Response(JSON.stringify({ task, report: { id: "r", version: 1, author_id: "a", body_md: "# Findings\n\nText [1].", checks: { ok: true, cited: [1], problems: [], citedParagraphShare: 1 }, created_at: "x" }, sources: [], cost: { usd: 0.36, modelCalls: 4 } }));
      if (url === "/api/costs") return new Response(JSON.stringify({ budgets: [], topTasks: [] }));
      return new Response(url.endsWith("/notes") ? `{"comments":[],"files":[]}` : "[]");
    }));
    render(<><Console /><SidePanel /></>);
    fireEvent.click(screen.getByText("Backtesting tools"));
    await screen.findByText("Report v1");
    expect(screen.getByText("Findings")).toBeTruthy();
  });
});

describe("credit top-up", () => {
  it("resets the model cap only after a second click, then shows the fresh cap", async () => {
    const { CostsPanel } = await import("../src/console/Panels");
    useTown.setState({ tasks: [] });
    const posted: string[] = [];
    const cap = (spent: string, reset_at: string | null) => ({ scope_type: "provider", scope_id: "anthropic", period: "monthly", currency: "USD", limit_amount: "15.0000", spent_actual: spent, committed: "0", warn_at_pct: 80, hard_stop: true, reset_at });
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") { posted.push(url); return new Response(JSON.stringify({ ok: true, spentBefore: 14.2, limit: 15 })); }
      if (url === "/api/costs") return new Response(JSON.stringify({ budgets: [posted.length ? cap("0", new Date().toISOString()) : cap("14.2", null)], topTasks: [], modelUsdThisMonth: 14.2 }));
      return new Response(url.endsWith("/notes") ? `{"comments":[],"files":[]}` : "[]");
    }));
    render(<CostsPanel />);
    fireEvent.click(await screen.findByText("I topped up my credits"));
    fireEvent.click(screen.getByText("Keep it"));
    expect(posted).toEqual([]);
    fireEvent.click(screen.getByText("I topped up my credits"));
    expect(screen.getByText(/up to \$15\.00 more/)).toBeTruthy();
    fireEvent.click(screen.getByText("Yes, reset to $0"));
    await screen.findByText(/All model calls this month: \$14\.20/);
    expect(posted).toEqual(["/api/costs/reset"]);
    expect(screen.getByText("$0.00")).toBeTruthy();
  });
});

describe("code changes", () => {
  it("shows the patch as text, flags protected files, and pushes only on the owner's click", async () => {
    const task = { id: "c1", title: "Greet by name", status: "approved", department_id: "e", lead_agent_id: null, assignees: ["a1"], priority: 3, risk_level: "low", required_gates: [], reviewer_outcome: { verdict: "accepted", notes: "Fine." }, updated_at: "x" };
    useTown.setState({ tasks: [task], agents: [] });
    const posted: string[] = [];
    let pushed = false;
    const body = "# Greet\n\n## Patch\n```diff\n+export const greet = (n: string) => 1;\n-export const greet = () => 0;\n<script>alert(1)</script>\n```";
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") { posted.push(url); pushed = true; return new Response(JSON.stringify({ branch: "agent/greet", sha: "a", url: "https://github.com/o/r/compare/agent/greet?expand=1" })); }
      if (url === "/api/tasks/c1") return new Response(JSON.stringify({ task, report: { id: "r", version: 1, author_id: "a1", body_md: body, checks: { kind: "code", ok: true, problems: [], files: ["packages/policy/src/check.ts"], protected: ["packages/policy/src/check.ts"] }, created_at: "x" }, sources: [], cost: { usd: 0.2, modelCalls: 4 } }));
      if (url === "/api/tasks/c1/code") return new Response(JSON.stringify({ workspace: { branch: "agent/greet", base_sha: "b", pushed_sha: pushed ? "a" : null, push_url: pushed ? "https://github.com/o/r/compare/agent/greet?expand=1" : null, pushed_at: null } }));
      return new Response(url.endsWith("/notes") ? `{"comments":[],"files":[]}` : "[]");
    }));
    const { container } = render(<TaskDetailView id="c1" />);
    await screen.findByText("Report v1");
    expect(container.querySelector("pre.code .add")?.textContent).toContain("+export const greet");
    expect(container.querySelector("script")).toBeNull();
    expect(screen.getByText(/Changes the Town's own controls/)).toBeTruthy();
    expect(posted).toEqual([]);
    fireEvent.click(await screen.findByText("Push branch to GitHub"));
    await screen.findByText("Open a pull request on GitHub");
    expect(posted).toEqual(["/api/tasks/c1/code/push"]);
  });
});

describe("videos", () => {
  it("plays the draft from the owner's API, offers downloads, and shows a failed render plainly", async () => {
    const task = { id: "m1", title: "Explain the report", status: "approved", department_id: "m", lead_agent_id: null, assignees: ["a1"], priority: 3, risk_level: "low", required_gates: [], reviewer_outcome: { verdict: "accepted", notes: "Accurate." }, updated_at: "x" };
    useTown.setState({ tasks: [task], agents: [] });
    let ok = true;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/tasks/m1") return new Response(JSON.stringify({ task, report: { id: "r", version: 1, author_id: "a1", body_md: "# Video\n\n## Script", checks: { kind: "media", ok, problems: ok ? [] : ["Render v2 failed: no image"], renderVersion: 2, format: "vertical" }, created_at: "x" }, sources: [], cost: { usd: 0.1, modelCalls: 2 } }));
      return new Response(url.endsWith("/notes") ? `{"comments":[],"files":[]}` : "[]");
    }));
    const { container, unmount } = render(<TaskDetailView id="m1" />);
    await screen.findByText("Report v1");
    expect(container.querySelector("video")?.getAttribute("src")).toBe("/api/tasks/m1/media/2/video");
    expect(screen.getByText("Download MP4").getAttribute("href")).toBe("/api/tasks/m1/media/2/video?download=1");
    expect(screen.getByText(/not published/).textContent).toContain("9:16 for Reels, Shorts, TikTok and X");
    expect(container.querySelector(".video.vertical")).toBeTruthy();
    unmount();
    ok = false;
    const again = render(<TaskDetailView id="m1" />);
    await screen.findByText(/did not render/);
    expect(again.container.querySelector("video")).toBeNull();
  });
});

describe("video style guide", () => {
  it("an approved research report can become the Producer's style guide, only on the owner's click", async () => {
    const task = { id: "s1", title: "Research what makes short-form videos go viral (2026)", status: "approved", department_id: "r", lead_agent_id: null, assignees: ["a1"], priority: 3, risk_level: "low", required_gates: [], reviewer_outcome: { verdict: "accepted", notes: "Good." }, updated_at: "x" };
    useTown.setState({ tasks: [task], agents: [] });
    const posted: Array<[string, string]> = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") { posted.push([url, String(init.body)]); return new Response(JSON.stringify({ ok: true })); }
      if (url === "/api/tasks/s1") return new Response(JSON.stringify({ task, report: { id: "r", version: 1, author_id: "a1", body_md: "# Hooks\n\nStart with a number [1].", checks: { ok: true, problems: [], citedParagraphShare: 1 }, created_at: "x" }, sources: [], cost: { usd: 0.3, modelCalls: 3 } }));
      return new Response(url.endsWith("/notes") ? `{"comments":[],"files":[]}` : "[]");
    }));
    render(<TaskDetailView id="s1" />);
    const btn = await screen.findByText("Use as video style guide");
    expect(posted).toEqual([]);
    fireEvent.click(btn);
    await screen.findByText("Now the video style guide.");
    expect(posted).toEqual([["/api/media/style-guide", JSON.stringify({ taskId: "s1" })]]);
  });
});

describe("paper desk", () => {
  it("shows open and closed paper trades and the playbook test, and asks the desk only on the owner's click", async () => {
    const pos = { id: "p1", taskId: "t1", asset: "BTCUSDT", symbol: "BTCUSDT", direction: "long", indicators: "ROWJOW 30min", entry: 100, stop: 98, target: 104, riskUsd: 100, thesis: "Range low.", openedAt: "2026-12-14T20:00:00Z", holdUntil: "2026-12-16T20:00:00Z", closedAt: null, exitPrice: null, reason: null, r: null, pnlUsd: null, mark: 101, openR: 0.5 };
    const desk = {
      enabled: true, rules: { riskUsd: 100, maxOpen: 5, maxHoldHours: 48 },
      open: [pos], closed: [{ ...pos, id: "p2", asset: "SOLUSDT", closedAt: "2026-12-14T21:00:00Z", reason: "target", r: 2, pnlUsd: 200 }],
      stats: { trades: 1, wins: 1, losses: 0, winRate: 1, totalR: 2, avgR: 2, pnlUsd: 200 },
      shadow: { trades: 3, followed: 2, skipped: 1, unit: "R", allResult: 1.5, followedResult: 2.5, skippedResult: -1 },
    };
    const posted: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") { posted.push(url); return new Response(JSON.stringify({ taskId: "t9", assigned: true })); }
      if (url === "/api/paper/desk") return new Response(JSON.stringify(desk));
      if (url === "/api/paper/positions/p1/candles") return new Response(JSON.stringify({ symbol: "BTCUSDT", candles: [[Date.parse("2026-12-14T19:55:00Z"), 99, 101, 98.5, 100], [Date.parse("2026-12-14T20:00:00Z"), 100, 101.5, 99.5, 101]] }));
      return new Response(url.endsWith("/notes") ? `{"comments":[],"files":[]}` : "[]");
    }));
    const { container } = render(<PaperDesk />);
    await screen.findByText("Paper trading desk");
    expect(container.textContent).toContain("1 closed, 100% won, total +2.00 R");
    expect(container.textContent).toContain("+0.50 R");
    expect(screen.getByText("hit target")).toBeTruthy();
    // The open trade is drawn live with its entry, stop and target.
    await waitFor(() => expect(container.querySelector(".paper-chart-box")?.getAttribute("data-bars")).toBe("2"));
    expect(container.querySelector(".paper-chart figcaption")?.textContent).toContain("TradingView");
    expect(container.textContent).toContain("would have allowed 2 (+2.5 R) and skipped 1 (-1 R)");
    expect(posted).toEqual([]);
    fireEvent.click(screen.getByText("Ask the desk for paper trades"));
    await waitFor(() => expect(posted).toEqual(["/api/paper/desk/run"]));
  });
});

describe("finance report", () => {
  it("shows a finance hand-in without the citation check", async () => {
    const task = { id: "f1", title: "Finance report: this month so far", status: "approved", department_id: "f", lead_agent_id: null, assignees: ["a1"], priority: 3, risk_level: "low", required_gates: [], reviewer_outcome: { verdict: "accepted", notes: "Matches." }, updated_at: "x" };
    useTown.setState({ tasks: [task], agents: [] });
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/tasks/f1") return new Response(JSON.stringify({ task, report: { id: "r", version: 1, author_id: "a1", body_md: "# Finance\n\n## Figures from the Town's records (2026-12)\n- Town, actual: net EUR 0.00.", checks: { kind: "finance", ok: true, problems: [] }, created_at: "x" }, sources: [], cost: { usd: 0.1, modelCalls: 2 } }));
      return new Response(url.endsWith("/notes") ? `{"comments":[],"files":[]}` : "[]");
    }));
    const { container } = render(<TaskDetailView id="f1" />);
    await screen.findByText("Report v1");
    expect(screen.getByText(/come straight from the Town's records/)).toBeTruthy();
    expect(container.textContent).not.toContain("Citation check");
  });
});

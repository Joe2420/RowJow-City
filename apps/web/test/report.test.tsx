import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReportBody, TaskDetailView } from "../src/console/Panels";
import { useTown } from "../src/store";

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
      return new Response("[]", { status: 200 });
    }));
    render(<TaskDetailView id="t1" />);
    await screen.findByText("Report v2");
    expect(screen.getByText(/Citation check passed: 100%/)).toBeTruthy();
    expect(screen.getByText(/Audit & Review: accepted/)).toBeTruthy();
    expect(screen.getByText("by Auditor")).toBeTruthy();
    expect(screen.getByText("$0.084")).toBeTruthy();
    expect(screen.getByText("Bad link").getAttribute("href")).toBeNull();
    fireEvent.click(screen.getByText("Accept and complete"));
    await waitFor(() => expect(posted[0]).toContain('/api/tasks/t1/transition {"to":"completed"}'));
  });
});

describe("console task view", () => {
  it("opens the report inside the 2D console when a task title is clicked", async () => {
    const { Console } = await import("../src/console/Panels");
    const task = { id: "t9", title: "Backtesting tools", status: "approved", department_id: "d", lead_agent_id: null, assignees: [], priority: 3, risk_level: "low", required_gates: [], reviewer_outcome: { verdict: "accepted" }, updated_at: "x" };
    useTown.setState({ tasks: [task], agents: [], departments: [{ id: "d", name: "Research and Strategy" }], approvals: [], stop: null, selection: null });
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/tasks/t9") return new Response(JSON.stringify({ task, report: { id: "r", version: 1, author_id: "a", body_md: "# Findings\n\nText [1].", checks: { ok: true, cited: [1], problems: [], citedParagraphShare: 1 }, created_at: "x" }, sources: [], cost: { usd: 0.36, modelCalls: 4 } }));
      if (url === "/api/costs") return new Response(JSON.stringify({ budgets: [], topTasks: [] }));
      return new Response("[]");
    }));
    render(<Console />);
    fireEvent.click(screen.getByText("Backtesting tools"));
    await screen.findByText("Report v1");
    expect(screen.getByText("Findings")).toBeTruthy();
  });
});
